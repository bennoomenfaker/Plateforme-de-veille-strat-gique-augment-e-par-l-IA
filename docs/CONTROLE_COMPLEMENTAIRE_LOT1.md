# Contrôle complémentaire — Lot 1 (cycle automatique)

> **Date** : 2026-12-15
> **Mode** : lecture seule. Aucun code, aucune configuration, aucune migration,
> aucune base modifiée. Seul ce document est créé.
> **Périmètre examiné** : `processing.config.ts`, `processing.service.ts`,
> `scheduler.service.ts`, les tests Lot 1, `VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md`.

## Synthèse

Le Lot 1 corrige correctement les défauts fonctionnels (job vide, reprise des
`FAILED`, filtrage, statistiques). En revanche, **la concurrence entre
plusieurs instances n'est pas garantie** : le contrôle `RUNNING` et la création
du job ne sont pas atomiques, et un job légitimement long peut être déclaré
abandonné après 15 minutes. Les tests actuels valident un seul processus, pas
plusieurs instances.

Niveaux utilisés : **Élevé** (peut provoquer double traitement ou perte
d'état), **Moyen** (incohérence récupérable), **Faible** (documentation/typage).

## 1. Un job `RUNNING` depuis plus de 15 minutes peut-il être encore actif ?

- **Constat** : Oui. Tout job `RUNNING` dont `started_at` (ou `created_at`) est
  plus ancien que `PROCESSING_JOB_STALE_MINUTES` (15 min par défaut) est marqué
  `FAILED` **sans vérifier s'il progresse encore**. Aucun battement de cœur
  (« heartbeat ») n'existe.
- **Preuve** : `processing.service.ts:182-199` (`releaseStaleJobs` : `updateMany`
  sur `status: RUNNING` et `started_at < staleBefore`, sans filtre de plan ni
  d'activité récente) ; appelé avant chaque `processProject` (`:659`) et
  `processByPlan` (`:741`), donc par l'API et par le cron. Un lot de 100
  documents peut dépasser 15 min (extraction PDF jusqu'à 60 s par document,
  `PDF_EXTRACT_TIMEOUT_MS=60000`). Test existant
  `processing-cycle.integration.spec.ts:187-226` : il force un `started_at` de
  2020 et attend que le job soit marqué `FAILED`, mais ne teste pas un job
  encore actif.
- **Risque (Élevé)** :
  1. un job long est marqué `FAILED` pendant qu'il travaille ;
  2. une autre instance peut créer un second job et retraiter les mêmes
     documents ;
  3. le job initial, à la fin de `runBatch`, réécrit `status` en `DONE`
     (`processing.service.ts:614-631`, `update` sans condition sur `status`),
     écrasant `FAILED` : l'historique devient incohérent.
  4. `updateMany` est global : il peut libérer des jobs d'autres plans/projets
     en cours.
- **Recommandation** : distinguer activité et ancienneté. Sans migration :
  écrire un battement de cœur par élément traité (par exemple
  `logs.heartbeat_at` via une mise à jour du job après chaque item) et fonder
  l'expiration sur ce battement ; augmenter la fenêtre par défaut ; filtrer
  `releaseStaleJobs` sur le plan/projet concerné ; finaliser le job avec une
  mise à jour conditionnelle (`where: { id, status: 'RUNNING' }`) pour ne jamais
  écraser un état terminal.

## 2. Deux instances backend peuvent-elles traiter simultanément le même `ProcessedItem` ?

- **Constat** : Oui pour un `ProcessedItem FAILED` ; partiellement pour un
  `RawItem` neuf (la contrainte unique `raw_item_id` bloque le doublon
  d'insertion, mais les deux instances ont déjà exécuté le traitement).
- **Preuve** :
  - `activeProjectLocks` est une `Set` en mémoire du processus
    (`processing.service.ts:34`, `:167-176`) : elle ne voit pas les autres
    instances.
  - Le contrôle `hasRecentRunningJob` puis `processingJob.create`
    (`processing.service.ts:658-675` pour projet, `:740-759` pour plan) sont
    deux requêtes séparées : deux instances peuvent lire « aucun job RUNNING »
    puis créer chacune leur job. Aucune contrainte d'unicité n'empêche deux
    jobs `RUNNING` sur le même plan/projet.
  - Pour un `FAILED`, `processOneItem` lit la ligne (`:259`), puis la met à
    jour (`:438-442`) : deux instances peuvent lire `FAILED` et exécuter le
    même document, puis écrire la même ligne.
  - Pour un document neuf, `processedItem.create` protège par `P2002`
    (`:411-416`), mais le calcul (nettoyage, quasi-doublon) a déjà eu lieu
    deux fois ; la qualification est appelée par le gagnant seulement.
- **Risque (Élevé)** : double travail, double incrément perdu, deux
  qualifications concurrentes, voire inversion d'état final si l'un réussit et
  l'autre échoue.
- **Recommandation** : un verrou en base (verrou consultatif PostgreSQL
  `pg_advisory_lock` sur le projet/plan, ou transaction avec
  `SELECT ... FOR UPDATE`) autour de la vérification + création du job. Sans
  migration, ce verrou peut être pris avec `$queryRaw`/`$executeRaw`. Tenir le
  verrou pendant tout le lot, ou réserver chaque item par un état `RUNNING`
  atomique.

## 3. Le contrôle des jobs `RUNNING` et la réservation des documents sont-ils atomiques ?

- **Constat** : Non. C'est une séquence de requêtes indépendantes, sans
  transaction ni réservation par document.
- **Preuve** : enchaînement `selectEligibleRawItems` → verrou mémoire →
  `releaseStaleJobs` → `hasRecentRunningJob` → `processingJob.create` →
  `runBatch` (`processing.service.ts:640-675` et `:719-762`). La sélection
  (`:228-251`) ne pose aucun marqueur sur les `RawItem` ou `ProcessedItem` ;
  aucun champ de « réservation » ou de « bail » n'est écrit. Le commentaire du
  lot dit explicitement que le verrou mémoire ne couvre pas le multi-instance.
- **Risque (Élevé)** : fenêtre de course entre la sélection et la création du
  job (et entre deux vérifications `RUNNING`), double traitement possible,
  surtout pour les `FAILED` qui n'ont pas de protection d'insertion.
- **Recommandation** : rendre la séquence atomique en base. Option sans
  migration : verrou consultatif PostgreSQL sur `project_id`/`plan_id` couvrant
  tout le lot, ou réservation atomique de chaque `RawItem` en créant un
  `ProcessedItem` `RUNNING` (l'unicité de `raw_item_id` sert alors de
  réservation) puis mise à jour vers `DONE`/`SKIPPED`/`FAILED`, avec reprise des
  `RUNNING` périmés. Option plus propre (migration future) : colonne
  `claimed_by`/`lease_expires_at` ou index unique partiel sur les jobs
  `RUNNING`.

## 4. Deux reprises simultanées d'un `FAILED` peuvent-elles dépasser le plafond ?

- **Constat** : Oui en nombre réel d'exécutions ; le compteur stocké ne
  dépasse pas la valeur écrite par le dernier écrivain, mais il y a perte
  d'incrément.
- **Preuve** : `processOneItem` lit `existing` une fois (`:259-268`) et
  calcule `attempts = existing.attempts + 1` (`:420-428`) puis fait un
  `update` inconditionnel par `id` (`:439-442`). Deux instances qui lisent
  `attempts = 2` avec un plafond de 3 exécutent toutes deux le document (4e et
  5e tentative réelle) et écrivent toutes deux `attempts = 3`. Si l'une réussit
  (`DONE`) et l'autre échoue (`FAILED`), le dernier écrivain détermine l'état
  final : un document réussi peut redevenir `FAILED`.
- **Risque (Élevé)** : dépassement effectif du plafond, compteur faux,
  régression d'état `DONE` → `FAILED`.
- **Recommandation** : incrément atomique conditionnel (compare-and-set) :
  `updateMany({ where: { id, processing_status: 'FAILED' }, data: ... })` avec
  contrôle du compteur dans la même transaction, ou `SELECT ... FOR UPDATE`
  dans une transaction, ou le verrou de projet du point 3. Ne mettre à jour
  l'état `FAILED` que si le document n'est pas déjà `DONE`.

## 5. Une erreur pendant la mise à jour du job peut-elle laisser un état incohérent ?

- **Constat** : Oui.
- **Preuve** :
  - `runBatch` traite tous les items puis met à jour le job en une seule fois
    (`processing.service.ts:604-631`). Si cette mise à jour échoue, les
    `ProcessedItem` et qualifications sont déjà écrits, mais le job reste
    `RUNNING` ; le `finally` libère le verrou local (`:700-702`, `:777-779`).
  - Le rattrapage d'erreur (`:686-697`, `:763-775`) fait aussi un
    `processingJob.update` sans `try/catch` : une erreur de cette mise à jour
    masque l'erreur initiale et laisse le job `RUNNING`.
  - `processOneItem` trace l'échec en « best effort » (`:419-460`) : si cette
    écriture échoue, le job comptera un `failed` sans ligne `FAILED` en base.
  - `releaseStaleJobs` marque le job `FAILED` plus tard sans réconcilier
    `processed`/`failed`, et `runBatch` peut ensuite le repasser `DONE` (point
    1).
- **Risque (Moyen à Élevé)** : job `RUNNING` fantôme, compteurs faux, reprise
  qui retraite des documents déjà `DONE` (filtrés par `findUnique`, donc
  marqués `skipped`, mais le job précédent reste incohérent), écrasement d'un
  état terminal.
- **Recommandation** : mettre à jour le job à chaque item (ou au moins par
  petits lots) pour borner la perte ; entourer toutes les mises à jour de job
  d'un `try/catch` qui journalise ; utiliser `updateMany({ where: { id, status:
  'RUNNING' } })` pour ne pas écraser un état final ; prévoir une
  réconciliation au démarrage des jobs `RUNNING` abandonnés.

## 6. Le compteur de tentatives survit-il aux redémarrages ?

- **Constat** : Oui, dans le cas normal.
- **Preuve** : il est stocké dans `ProcessedItem.metadata.processing_retry`
  (JSON PostgreSQL), écrit à chaque échec (`processing.service.ts:420-454`) et
  relu par `selectEligibleRawItems` (`:244-250`) et `processOneItem`
  (`:266-267`) ; aucune valeur en mémoire n'est utilisée pour le compteur.
  Les verrous en mémoire, eux, disparaissent au redémarrage, ce qui est sans
  effet sur le compteur.
- **Risque (Faible)** : si l'écriture de la trace d'échec échoue (base
  indisponible), aucune tentative n'est enregistrée ; un document peut alors
  être retenté au-delà du plafond après le retour de la base. De même, un
  `FAILED` ancien sans métadonnée est compté à 0 tentative.
- **Recommandation** : conserver le stockage en base ; lors d'un échec de
  trace, remonter l'information dans le job/logs pour visibilité. Une future
  migration pourra ajouter des colonnes dédiées et une contrainte.

## 7. Les états `DONE`, `PARTIAL` et `FAILED` sont-ils correctement interprétés par les statistiques et les consommateurs API ?

- **Constat** : Partiellement.
  - `getStats` est cohérent au niveau des documents : `pending` = `RawItem` sans
    `ProcessedItem`, `done`/`skipped`/`failed` séparés, `total_processed` =
    `done`, `completion_rate` sur `done` (`processing.service.ts:847-903`).
  - `PARTIAL` n'existe pas dans les statistiques : elles portent sur les
    documents, pas sur les jobs. Aucune route API n'expose les `ProcessingJob`
    (recherche `processingJob` hors service et tests : aucune occurrence dans
    un controller). Seuls la réponse du déclenchement de traitement
    (`ProcessingController` retourne `...result`, donc `outcome`) et les logs du
    scheduler voient `outcome`.
  - En base, un job partiel a `status = DONE` et `logs.outcome = PARTIAL`,
    `error = "PARTIAL: …"` (`processing.service.ts:614-631`). Un lecteur qui ne
    regarde que `status` voit un succès.
  - `by_source_type` regroupe tous les `ProcessedItem` (y compris `SKIPPED` et
    `FAILED`) alors que `by_language` ne compte que `DONE`
    (`processing.service.ts:870-880`) : incohérence possible dans l'UI.
  - Le type frontend `ProcessingStats` (`frontend/src/types/index.ts:233-241`)
    ne déclare ni `done`, ni `skipped`, ni `failed` ; l'UI
    `ProjectProcessedItemsPage.tsx:127-140` n'affiche que `total_raw`,
    `total_processed`, `pending`, `completion_rate` — fonctionne, mais ne montre
    pas les échecs. `processing_status` frontend (`types/index.ts:209`) omet
    `CANCELLED`.
- **Risque (Moyen)** : confusion « job `DONE` » vs « lot partiel » côté base et
  futurs écrans ; `skipped`/`failed` invisibles pour l'utilisateur ; écart
  entre `by_source_type` et `by_language`.
- **Recommandation** : exposer un endpoint de lecture des jobs avec un champ
  dérivé `outcome` lu depuis `logs.outcome` (sans migration) ; mettre à jour le
  type frontend et l'écran avec `done`/`skipped`/`failed` ; limiter
  `by_source_type` à `DONE` ou préciser la sémantique ; ajouter `CANCELLED` au
  type frontend.

## 8. Les tests actuels prouvent-ils réellement les scénarios multi-instance ?

- **Constat** : Non.
- **Preuve** :
  - `processing-cycle.integration.spec.ts:162-185` lance deux appels
    `Promise.all` sur **la même instance** `processing` dans **le même
    processus** : le second est arrêté par la `Set` en mémoire
    (`acquireProjectLocks`) avant même d'atteindre le contrôle en base. Ce test
    ne traverse donc pas `hasRecentRunningJob` ni la course
    vérification/création.
  - `:187-226` simule une autre instance en insérant à la main un job
    `RUNNING` récent : cela prouve le filtre `hasRecentRunningJob`, pas
    l'atomicité ni deux créations simultanées.
  - Aucun test ne couvre : deux instances créant un job en même temps, deux
    reprises simultanées d'un `FAILED`, un job encore actif au-delà de 15 min,
    une erreur de `processingJob.update`, ni la réconciliation après
    redémarrage.
  - Les tests unitaires (`processing-cycle.spec.ts`) simulent Prisma ; les
    3 suites d'intégration (17 tests) incluent d'autres scénarios du build
    précédent (qualification, paragraphes, catch-up), pas 17 tests de
    concurrence multi-instance.
- **Risque (Élevé)** : les limites de concurrence restent non démontrées en
  conditions réelles ; le rapport `VALIDATION_LOT1_CYCLE_AUTOMATIQUE.md` est
  trop optimiste s'il laisse penser que le multi-instance est couvert
  (la limite était signalée, mais sans test dédié).
- **Recommandation** : ajouter des tests d'intégration ciblés avec deux
  instances `ProcessingService` distinctes (deux objets, sans verrou mémoire
  partagé — ou désactiver le verrou mémoire en test) sur le même projet :
  1. course `processByPlan` simultanée → un seul job, aucun doublon ;
  2. course sur un `FAILED` → une seule exécution, compteur incrémenté une fois,
     état final stable ;
  3. job `RUNNING` actif avec battement de cœur récent > 15 min → non expiré ;
  4. échec de mise à jour du job → état observable et réconciliable.

## Conclusion du contrôle

| Point | Verdict | Gravité |
|---|---|---|
| 1. Expiration d'un job long | À corriger (pas de heartbeat, expiration globale) | Élevé |
| 2. Double traitement multi-instance | Possible (verrou mémoire local, check/création non atomiques) | Élevé |
| 3. Atomicité contrôle + réservation | Absente | Élevé |
| 4. Dépassement du plafond en reprise simultanée | Possible (mise à jour non conditionnelle) | Élevé |
| 5. Incohérence sur erreur de mise à jour du job | Possible | Moyen à Élevé |
| 6. Persistance du compteur | OK (stocké en base) | Faible |
| 7. Interprétation `DONE`/`PARTIAL`/`FAILED` | Partielle (pas d'API jobs, stats par document) | Moyen |
| 8. Preuve multi-instance par les tests | Non démontrée | Élevé |

**Recommandation avant le Lot 2** : accepter le Lot 1 pour le cycle
mono-instance, mais traiter en priorité les points 1 à 4 (heartbeat ou fenêtre
adaptée, verrou en base ou réservation atomique, mise à jour conditionnelle)
et ajouter les tests multi-instance. Le Lot 2 n'est pas commencé ; aucune
modification n'a été faite dans ce contrôle.
