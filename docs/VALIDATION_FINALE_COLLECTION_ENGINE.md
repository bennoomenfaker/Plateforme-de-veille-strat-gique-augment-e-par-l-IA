# Validation finale — Collection Engine et rattrapage collecte → processing

Date : 2026-12-15 · Environnement : local uniquement (PostgreSQL `veille-db-1` sur `127.0.0.1:5434`, MinIO `veille-minio` sur `127.0.0.1:9100`, stockage local pour les tests de collecte).
Aucun commit, aucun push, aucun accès VPS/production, aucune migration, aucune dépendance ajoutée.

## 1. État initial constaté

Le brief indiquait « code non commité » : ce n'était plus exact au démarrage de cette mission.
Le travail d'OpenCode a été commité avant la mission dans **`64123cd`** (« 15/12 opencode et ce qui fais »).

- `git status` au début : **vide** (arbre propre).
- Contenu de `64123cd` : **15 fichiers**, 732 ajouts, 26 suppressions.
  - 13 fichiers de code/test ;
  - 1 document d'audit créé : `docs/AUDIT_GLOBAL_COLLECTION_ENGINE_ET_TRANSITION_ANALYSE.md` ;
  - 1 note de passation créée : `docs/PASSATION_OPENCODE_EXTRACTION_PDF_ET_QUALIFICATION.md`.
- Tous ces changements sont préservés, aucun n'a été écrasé.

### Modifications faites pendant cette mission (non commitées)

| Fichier | Nature | Raison |
|---|---|---|
| `backend/src/scheduler/scheduler.service.ts` | correction | deux défauts bloquants du cron, démontrés par test réel (voir § 2.4) |
| `backend/src/scheduler/scheduler.service.spec.ts` | test mis à jour | le mock suit la requête SQL réelle |
| `backend/src/scheduler/__tests__/catch-up.integration.spec.ts` | nouveau test d'intégration | chaîne rattrapage → processing → qualification en base réelle |
| `backend/src/qualification/__tests__/15-semantic-audit.spec.ts` | nouveau test | audit de la qualification lexicale (livrable 2) |
| `backend/src/collection-engine/__tests__/collection-pdf-extraction.spec.ts` | 2 tests ajoutés | source API via `PoliteHttp` ; lien PDF refusé non compté |
| `backend/src/processing/__tests__/processing-qualification.spec.ts` | 1 test ajouté | contrat de sélection `take: 100` |

---

## 2. Vérification du scheduler

Fichier : `backend/src/scheduler/scheduler.service.ts`.

| # | Contrôle | Constat | Preuve |
|---|---|---|---|
| 1 | Sélection des plans | `SELECT DISTINCT r.collection_plan_id … LEFT JOIN "ProcessedItem" p ON p.raw_item_id = r.id WHERE p.id IS NULL LIMIT 5` | Code + test d'intégration S7 |
| 2 | Limite de 5 plans | `LIMIT 5` (constante `MAX_CATCHUP_PLANS_PER_TICK = 5`), appliqué sur les plans distincts | Test unitaire « ne dépasse pas la borne » + S7 |
| 3 | Absence de `ProcessedItem` | `LEFT JOIN … WHERE p.id IS NULL` | S6 : après traitement, le plan n'est plus éligible |
| 4 | Anciens documents | **Non filtré** : tout `RawItem` sans `ProcessedItem` est repris, quel que soit l'âge ou le fait que le plan soit actif ou non | Code + proposition § 2.5 |
| 5 | Concurrence entre deux exécutions | **Aucun verrou** : deux ticks ou deux instances peuvent sélectionner le même plan | Analyse code ; proposition § 2.6 |
| 6 | Reprise après erreur | Chaque plan est dans son propre `try/catch` ; un échec n'arrête pas les autres plans ; les items restants sont repris au tick suivant | Test unitaire existant + code |
| 7 | Doubles `ProcessingJob` | `processByPlan` crée toujours un job, même si 0 item reste (constaté S5) ; aucune protection contre deux jobs simultanés | S5 + § 2.6 |
| 8 | Plus de 5 plans éligibles | 5 plans traités par tick, les suivants au tick d'après (minute 30 de l'heure suivante) | Code + test unitaire |
| 9 | Cron valide | `@Cron('30 * * * *')` : 30 minutes après la collecte (`EVERY_HOUR`, minute 0) | Code |
| 10 | Schéma Prisma | Aucune modification ; aucune migration | `git status` |

### 2.4 Deux défauts trouvés et corrigés (le cron ne faisait rien en réel)

