# Validation — Lot 1 : cycle automatique et reprise des échecs

> **Date** : 2026-12-15
> **Portée** : local uniquement (PostgreSQL local `veille-db-1`, port 5434).
> **Contraintes respectées** : aucune migration Prisma, aucun commit/push, aucun
> SSH/déploiement, aucune nouvelle dépendance, `JWT_SECRET` et fichiers
> `backend/.env` / `backend/.env.dev` non modifiés, 9 entrées non commitées
> préservées.
>
> **Révision 2026-12-15 (Lot 1.1 — concurrence multi-instance)** : les limites
> du contrôle complémentaire sont corrigées sans migration. Le verrou mémoire
> est supprimé ; la création de job est protégée par un verrou consultatif
> PostgreSQL dans une transaction courte, chaque document est réservé
> atomiquement (`ProcessedItem RUNNING` ou `UPDATE` conditionnel des `FAILED`
> avec incrément du compteur), un heartbeat `logs.heartbeat_at` est écrit avant
> et après chaque élément, l'expiration se fonde sur la dernière activité, les
> finalisations sont conditionnelles (`status = RUNNING` / `processing_status =
> RUNNING`), et une réconciliation ciblée/globale reprend les jobs et
> réservations abandonnés. **8 scénarios multi-instance** sur PostgreSQL local
> avec deux clients Prisma et deux `ProcessingService` distincts ; `tsc` 0 ;
> `nest build` OK ; **8 suites / 57 tests ciblés PASS** + **2 suites / 9 tests
> PDF/qualification PASS**. Détail :
> `docs/VALIDATION_LOT1_1_CONCURRENCE.md`.

## 1. Synthèse

Le cycle `collecte → traitement → qualification` ne crée plus de job vide, ne
lance plus deux traitements simultanés du même plan/projet, reprend les
`ProcessedItem FAILED` avec un compteur de tentatives plafonné, ignore les plans
inactifs/terminés et les documents trop anciens, et expose un état réel
`DONE` / `PARTIAL` / `FAILED` sans modifier l'enum `ProcessingStatus`.

## 2. Corrections par problème

| Problème initial | Correction appliquée | Fichier |
|---|---|---|
| B2 — aucun verrou sur `processByPlan` / `processProject` | Verrou en mémoire par projet (API + scheduler du même processus) + contrôle des `ProcessingJob RUNNING` récents en base (multi-instance) | `backend/src/processing/processing.service.ts` |
| B1 — `ProcessedItem FAILED` jamais retenté | Sélection des `RawItem` sans `ProcessedItem` **ou** avec `ProcessedItem FAILED` sous le plafond ; reprise en mettant à jour la même ligne (pas de doublon) | `processing.service.ts`, `processing.config.ts` |
| Risque d'échec répété infini | Compteur `metadata.processing_retry` (`attempts`, `max_attempts`, `exhausted`, `last_error`, `last_attempt_at`), plafond `PROCESSING_MAX_RETRY_ATTEMPTS` (défaut 3) | `processing.config.ts`, `processing.service.ts` |
| R2 — job vide créé avant vérification | Sélection des éléments éligibles **avant** création du `ProcessingJob` ; aucun job si aucun élément | `processing.service.ts` |
| R3 — lot partiel marqué `DONE` sans distinction | `outcome` calculé : `DONE`, `PARTIAL`, `FAILED` ; le job stocke `status = FAILED` si tout échoue, sinon `DONE` avec `logs.outcome` et `error` explicite pour un lot partiel | `processing.service.ts`, `processing.config.ts` |
| R1 — pas de borne d'âge, plans inactifs repris | Jointure sur `CollectionPlan` : `is_active = true` et `collection_end_date` absente ou future ; borne `PROCESSING_CATCHUP_MAX_AGE_DAYS` (défaut 30) sur `RawItem.created_at` | `backend/src/scheduler/scheduler.service.ts` |
| Job `RUNNING` bloqué après crash | Job `RUNNING` plus ancien que `PROCESSING_JOB_STALE_MINUTES` (défaut 15) marqué `FAILED` (`stale_job_abandoned`) avant relance | `processing.service.ts` |
| B6 — `getStats` comptait `SKIPPED`/`FAILED` en attente | `pending` = `RawItem` sans `ProcessedItem` ; `done`, `skipped`, `failed` distincts ; `total_processed` conservé (= `done`) et `completion_rate` sur `done` | `processing.service.ts` |
| Course entre deux workers sur le même `RawItem` | Contrainte unique `raw_item_id` interceptée (`P2002`) → élément compté `skipped` (`concurrent_processed`), pas `failed` | `processing.service.ts` |
| Rattrapage des `FAILED` dans le cron | Requête SQL du cron : `p.id IS NULL` **ou** `FAILED` avec tentatives `< plafond` | `scheduler.service.ts` |

