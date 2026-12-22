# Rapport — Recette fonctionnelle de la persistance stratégique VeilleAI

Date : 2026-12-22. Mission : vérification et corrections locales non destructives.
Aucun commit, aucun push, aucune migration sur la base principale, aucun backfill,
aucun déploiement. Base isolée jetable supprimée en fin de recette.

## 1. État Git initial

- Branche : `main`.
- Dernier commit : `a7f98e8 feat(craap): integrate CRAAP evaluation into processed items` (inchangé).
- Travail en cours non commité : **98 entrées** dans `git status --short` (les 84 entrées
  préexistantes annoncées ne sont plus exactement 84 ; l'état actuel a été préservé sans
  aucune réécriture d'historique, aucun `reset`, `clean`, `checkout`, `stash` ni `rebase`).
- `git diff --cached --stat` : vide (aucun index modifié).
- Fichiers de la phase stratégique identifiés : `backend/prisma/schema.prisma`,
  `backend/prisma/migrations/20261222120000_strategic_insights/`,
  `backend/src/insight-engine/strategic-insight.service.ts`,
  `backend/src/insight-engine/__tests__/`, `backend/src/insight-engine/insight-engine.{controller,module}.ts`,
  `frontend/src/components/StrategicInsightsPanel.tsx`, `frontend/src/services/api.ts`,
  `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`,
  `frontend/src/pages/dashboard/DashboardPage.tsx`,
  `frontend/scripts/strategic-insights-ui-check.mjs`, docs.
- `.env` et secrets non modifiés. Conteneurs existants `veille-db-1` et `veille-api-1`
  non redémarrés, non remplacés, non arrêtés.

## 2. Audit technique (Phase A)

- Modèle Prisma conforme à la migration : enums `StrategicCategory`/`InsightStatus`,
  6 colonnes nullables sur `Insight`, tables `InsightEvidence` et
  `InsightHypothesisEvaluation`, FK composites `(project_id, id)`, unicité
  `(project_id, dedup_key)` et `(project_id, id)`.
- Migration additive uniquement (aucune colonne supprimée/modifiée, aucun backfill).
- Aucune modification du moteur CRAAP ni de la logique QCV.
- Micro-ajustement frontend limité à l'onglet stratégique.

## 3. Scénarios métier (Phase B)

- **B1 Données stratégiques** : les 4 catégories `opportunities`, `threats`, `risks`,
  `advantages` sont traitées ; `evidence_sufficient !== true` est ignoré ; validé par
  tests unitaires et PostgreSQL.
- **B2 Validation des preuves** : un `factId` n'est résolu que via une citation vérifiée
  (`raw_response.factual.citations`) puis vers une `Evidence` persistée du **même projet**,
  **même `enriched_item_id`** et **même `analysis_version`**. Preuve absente, preuve d'un
  autre projet ou citation non persistée → `rejected_no_evidence`, aucun insight créé.
  Limite connue : seules les 8 premières preuves par enrichissement sont persistées par
  l'enrichissement ; une conclusion fondée sur un fait non persisté est rejetée.
- **B3 Hypothèses évaluées** : une `hypothesisIds` sans `HypothesisEvaluation` du même
  projet → `rejected_invalid_relation`. Les évaluations sont lues séparément (table de
  liaison dédiée) ; aucune fusion de score, QCV et CRAAP restent distincts.
- **B4 Déduplication** : `dedup_key = SHA-256(projectId|category|statement|enrichedId|analysisVersion)`.
  Deux générations successives : 0 créé / 4 existants. Deux générations **concurrentes**
  (`Promise.all`) : 4 créés au total, 4 ignorés (P2002), 4 lignes en base, 4 liens preuve,
  2 liens hypothèse, aucun doublon. Deux projets différents ont des clés distinctes
  (isolation testée).
- **B5 Transactions** : trigger temporaire d'échec dans une base isolée →
  aucun `Insight` partiel, aucun lien orphelin.
- **Traçabilité** : test avec 3 preuves dont une non citée ; seules les preuves des
  `factIds` déclarés sont liées, les métadonnées contiennent les `factIds` d'origine.

## 4. Tests API (Phase C)

Nouveau test HTTP réel : `backend/src/insight-engine/__tests__/strategic-insight.http.spec.ts`.
Il monte le vrai `InsightEngineController`, le vrai `StrategicInsightService`, le vrai
`OrgAccessService` et la vraie `JwtStrategy` sur PostgreSQL isolé migré.

- `POST /insight-engine/strategic/generate/:projectId` : 401 sans jeton ; 403 étranger ;
  403 lecteur (`LECTEUR`) ; 201 propriétaire avec 1 enrichissement → `created=4`,
  `evidence_links=4`, `hypothesis_links=2` ; 2e appel → `created=0`, `skipped_existing=4` ;
  projet inexistant → 404 ; projet sans données stratégiques → 201, `created=0`.
- `GET /insight-engine/strategic/:projectId` : 401 sans jeton ; 200 pour lecteur et
  propriétaire ; 403 étranger ; 404 projet inexistant ; filtres catégorie/statut ;
  catégorie ou statut invalide → 400 ; pagination `limit=2` → 2 pages ; projet B → liste
  vide (isolation).
- `GET /insight-engine/strategic/:projectId/:insightId` : 200 pour lecteur ; preuve
  exacte (bon `id`, bon `quote`), document source (`title`, `source_name`, `article_url`),
  évaluation QCV (`weighted_score=0.75`, compteurs) ; 403 étranger ; 404 insight inconnu ;
  404 si l'insight du projet A est demandé via le projet B ; 401 sans jeton.
- Aucun contournement des gardes : les contrôles passent par les vrais guards/services.

## 5. Tests frontend (Phase D)

- `StrategicInsightsPanel.tsx` : onglet et filtres de catégorie présents ; **filtre de
  statut ajouté** (`Tous statuts`, `Proposé`, `Validé`, `Rejeté`) ; **pagination ajoutée**
  (`Précédent`/`Suivant`, `Page x / y`, taille 20) pour ne pas bloquer les insights au-delà
  de la première page ; état de chargement, erreur avec « Réessayer », liste vide, détail
  avec preuves, citation, document/source, hypothèses évaluées QCV séparées et mention
  « aucun score global ».
- Bouton de génération : désactivé pendant l'exécution (`isPending`), texte
  « Génération... », double clic bloqué, compteurs affichés, invalidation de toutes les
  requêtes `strategic-insights` du projet et retour page 1.
- Clé `key={projectId}` ajoutée au panneau pour éviter tout état résiduel entre projets.
- **Non vérifié** : parcours navigateur authentifié réel. Playwright est installé côté
  backend, mais le conteneur `veille-api-1` existant n'embarque pas les nouveaux endpoints
  et la base principale n'est pas migrée (interdictions de redémarrage et de migration) ;
  aucun parcours Chrome authentifié n'a donc été exécuté ni simulé.
- Vérifié par rendu serveur et contrôles statiques : `strategic-insights-ui-check.mjs`
  → **6/6 contrôles passés** (le contrôle « Branchement » a d'abord échoué sur une erreur
  d'ordre de variable dans le script de test, corrigée ; ce n'était pas un défaut applicatif).

## 6. Test d'intégration réaliste (Phase E)

Exécuté dans le test HTTP sur PostgreSQL isolé avec des données synthétiques complètes :
`Project` → `RawItem` → `ProcessedItem` → `EnrichedItem.raw_response.strategic` (4 catégories,
4 citations vérifiées `F1..F4`, `hypothesisIds`) → 4 `Evidence` persistées (dont polarités
`SUPPORT`/`CONTRADICT`) → 1 `HypothesisEvaluation`.

Parcours complet : génération via endpoint (4 insights créés, 4 liens preuve, 2 liens
hypothèse), liste, détail avec preuve, document et QCV, deuxième génération idempotente
(0 créé / 4 ignorés). La chaîne JSON stratégique → base relationnelle → API → réponse
détaillée est donc démontrée de bout en bout sur une base isolée. Données synthétiques,
aucune donnée personnelle ni secret.

## 7. Audit de la fenêtre des 200 éléments (Phase F)

Diagnostic initial : `generateProjectInsights` prenait les 200 enrichissements les plus
récents sans curseur ni pagination. Relancer la génération relisait toujours les mêmes
200 plus récents ; les éléments plus anciens n'étaient **jamais** traités dès qu'un projet
dépassait 200 enrichissements. C'était un défaut fonctionnel démontré.

Correction apportée (sans migration, sans changement de données) :
- parcours paginé par curseur stable `orderBy: [{ enriched_at: 'desc' }, { id: 'desc' }]`
  avec `cursor: { id }, skip: 1`, lots bornés (paramètre `limit`, défaut 200, max 500),
  jusqu'à épuisement ; arrêt si lot vide, lot incomplet ou curseur inchangé ;
- les éléments déjà traités restent identifiés par `(project_id, dedup_key)` et comptés
  `skipped_existing` ; aucune perte de preuve ou de relation existante ;
- les éléments sans sortie stratégique consomment `enriched_scanned` mais ne bloquent
  pas les suivants ;
- erreur inattendue (hors P2002) : la transaction de l'élément est annulée et l'appel
  échoue ; les éléments suivants ne sont pas traités lors de cet appel, mais une relance
  reprend l'ensemble sans doublon grâce à l'idempotence. Comportement conservé
  volontairement pour ne pas masquer une erreur de base.
- Ordre déterministe grâce au second critère `id` (égalité d'`enriched_at`).
- Point de performance à surveiller : chaque clic relit tout l'historique par lots ; pour
  de très gros projets, un état d'avancement persistant serait à prévoir (hors périmètre,
  nécessiterait une migration).

Tests : unitaire pagination (lot de 2 sur 3 éléments) et PostgreSQL isolé (3 enrichissements,
`limit=2` → 3 scannés, 3 créés ; 2e passage → 3 scannés, 0 créé, 3 ignorés).

## 8. Audit des index (Phase G)

Trois index historiques renommés par la migration :
| Avant migration (nom réel PostgreSQL) | Après migration | Colonnes |
|---|---|---|
| `CraapEvaluationReview_project_id_processed_item_id_created_at_i` | `CraapEvaluationReview_project_id_processed_item_id_created__idx` | `(project_id, processed_item_id, created_at)` |
| `DocumentQualificationReview_project_id_processed_item_id_create` | `DocumentQualificationReview_project_id_processed_item_id_cr_idx` | `(project_id, processed_item_id, created_at)` |
| `DocumentQualificationReview_project_id_qualification_id_created` | `DocumentQualificationReview_project_id_qualification_id_cre_idx` | `(project_id, qualification_id, created_at)` |

Diagnostic : les anciennes migrations déclaraient des noms > 63 caractères, tronqués par
PostgreSQL ; Prisma attend une troncature différente (suffixe `_idx`). Sur la base isolée
migrée, `pg_indexes` confirme des colonnes, types btree et caractères unique/non-unique
identiques avant/après. Le renommage est **purement cosmétique** (identifiant d'index) et
s'applique sans erreur sur une base existante (déploiement complet des 20 migrations
réussi). La migration publiée n'a pas été modifiée. En cas de rollback complet, les
noms d'origine devraient être restaurés si nécessaire.

## 9. Corrections éventuelles (Phase H)

1. **Fenêtre 200** — fichier `backend/src/insight-engine/strategic-insight.service.ts` :
   parcours paginé complet (détaillé en §7). Tests : unitaire + PostgreSQL isolé.
2. **UI filtrage/pagination** — fichier `frontend/src/components/StrategicInsightsPanel.tsx` :
   filtre de statut et pagination ajoutés ; `key={projectId}` dans
   `ProjectInsightDashboardPage.tsx` ; contrôle UI mis à jour. Aucune migration.
3. Aucune correction CRAAP/QCV, aucune correction de données, aucune migration ajoutée.

## 10. Tests finaux (Phase J)

| Vérification | Résultat exact |
|---|---|
| `strategic-insight.service.spec.ts` | 12/12 passés |
| `strategic-insight.controller.spec.ts` | 3/3 passés |
| `strategic-insight.postgres.spec.ts` (base isolée) | 8/8 passés |
| `strategic-insight.http.spec.ts` (API + base isolée) | 5/5 passés |
| Suite `insight-engine` complète avec base isolée | 7 suites, **36 passés / 0 échoué / 0 ignoré** |
| Suite `qualification evidence qcv` | 37 suites passées, 1 ignorée ; **390 passés / 0 échoué / 24 ignorés** |
| TypeScript backend (`npx tsc --noEmit`) | EXIT 0 |
| Build NestJS (`npm run build`) | EXIT 0 |
| TypeScript frontend (`npx tsc -b`) | EXIT 0 |
| Build Vite (`npm run build`) | EXIT 0 |
| Contrôles UI stratégiques | 6/6 passés |

Suite CRAAP non rejouée : son code et ses dépendances n'ont pas été modifiés (comme prévu).

## 11. Préparation de la migration locale (Phase I — lecture seule)

État de la base de développement (`veille-db-1`, `veille_db`) constaté par requêtes
strictement en lecture seule :
- 5 projets, **26 insights** (tous rattachés à un projet, 0 `project_id` NULL, 0 orphelin
  `Insight → Project`), 26 `EnrichedItem` dont **0 contient `raw_response.strategic`**,
  5 `Evidence`, 1 `HypothesisEvaluation` (0 orpheline).
- 20 migrations appliquées, 0 échouée ; la migration `20261222120000_strategic_insights`
  n'est **pas** appliquée (les 6 colonnes et les 2 tables n'existent pas encore).