Les tests unitaires d'OpenCode mockaient Prisma : ils ne voyaient pas la requête réelle.

**Défaut 1 — requête refusée par Prisma.**
`collection_plan_id` est une colonne **non nulle** dans `RawItem`. Le filtre
`collection_plan_id: { not: null }` est rejeté à l'exécution par Prisma
(`PrismaClientValidationError`). Le `try/catch` global avalait l'erreur et
loguait seulement « Erreur rattrapage processing ». Résultat : **le cron ne
traitait jamais aucun document**.
Preuve : premier passage du test `catch-up.integration.spec.ts` (S6), `processed` restait `null`.

**Défaut 2 — `distinct` + `take` Prisma limitait les lignes, pas les plans.**
Prisma applique `take` à la requête SQL puis `distinct` en mémoire. Avec 6 items
en attente dans un plan et 1 dans un second, `take: 5` renvoyait 5 lignes du
premier plan puis 1 seul plan distinct : les autres plans attendaient un tick,
et un plan très chargé pouvait occuper la place des 4 autres.
Preuve : test S7 avec l'ancienne requête (`distinctPlans.size = 1`), puis avec
la requête SQL corrigée (`distinctPlans.size = 2`).

**Correction appliquée** : une requête SQL `SELECT DISTINCT … LIMIT 5` via
`prisma.$queryRaw` (constante `5` paramétrée), sans changement de schéma.
Tests mis à jour : `scheduler.service.spec.ts` (mock `$queryRaw`),
`catch-up.integration.spec.ts` (S4 à S7).

### 2.5 Stratégie proposée — ne pas retraiter les documents historiques

Sans migration (compatible tout de suite) :

1. **Date plancher par variable d'environnement** : `PROCESSING_CATCHUP_SINCE`
   (ISO 8601, ex. `2026-12-15T00:00:00Z`). Le cron ajoute
   `r.fetched_at >= $1`. Les documents plus anciens ne sont repris que par un
   traitement manuel explicite. Défaut proposé si la variable est absente :
   aucune reprise (désactivé) ou la date la plus récente, au choix du décideur.
2. **Plans actifs seulement** (option) : joindre `CollectionPlan` et exiger
   `is_active = true` ; les plans archivés restent hors du rattrapage.
3. **Traitement explicite d'un plan** : la route « traiter par plan » existante
   reste le seul moyen de traiter un ancien plan.

Avec migration (à autoriser explicitement plus tard) :

4. Ajouter `RawItem.collection_job_id` ou `CollectionPlan.processing_since` pour
   lier un item à sa collecte et ne rattraper que ce qui vient d'être collecté.
   C'est la solution cible de la note de code actuelle (« aucun
   `collection_job_id` n'existe »).

Recommandation : option 1 immédiatement (une variable, aucune migration),
option 4 comme cible.

### 2.6 Concurrence — stratégie proposée

Le code n'a ni verrou ni test d'existence d'un job en cours.

- **Sans migration** : avant de créer un job, `processByPlan` vérifie s'il existe
  un `ProcessingJob` avec `plan_id`, `status: 'RUNNING'` et
  `started_at > now() - 10 min` ; si oui, il ne fait rien et le log indique
  « plan déjà en cours ». Ce n'est pas atomique entre deux instances, mais
  suffit en mono-instance.
- **Robuste** : verrou PostgreSQL `pg_try_advisory_lock(hashtext(planId))`
  dans la requête ou avant le traitement, libéré en `finally` ; ou index unique
  partiel sur `ProcessingJob(plan_id) WHERE status = 'RUNNING'` (migration).
- Dans tous les cas : `ProcessedItem.raw_item_id` est unique, donc un double
  traitement d'un même item échoue en doublon et ne crée pas de seconde ligne ;
  le risque réel est un second `ProcessingJob` et des compteurs incohérents.

---

## 3. Scénarios E2E 1 à 7