## 3. Configuration ajoutée (`.env.example` uniquement)

| Variable | Défaut | Effet |
|---|---|---|
| `PROCESSING_MAX_RETRY_ATTEMPTS` | 3 | Nombre maximal de tentatives d'un `ProcessedItem FAILED` |
| `PROCESSING_JOB_STALE_MINUTES` | 15 | Fenêtre d'activité d'un `ProcessingJob RUNNING` |
| `PROCESSING_CATCHUP_MAX_AGE_DAYS` | 30 | Âge maximal des `RawItem` repris par le cron |

## 4. Matrice de validation

| Fonctionnalité | État initial | Correction | Test exécuté | Résultat | Limite |
|---|---|---|---|---|---|
| Concurrence même plan | Absente | Verrou projet + contrôle `RUNNING` | `processing-cycle.integration.spec.ts` — deux `processByPlan` en parallèle | **PASS** — 1 job, 2 items, un appel `DONE`, un `SKIPPED` | Verrou en mémoire limité au même processus ; le `RUNNING` en base couvre le multi-instance avec une fenêtre de 15 min |
| Job `RUNNING` récent / abandonné | Aucun contrôle | Détection récente + libération des jobs trop anciens | `processing-cycle.integration.spec.ts` (base réelle) + `processing-cycle.spec.ts` | **PASS** — récent ignoré ; ancien marqué `FAILED` puis reprise | Un job légitime de plus de 15 min peut être considéré abandonné si la fenêtre n'est pas augmentée |
| Reprise `FAILED` | Jamais retenté | Mise à jour de la même ligne vers `DONE` + qualification | `processing-cycle.integration.spec.ts` (FAILED pré-existant + échec réel simulé de persistance) | **PASS** — même `id`, `DONE`, qualification créée | Les anciens `FAILED` sans `metadata.processing_retry` sont considérés à 0 tentative et retentés |
| Plafond de tentatives | Absent | Compteur dans `metadata` | `processing-cycle.spec.ts` + `processing-cycle.integration.spec.ts` | **PASS** — compteur incrémenté, item au plafond ignoré, aucun job créé | Stockage JSON dans `metadata` (pas de colonne dédiée sans migration) |
| Absence de job vide | Job créé à chaque passage | Sélection avant création | `processing-cycle.spec.ts`, `processing-cycle.integration.spec.ts`, `catch-up.integration.spec.ts` S5 | **PASS** — aucun `ProcessingJob` créé si rien à traiter | — |
| Lot partiel / échoué | `DONE` ou `FAILED` seulement | `outcome` retourné + `logs.outcome` + `error` | `processing-cycle.spec.ts` + `processing-cycle.integration.spec.ts` | **PASS** — `PARTIAL` (job `DONE`, `error` explicite), `FAILED` si tout échoue | L'enum `ProcessingStatus` reste sans `PARTIAL` : l'état est lisible dans `logs.outcome` et `error` |
| Filtrage des plans | Plans inactifs/terminés et documents anciens repris | Jointure `CollectionPlan` active et non terminée + borne d'âge | `catch-up.integration.spec.ts` S7 (base réelle) | **PASS** — seul le plan actif récent est traité | La borne d'âge utilise `RawItem.created_at` |
| `getStats` | `pending = total - DONE` | Comptages séparés `pending` / `done` / `skipped` / `failed` | `processing-cycle.spec.ts` + `processing-cycle.integration.spec.ts` | **PASS** — 4 raw → 1 pending, 1 done, 1 skipped, 1 failed, 25 % | `total_processed` reste un alias de `done` pour compatibilité |
| Cycle complet `collecte → traitement → qualification` | Validé précédemment | Non régressé | `catch-up.integration.spec.ts` S4/S5/S6, `processing-qualification.integration.spec.ts` | **PASS** — décisions KEEP/REVIEW/EXCLUDE, aucun doublon | Réseau réel hors périmètre (simulé comme avant) |