- Colonne `Insight.project_id` : `NOT NULL` ; `HypothesisEvaluation.project_id` : `NOT NULL`.
- Index à renommer présents avec les noms attendus par la migration ; colonnes conformes.
- Compatibilité : les nouvelles colonnes sont nullables ; `dedup_key` nullable n'aura
  aucun conflit sur les lignes existantes ; `(project_id, id)` est unique de fait car
  `id` est clé primaire ; aucun doublon `(hypothesis_id)` n'est possible (`@@unique` déjà
  présent) ; aucun orphelin empêchant les FK composites.

Prérequis avant application sur la base principale (nécessite **votre autorisation
explicite**) :
1. Sauvegarde PostgreSQL récente et vérifiée.
2. Appliquer `prisma migrate deploy` sur la base de développement avec l'API arrêtée ou
   redéployée ensuite avec le code contenant `StrategicInsightService` (le conteneur
   `veille-api-1` actuel ne contient pas les nouveaux endpoints).
3. Vérifier après migration : 26 insights conservés, 6 colonnes présentes, 2 tables créées,
   3 index renommés, aucune migration en échec.
4. Ne pas lancer de backfill. La génération ne créera des insights que lorsqu'un
   enrichissement contiendra `raw_response.strategic` avec `evidence_sufficient=true`
   (actuellement 0 dans la base de développement).

