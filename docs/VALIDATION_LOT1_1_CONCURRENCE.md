# Validation — Lot 1.1 : fiabilisation du cycle automatique multi-instance

> **Date** : 2026-12-15
> **Portée** : local uniquement (PostgreSQL local `veille-db-1`, port 5434).
> **Contraintes** : aucune migration Prisma, aucune nouvelle dépendance,
> `JWT_SECRET`, `backend/.env` et `backend/.env.dev` non modifiés, aucune
> modification non commitée préexistante perdue, aucun commit/push/SSH/production.

## 1. Synthèse

Le cycle automatique ne repose plus sur un verrou JavaScript en mémoire pour la
concurrence. Deux instances distinctes (deux clients Prisma, deux objets
`ProcessingService`) ne peuvent plus traiter simultanément le même projet/plan
ni le même document. Un job actif avec heartbeat récent n'est plus déclaré
abandonné. Les états terminaux (`DONE`) ne sont plus écrasés par une exécution
tardive.

## 2. Architecture de verrouillage retenue

Deux mécanismes complémentaires, sans migration :

### 2.1 Niveau job — verrou consultatif PostgreSQL dans une transaction courte

- Transaction interactive Prisma (durée courte : quelques requêtes) qui prend
  `pg_advisory_xact_lock(hashtextextended('processing:project:<projectId>', 0))`.
- Dans la **même transaction** et sur la **même connexion** :
  1. réconciliation ciblée des jobs/réservations abandonnés du projet/plan ;
  2. contrôle d'un `ProcessingJob RUNNING` existant ;
  3. création du job `RUNNING` avec `logs.heartbeat_at`.
- Le verrou est libéré automatiquement à la fin de la transaction (commit,
  rollback ou perte de connexion) ; la transaction est bornée à 10 s
  (`maxWait: 10_000`, `timeout: 10_000`).
- La même clé projet est utilisée pour `processProject` et `processByPlan`.
  Deux projets différents prennent des clés différentes et se traitent en
  parallèle.
- **Justification** : une seule requête logique « vérifier puis créer » est
  atomique entre instances, sans réservation longue ni connexion bloquée
  pendant tout le lot. Un verrou tenu pendant un lot long (plusieurs minutes)
  aurait immobilisé une connexion du pool Prisma et exposé aux coupures.

### 2.2 Niveau document — réservation atomique dans `ProcessedItem`