Le rapport d'audit et le dépôt ne contiennent **aucune liste numérotée des
scénarios 1 à 7** (c'est une consigne de session OpenCode non écrite). Les sept
scénarios ci-dessous sont donc construits à partir des corrections auditées
(§ brief) et exécutés réellement.

| # | Scénario | Nature | Résultat | Preuve |
|---|---|---|---|---|
| 1 | Redirection SSRF : publique acceptée, privée refusée | unitaire | PASS | `security.spec.ts` (2 tests) ; `http-politeness.spec.ts` |
| 2 | Source API via `PoliteHttp` : borne 2 Mo, 5 redirections revalidées, privé refusé | unitaire | PASS | `collection-pdf-extraction.spec.ts` (nouveau test) |
| 3 | Lien PDF refusé : aucun `RawItem`, compté en échec | unitaire | PASS | `collection-pdf-extraction.spec.ts` (nouveau test) |
| 4 | `processByPlan` : `ProcessingJob` + décisions `KEEP`, `REVIEW`, `EXCLUDE` en base | intégration DB réelle | PASS | `catch-up.integration.spec.ts` S4 |
| 5 | Relance : aucun doublon de décision ; job vide créé | intégration DB réelle | PASS | S5 |
| 6 | Cron rattrapage : `ProcessingJob` `SCHEDULED`, décision créée, plan non repris au tick suivant | intégration DB réelle | PASS | S6 |
| 7 | Sélection réelle : 6 items dans un plan + 1 dans un autre → 2 plans vus | intégration DB réelle | PASS | S7 |

Données créées par les tests : préfixe `catchup-<horodatage>` et `t511-…`,
supprimées en `afterAll`. Contrôle après exécution : 0 `RawItem` en attente,
0 projet `Rattrapage catchup-%`, 0 `ProcessingJob` `catchup-%`.

Hors périmètre (non exécuté, non autorisé) : collecte réseau réelle, lot WEB
public, MinIO distant, production.

---

## 4. Tests techniques réellement exécutés

Environnement : Node du conteneur de travail, PostgreSQL local, MinIO local,
`dist/pdf-extraction/pdf-extract.child.js` présent après build.

| Vérification | Commande | Résultat |
|---|---|---|
| TypeScript backend | `npx tsc --noEmit -p tsconfig.json` | **0 erreur** |
| Build backend | `npm run build` (`nest build`) | **OK** |
| TypeScript frontend | `npx tsc -b` | **0 erreur** |
| Suite backend complète | `npx jest --runInBand` avec variables MinIO locales | **71 suites / 582 tests / 0 échec / 0 ignoré** |

Détail des types de tests dans cette suite (tous exécutés, aucun ignoré) :

- Playwright / navigateur : `browser-connector.spec.ts` (52 s) — PASS ;
- extraction PDF : `pdf-extractor.integration.spec.ts`, `pipeline-pdf.integration.spec.ts`, `processing-pdf.spec.ts` — PASS ;
- MinIO : `pdf-scraper-minio.integration.spec.ts`, `pipeline-pdf.integration.spec.ts` — PASS ;
- qualification : 15 suites `qualification/` dont le nouvel audit sémantique — PASS ;
- processing : `processing-qualification.integration.spec.ts` (KEEP réel en base) — PASS ;
- scheduler : `scheduler.service.spec.ts` + `catch-up.integration.spec.ts` — PASS.

Comptage : 561 (étape 3) + 7 (OpenCode) + 14 (cette mission : 7 sémantique,
4 intégration, 2 collecte, 1 processing) = **582**.

Aucun test non exécutable dans cet environnement (DB et MinIO disponibles).
Les tests qui dépendent de MinIO ou de la DB sont ignorés automatiquement
quand l'environnement manque ; ce n'était pas le cas ici.

---

## 5. Périmètre de ce qui est prouvé

| Niveau | État |
|---|---|
| Implémentation | 13 fichiers OpenCode + 2 corrections scheduler (cette mission) |
| Tests unitaires | Oui (scheduler, SSRF, API, PDF refusé) |
| Tests d'intégration réels | Oui : DB locale, MinIO local, extraction PDF, décisions en base |
| Validation E2E « collecte → qualification » | Oui avec **réseau simulé** (fixture déposée, téléchargement mocké) ; non fait avec réseau réel |
| Production | Non concernée, non testée |

## 6. Verdict

**B — fonctionnement partiellement validé, réserves restantes.**

Le socle est prouvé localement, y compris la chaîne rattrapage → processing →
qualification en base réelle, après correction de deux défauts qui rendaient le
cron inopérant. Cette validation **n'autorise pas la production** et ne vaut
pas validation d'un lot réseau réel.

Réserves restantes :

1. pas de verrou contre deux exécutions simultanées du rattrapage ;
2. pas de borne sur l'âge des documents repris (stratégie proposée § 2.5) ;
3. `processByPlan` crée un job vide lors d'une relance sans item ;
4. collecte réseau réelle non testée ;
5. qualification limitée aux mots-clés littéraux (voir
   `VALIDATION_PROCESSING_QUALIFICATION.md`).