## 12. Limites restantes

- Base principale non migrée : l'API locale actuelle ne sert pas les endpoints stratégiques.
- Parcours navigateur authentifié non exécuté (voir §5).
- Aucun enrichissement réel avec `strategic` présent dans la base de développement :
  le test réaliste a utilisé des données synthétiques conformes au contrat `raw_response`.
- Backfill volontairement absent : les enrichissements historiques antérieurs à
  l'enrichissement à deux étages (sans `raw_response.strategic`) ne produiront rien.
- Limite de 8 preuves persistées par enrichissement : rejet documenté si les faits cités
  dépassent cette limite.
- Coût d'un parcours complet de l'historique à chaque génération sur un très gros projet.
- Une erreur inattendue interrompt l'appel de génération (reprise sûre à la relance).
- Les 3 renommages d'index sont cosmétiques mais devront être pris en compte en cas de
  rollback manuel complet.

## 13. Verdict de recette

**VALIDÉ AVEC RÉSERVES.**

La chaîne `JSON stratégique → Insight persisté → Evidence → HypothesisEvaluation → API`
est validée sur PostgreSQL isolé avec des données synthétiques réalistes, les droits
d'accès et l'isolation sont vérifiés, la déduplication concurrente et les transactions
sont sûres, et l'interface couvre le filtrage par catégorie/statut, la pagination, le
détail et les états d'erreur/vide. Les réserves sont : migration non appliquée à la base
principale, parcours Chrome authentifié non exécuté, base de développement sans
`strategic` réel, et coût du parcours complet sur de très gros volumes.

Conditions nécessaires pour la prochaine phase :
1. Autorisation explicite pour sauvegarde + `prisma migrate deploy` sur la base locale de
   développement, puis redéploiement local de l'API avec le code de cette phase.
2. Après migration locale : exécuter un parcours navigateur authentifié réel sur l'onglet
   « Synthèse stratégique » (Playwright disponible côté backend).
3. Décider ensuite, avec preuves, d'un éventuel commit ciblé (sans inclure les
   modifications préexistantes du worktree).