- Document neuf : `INSERT` d'un `ProcessedItem` avec `processing_status =
  RUNNING` (compteur initial `attempts = 1` dans `metadata.processing_retry`).
  L'unicité de `raw_item_id` sert de réservation : un seul gagnant en cas de
  course (`P2002` → autre exécutant).
- `FAILED` : `UPDATE ... SET processing_status = 'RUNNING', attempts = attempts
  + 1 WHERE id = ... AND processing_status = 'FAILED' AND attempts < plafond
  RETURNING ...` en une seule requête SQL. Le plafond et l'incrément sont
  vérifiés dans la même opération que la réservation.
- Finalisation `DONE`/`SKIPPED`/`FAILED` : `updateMany` conditionnel
  `WHERE id = ... AND processing_status = 'RUNNING'`. Une exécution qui n'est
  plus propriétaire (`count = 0`) n'écrit rien : un `DONE` ne peut pas redevenir
  `FAILED`.
- Réconciliation des réservations `RUNNING` abandonnées (`processed_at` plus
  vieux que la fenêtre) → `FAILED` (`stale_claim_abandoned`), ciblée projet/plan.

### 2.3 Heartbeat et expiration

- `ProcessingJob.logs.heartbeat_at` est mis à jour (ISO) avant chaque élément
  et après chaque élément, avec `updateMany({ where: { id, status: 'RUNNING' } })`.
- L'expiration se fonde sur
  `COALESCE(logs.heartbeat_at, started_at, created_at) < now() - fenêtre`.
  Un job démarré il y a plus de 15 minutes mais avec un heartbeat récent reste
  `RUNNING`.
- Libération ciblée : `reconcileAbandonedJobs(scope)` avec projet et/ou plan ;
  le scheduler lance en plus une réconciliation globale des jobs abandonnés.
- Finalisation conditionnelle `WHERE id = ... AND status = 'RUNNING'` : un job
  déjà terminé n'est jamais réécrit. Les erreurs de mise à jour sont
  journalisées (`markJobFailed` en `try/catch`) et un job laissé `RUNNING` est
  réconcilié ensuite.

## 3. Fichiers modifiés / ajoutés

- `backend/src/processing/processing.service.ts` : suppression du verrou
  mémoire, verrou consultatif transactionnel, réservation atomique,
  heartbeat, mises à jour conditionnelles, réconciliation ciblée/globale,
  `markJobFailed`.
- `backend/src/scheduler/scheduler.service.ts` : réconciliation globale des jobs
  abandonnés à chaque tick de rattrapage.
- `backend/src/processing/__tests__/processing-multi-instance.integration.spec.ts`
  (nouveau) : 8 scénarios multi-instance sur PostgreSQL local.
- Tests unitaires adaptés à la réservation atomique :
  `processing-cycle.spec.ts`, `processing-qualification.spec.ts`,
  `processing-paragraphs.spec.ts`, `processing-pdf.spec.ts`,
  `processing-cycle.integration.spec.ts`, `scheduler.service.spec.ts`.
- Documentation : `docs/VALIDATION_LOT1_1_CONCURRENCE.md` (nouveau),
  `docs/VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md`,
  `docs/ETAT_AVANCEMENT_VEILLEAI.md`,
  `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`.

Aucune migration, aucun changement de schéma, aucune dépendance.

## 4. Tests exécutés (résultats réels)

### 4.1 Scénarios multi-instance obligatoires

Fichier `processing-multi-instance.integration.spec.ts`, PostgreSQL local réel,
**deux clients Prisma et deux instances `ProcessingService` distinctes** :

| # | Scénario | Résultat |
|---|---|---|
| 1 | Deux appels simultanés sur le même projet : un seul traitement effectif | **PASS** — 1 job `DONE`, 2 documents `DONE`, un appel `SKIPPED` |
| 2 | Deux appels simultanés sur le même plan : un seul job actif | **PASS** — 1 job, un appel `SKIPPED` |
| 3 | Deux reprises simultanées d'un `FAILED` : une seule réservation et une tentative | **PASS** — 1 réservation gagnante, `attempts` 1 → 2, 1 job, 1 décision |
| 4 | Job actif depuis > 15 min avec heartbeat récent | **PASS** — reste `RUNNING`, aucun nouveau job, aucun traitement |
| 5 | Job réellement abandonné repris sans double traitement | **PASS** — ancien job `FAILED` `stale_job_abandoned`, 1 ligne `ProcessedItem` réutilisée, nouveau job `DONE` |
| 6 | Erreur de finalisation : état observable et réconciliable | **PASS** — job reste `RUNNING`, document `DONE`, puis réconciliation → `FAILED` |
| 7 | Une exécution `DONE` ne peut pas redevenir `FAILED` | **PASS** — mise à jour conditionnelle refusée, `DONE` et qualifications conservés |
| 8 | Deux projets différents traités en parallèle | **PASS** — 2 jobs simultanés, 2 documents `DONE` |

### 4.2 Autres suites ciblées

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | **0 erreur** |
| `npm run build` | **OK** |
| `npx jest --runInBand` (5 suites unitaires + 3 suites d'intégration Lot 1/1.1/catch-up) | **8 suites / 57 tests — PASS** |
| `npx jest --runInBand src/pdf-extraction/__tests__/pipeline-pdf.integration.spec.ts src/processing/__tests__/processing-qualification.integration.spec.ts` (base et MinIO locaux) | **2 suites / 9 tests — PASS** |

Distinction des preuves : les scénarios 1 à 8 utilisent la base PostgreSQL
locale réelle et deux connexions distinctes ; le réseau public, la production
et l'interface navigateur ne sont pas testés dans ce lot.

## 5. Limites restantes

1. **Heartbeat par élément, pas en continu** : un traitement d'un seul élément
   qui dépasserait la fenêtre de 15 min sans retour au heartbeat pourrait être
   considéré abandonné. En pratique, un document est borné par les timeouts
   d'extraction (60 s) ; si cette borne augmente, augmenter
   `PROCESSING_JOB_STALE_MINUTES`.
2. **Surcoût d'écriture** : un `UPDATE` de `logs` (JSON) avant et après chaque
   élément pour le heartbeat.
3. **Réconciliation** : un job laissé `RUNNING` après une erreur de
   finalisation reste `RUNNING` jusqu'à la prochaine réconciliation ciblée ou au
   prochain tick du scheduler (minute 30).
4. **Compteur** : toujours stocké dans `metadata.processing_retry` (JSON), sans
   colonnes dédiées ; il survit aux redémarrages.
5. **Observabilité API** : `PARTIAL` reste dans `logs.outcome`/`error`, l'enum
   `ProcessingStatus` est inchangé et aucune route n'expose encore les jobs
   (Lot 5).
6. **Verrou consultatif** : clé 64 bits via `hashtextextended` ; collision
   théorique négligeable.
7. Les écarts fonctionnels des Lots 2 à 6 ne sont pas traités.

## 6. Confirmation des contraintes

- Aucune migration Prisma ni modification de schéma.
- Aucune nouvelle dépendance.
- `JWT_SECRET`, `backend/.env` et `backend/.env.dev` non lus/modifiés.
- Modifications locales préexistantes préservées.
- Aucun commit, push, SSH, déploiement ou accès production.
- Lot 2 non commencé.