## 5. Tests exécutés (résultats réels)

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | **0 erreur** |
| `npx jest --runInBand src/processing/__tests__/processing-cycle.spec.ts src/processing/__tests__/processing-qualification.spec.ts src/processing/__tests__/processing-paragraphs.spec.ts src/processing/__tests__/processing-pdf.spec.ts src/scheduler/scheduler.service.spec.ts` | **5 suites / 37 tests — PASS** |
| `npx jest --runInBand src/processing/__tests__/processing-paragraphs.spec.ts` (après ajustement de l'attente `metadata` à `null` pour la reprise) | **1 suite / 10 tests — PASS** |
| `npx jest --runInBand src/processing/__tests__/processing-cycle.integration.spec.ts src/scheduler/__tests__/catch-up.integration.spec.ts src/processing/__tests__/processing-qualification.integration.spec.ts` | **3 suites / 17 tests — PASS** (base PostgreSQL locale réelle) |
| `npm run build` | **OK** |

Aucun test n'a été marqué réel s'il était simulé :
- tests **unitaires** : Prisma et qualification simulés ;
- tests **d'intégration** : Prisma et PostgreSQL locaux réels ; le réseau et
  MinIO ne sont pas sollicités ;
- `MinIO`/réseau public/interface navigateur : **non testés** dans ce lot.

## 6. Fichiers modifiés / ajoutés

- `backend/src/processing/processing.config.ts` (nouveau)
- `backend/src/processing/processing.service.ts`
- `backend/src/scheduler/scheduler.service.ts`
- `backend/src/processing/__tests__/processing-cycle.spec.ts` (nouveau)
- `backend/src/processing/__tests__/processing-cycle.integration.spec.ts` (nouveau)
- `backend/src/processing/__tests__/processing-qualification.spec.ts`
- `backend/src/processing/__tests__/processing-paragraphs.spec.ts`
- `backend/src/processing/__tests__/processing-pdf.spec.ts`
- `backend/src/scheduler/__tests__/catch-up.integration.spec.ts`
- `.env.example`
- `docs/ETAT_AVANCEMENT_VEILLEAI.md`
- `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- `docs/VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md` (nouveau)

Aucune migration, aucun changement de schéma, aucune dépendance ajoutée.

## 7. Limites et risques restants

> **Mise à jour Lot 1.1** : les points 2 et 3 ci-dessous (verrou mémoire
> limité à un processus, compétition entre réconciliations/écritures de job)
> sont traités par le verrou consultatif, la réservation atomique, le
> heartbeat et les mises à jour conditionnelles ; voir
> `docs/VALIDATION_LOT1_1_CONCURRENCE.md` pour les limites restantes.

1. `PARTIAL` n'existe pas dans l'enum : les clients qui ne lisent que
   `ProcessingJob.status` voient `DONE` pour un lot partiel. Il faut lire
   `logs.outcome` ou `error`.
2. Le verrou en mémoire ne couvre pas plusieurs instances du backend ; le
   contrôle `RUNNING` en base protège ce cas avec un délai de grâce
   (`PROCESSING_JOB_STALE_MINUTES`). **Corrigé au Lot 1.1** (verrou
   consultatif PostgreSQL + réservation atomique + heartbeat).
3. Un `RawItem` dont le `ProcessedItem` est `FAILED` et au plafond reste en
   `FAILED` : aucune alerte ni liste dédiée n'existe encore (traitement prévu
   au Lot 5 — observabilité).
4. Le compteur de tentatives est stocké dans `metadata` JSON ; une migration
   ultérieure pourra le promouvoir en colonnes.
5. Les points des Lots 2 à 6 ne sont pas traités : suppression d'un upload
   qualifié (Lot 2, décision : refus contrôlé), qualité/nettoyage (Lot 3),
   qualification contextuelle sans migration (Lot 4), observabilité (Lot 5),
   E2E complets (Lot 6).
6. Les tests d'intégration dépendent de la base locale ; aucun test réseau
   réel n'a été exécuté dans ce lot.
