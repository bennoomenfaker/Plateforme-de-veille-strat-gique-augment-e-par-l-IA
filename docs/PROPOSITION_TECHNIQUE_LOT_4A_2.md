# Proposition technique — Lot 4a-2 : évaluation CRAAP du contenu

> Date : 2026-12-17
> Statut : proposition d'architecture. **Aucune migration, aucun changement de schéma, aucun code applicatif modifié.** Les noms de tables, routes et fichiers nouveaux sont des propositions.

---

## 1. Principes d'architecture

1. Réutiliser les briques existantes (`ProcessedItem`, `RawItem`, `DocumentQualification`, `Evidence`, `quote-verification.ts`, `paragraph-index.ts`, `OrgAccessService`, `ProjectConfigurationService`) avant toute création.
2. Ajouter un module backend dédié **`backend/src/craap/`** (nom proposé, cohérent avec les modules métier existants `evidence/`, `noise/`, `qualification/`). Alternative : `backend/src/analytics/craap/` si un regroupement analytique est créé plus tard ; aucun dossier `analytics` n'existe aujourd'hui.
3. Séparer :
   - le **domaine pur** (types, règles, scoring, extraction de signaux, validation de config) sans base ni réseau ;
   - le **service de persistance** (Prisma, versions, permissions) ;
   - l'**adaptateur IA** (prompt, validation stricte, vérification des ancrages) ;
   - le **contrôleur HTTP** (DTO, `OrgAccessService`).
4. Le backend calcule et valide ; le LLM propose seulement ; l'analyste valide.
5. Aucune intégration au calcul QCV en 4a-2.
6. Aucune dépendance nouvelle (pas de LangChain/LangGraph).

---

## 2. Modèle de données — options et recommandation

### 2.1 Option A — table unique `CraapEvaluation` avec JSON de critères

Une ligne par évaluation ; les 5 critères sont stockés dans un JSON validé contenant `score`, `rationale`, `anchors`, `limitations`.

- Avantages : migration minimale, une seule table, lecture simple.
- Limites : requêtes/filtres par critère difficiles, contraintes SQL faibles, évolution des critères risquée.

### 2.2 Option B — `CraapEvaluation` + `CraapCriterionAssessment` + `CraapEvaluationReview` (recommandée)

Trois tables additives, immuables pour les évaluations et revues :

```prisma
enum CraapCriterion {
  CURRENCY
  RELEVANCE
  AUTHORITY
  ACCURACY
  PURPOSE
}

enum CraapSource {
  RULE
  LLM
  ANALYST
}

enum CraapReviewDecision {
  VALIDATED
  CORRECTED
  REJECTED
}

/// Évaluation immuable d'un document, produite par règle, LLM ou analyste.
/// Plusieurs lignes par document : l'historique n'est jamais écrasé.
model CraapEvaluation {
  id                String        @id @default(uuid())
  project_id        String
  processed_item_id String
  /// Version de l'évaluation pour ce document (1, 2, 3...).
  version           Int
  /// Version d'analyse enrichissement au moment du calcul, si applicable.
  analysis_version  Int?
  source            CraapSource
  status            String        @default("PROPOSED") // PROPOSED | FAILED | INCOMPLETE (statut de la proposition)
  input_hash        String        // hash contenu + config + prompt + métadonnées utiles
  config_version    Int?
  config_hash       String?
  model_used        String?
  prompt_version    String?
  overall_score     Float?        // null si aucun score global ou couverture insuffisante
  coverage          Float         @default(0) // nb critères renseignés / 5
  evaluated_count   Int           @default(0)
  llm_confidence    Float?        // audit uniquement, jamais présentée comme crédibilité
  created_by_user_id String?      // renseigné pour source=ANALYST
  created_at        DateTime      @default(now())

  project        Project       @relation(fields: [project_id], references: [id], onDelete: Restrict)
  processed_item ProcessedItem @relation(fields: [project_id, processed_item_id], references: [project_id, id], onDelete: Restrict)
  created_by     User?         @relation(fields: [created_by_user_id], references: [id], onDelete: Restrict)
  criteria       CraapCriterionAssessment[]
  reviews        CraapEvaluationReview[]

  @@unique([project_id, processed_item_id, version])
  @@unique([project_id, id])
  @@index([project_id, processed_item_id, created_at])
  @@index([project_id, source, created_at])
}

/// Évaluation par critère, rattachée à une évaluation immuable.
model CraapCriterionAssessment {
  id            String        @id @default(uuid())
  evaluation_id String
  project_id    String
  criterion     CraapCriterion
  score         Float?        // [0,1] ou null = non évalué
  label         String?
  rationale     String?       @db.Text
  /// Ancrages observables : métadonnées et/ou citations exactes localisées.
  anchors       Json?
  limitations   String[]      @default([])
  source        CraapSource

  evaluation CraapEvaluation @relation(fields: [evaluation_id], references: [id], onDelete: Restrict)

  @@unique([evaluation_id, criterion])
  @@index([project_id, criterion])
}

/// Décision humaine append-only sur une évaluation.
model CraapEvaluationReview {
  id                        String              @id @default(uuid())
  project_id                String
  evaluation_id             String
  decision                  CraapReviewDecision
  comment                   String?             @db.Text
  reviewer_user_id          String
  /// Si CORRECTED : nouvelle évaluation ANALYST produite par la correction.
  resulting_evaluation_id   String?
  created_at                DateTime            @default(now())

  project     Project         @relation(fields: [project_id], references: [id], onDelete: Restrict)
  evaluation  CraapEvaluation @relation(fields: [evaluation_id], references: [id], onDelete: Restrict)
  resulting   CraapEvaluation? @relation("CraapCorrection", fields: [resulting_evaluation_id], references: [id], onDelete: Restrict)
  reviewer    User            @relation(fields: [reviewer_user_id], references: [id], onDelete: Restrict)

  @@index([project_id, evaluation_id, created_at])
  @@index([evaluation_id])
  @@index([reviewer_user_id, created_at])
}
```

Relations additives à déclarer sur les modèles existants : `Project.craap_config Json?`, `Project.craap_config_version Int @default(1)`, `Project.craap_evaluations CraapEvaluation[]`, `Project.craap_reviews CraapEvaluationReview[]`, `ProcessedItem.craap_evaluations CraapEvaluation[]`, `User.craap_evaluations CraapEvaluation[]`, `User.craap_reviews CraapEvaluationReview[]`. La relation `resulting` nécessite une relation inverse nommée sur `CraapEvaluation`.

Points de conception :

- **`onDelete: Restrict`** protège l'historique (même logique que `DocumentQualificationReview`). La suppression d'un document/projet devra traiter explicitement l'historique CRAAP.
- **`@@unique([project_id, processed_item_id, version])`** garantit plusieurs évaluations ordonnées par document.
- **La FK composite `(project_id, processed_item_id)`** empêche de rattacher une évaluation au document d'un autre projet.
- **Immuabilité applicative** : aucun endpoint `PATCH`/`DELETE` sur `CraapEvaluation` ni `CraapCriterionAssessment` ; une correction crée une nouvelle évaluation `ANALYST` et une revue `CORRECTED`.
- **Append-only renforcé** : comme pour la proposition `ConfigChangeAudit` de 4a-1, une protection PostgreSQL (trigger refusant `UPDATE`/`DELETE` ou révocation des droits) pourra être ajoutée après autorisation de migration.
- Les ancrages (`anchors Json?`) contiennent au maximum des références observables : `{ type: 'METADATA', field: 'published_at', value: '...' }` ou `{ type: 'QUOTE', quote, paragraph_index, char_start, char_end, page_number }`. Aucune citation non vérifiée n'est acceptée.

### 2.3 Option C — réutiliser `InformationTag` / `Evidence`

Non recommandée : les étiquettes sont supprimables, par preuve, et ne portent ni version, ni score par critère, ni revue analyste immutable. Cela mélangerait P8 et P9 et empêcherait de garantir l'append-only.

---

## 3. Configuration par projet

Ajout additif proposé : `Project.craap_config Json?` + `Project.craap_config_version Int @default(1)`.

Champs candidats (à valider métier, aucun défaut arbitraire imposé) :

```json
{
  "enabled": true,
  "llm_enabled": false,
  "weights": {
    "currency": null,
    "relevance": null,
    "authority": null,
    "accuracy": null,
    "purpose": null
  },
  "include_relevance_in_overall": false,
  "min_coverage": 0.6,
  "currency_windows": { "fresh_days": null, "stale_days": null },
  "thresholds": { "low": null, "medium": null, "high": null }
}
```

Recommandations de conception :

- aucun poids ni seuil par défaut non validé : si absents, ne pas produire de score global (critères individuels seulement) ;
- validation stricte avec messages explicites, comme `validateQcvConfigPatch` (`backend/src/common/qcv-config.ts`) ;
- lecture tolérante des données historiques, stockage canonique snake_case ;
- clés inconnues préservées lors d'un patch, comme `ProjectConfigurationService` ;
- incrément de `craap_config_version` dans la même transaction ;
- le hash de configuration et la version sont enregistrés dans chaque `CraapEvaluation`.

---

## 4. Services et modules backend proposés

### 4.1 Domaine pur — `backend/src/craap/`

| Fichier proposé | Rôle |
|---|---|
| `craap.types.ts` | types `CraapCriterion`, `CraapSource`, `CraapEvaluationDraft`, `CraapCriterionDraft`, ancrages, résultats |
| `craap-config.ts` | défauts/normalisation/validation/stockage de la config projet (modèle `qcv-config.ts`) |
| `craap-features.ts` | extraction déterministe : âge de publication, complétude, publicité, qualité, date, présence de signatures/références/URLs, etc. Aucun accès base |
| `craap-scoring.ts` | calcul de couverture et du score global optionnel ; gestion `null`, seuils, motifs (`COVERAGE_INSUFFICIENT`, etc.) ; jamais de score si poids invalides |
| `craap-schema.ts` | validation stricte de la proposition LLM, bornes, champs obligatoires, rejet des sorties non conformes |
| `craap-anchors.ts` | vérification des ancrages avec `quote-verification.ts` et `paragraph-index.ts` ; rejet des citations introuvables |
| `*.spec.ts` | tests unitaires sans base ni LLM |

### 4.2 Services NestJS

| Fichier proposé | Rôle |
|---|---|
| `craap.service.ts` | orchestration : créer une évaluation déterministe, proposer une évaluation LLM optionnelle, lister, comparer versions, valider/corriger/rejeter, gérer les permissions projet |
| `craap.controller.ts` | routes HTTP + DTO + `OrgAccessService` |
| `craap.module.ts` | imports Prisma/Jwt/SourceRegistry/AiEnrichment selon besoins ; à enregistrer dans `AppModule` |
| `dto/craap-settings.dto.ts` | DTO de configuration avec `@Allow()` pour laisser `ValidationPipe` refuser les clés inconnues |
| `dto/craap-review.dto.ts` | `VALIDATED`/`CORRECTED`/`REJECTED`, commentaire, critères corrigés optionnels |
| `dto/craap-evaluate.dto.ts` | options de réévaluation (ex. `force`, `llm`, `processedItemIds`), bornées |

Intégration avec l'existant :

- **Ne pas appeler CRAAP depuis `EvidenceService` en lecture.** `EvidenceService` reste en lecture seule et sans recalcul.
- **Point d'entrée 1 : réévaluation explicite** via l'API (`POST .../craap/evaluate`).
- **Point d'entrée 2 (optionnel, après validation)** : après un enrichissement réussi, appeler le service CRAAP dans `AiEnrichmentService` dans un `try/catch` non bloquant. Un échec CRAAP ne doit pas transformer un enrichissement réussi en échec. Pour éviter de modifier le flux en v1, l'appel peut rester opt-in via `craap_config.enabled`/`llm_enabled` ou déclenché par lot séparé.
- **Aucun recalcul au GET** : le contrôleur lit uniquement les lignes existantes. Une évaluation absente s'affiche `NON EVALUEE`.

### 4.3 Journaux et erreurs

- Échec fournisseur LLM : aucune `CraapEvaluation` LLM n'est insérée ; la ligne déterministe reste disponible ; l'erreur est journalisée côté serveur sans exposer de secret ni de contenu sensible brut.
- Une tentative de réévaluation sur un même `input_hash` réutilise l'évaluation existante, sauf `force=true` (borné et permission écriture).
- Si une trace des tentatives est exigée, ajouter une table additive `CraapEvaluationAttempt` (option, à ne pas créer sans besoin confirmé). Ne pas confondre une tentative échouée avec une évaluation produit.

---

## 5. Orchestration IA

### 5.1 Ce qui peut être confié au LLM

- **Authority** : repérer les mentions d'auteur/organisme/fonction dans le document, sans inventer de compétence.
- **Accuracy** : repérer les affirmations étayées, les données vérifiables, les incohérences internes.
- **Purpose** : qualifier l'intention éditoriale parmi des catégories bornées.
- **Currency** et **Relevance** : restent déterministes (métadonnées / qualification) ; le LLM ne doit pas recalculer la date ou la pertinence de veille.

### 5.2 Données transmises

- Contenu nettoyé, limité par une constante de troncature explicite et versionnée (mettre en évidence la troncature dans les limites) ;
- titre, URL, date de publication, date de collecte, type de source ;
- contexte projet minimal nécessaire à la pertinence si un contrôle croisé est demandé ;
- aucun secret, aucune clé API, aucune donnée d'un autre projet.

### 5.3 Prompt et sortie structurée

- Prompt dédié, versionné par constante (ex. `CRAAP_PROMPT_VERSION = 'craap-v1'`), stocké dans `prompt_version`.
- Sortie JSON stricte par critère : `{ "criteria": { "AUTHORITY": { "score": 0..1|null, "rationale": "...", "anchors": [...], "limitations": [...] }, ... } }`.
- Ne jamais demander de score global au LLM : le backend le calcule à partir des critères validés et de la configuration.
- Validation backend :
  - JSON parsable et champs attendus ;
  - score fini dans `[0,1]` ou `null` ;
  - `rationale` présente ;
  - ancrages exacts vérifiés dans le contenu ; citation introuvable rejetée ;
  - catégorie `Purpose` limitée à une énumération ;
  - sortie incomplète acceptée uniquement avec critères manquants à `null`, jamais complétée par le backend ;
  - aucune réparation silencieuse ; message d'erreur avec chemin du champ.
- Température et fournisseurs inchangés ; s'appuyer sur `LlmProviderService.generate` existant. En cas d'échec/timeout/JSON invalide : ne pas persister de score LLM, conserver l'évaluation déterministe et l'état lisible.

### 5.4 Éviter les appels inutiles

- Calcul unique à l'écriture, jamais à l'affichage.
- `input_hash = sha256(contenu + config effective + prompt_version + métadonnées utiles)` : si une évaluation `LLM` ou `RULE` existe pour le même hash, ne pas rappeler le LLM sauf demande `force`.
- Réutilisation des évaluations déterministes existantes lors d'un enrichissement forcé si contenu/config inchangés.
- `llm_enabled=false` par défaut : la fonctionnalité reste utilisable en mode déterministe sans appel LLM.

---

## 6. API proposée

Toutes les routes sous `/projects/:projectId`, protégées par `JwtAuthGuard` et `OrgAccessService` (`assertProjectRead` pour GET, `assertProjectWrite` pour écritures).

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `/projects/:projectId/craap-config` | lecture | config CRAAP effective du projet + version |
| `PATCH` | `/projects/:projectId/craap-config` | écriture | modifier la config, validation stricte, incrément de version |
| `GET` | `/projects/:projectId/craap-evaluations` | lecture | liste paginée/filtrable (document, version, source, statut, critère manquant) |
| `GET` | `/projects/:projectId/processed-items/:processedItemId/craap-evaluations` | lecture | historique d'un document, évaluation courante, dernière validation analyste |
| `POST` | `/projects/:projectId/processed-items/:processedItemId/craap-evaluate` | écriture | demander une nouvelle évaluation (`force`, `llm` selon config) ; crée une nouvelle version |
| `POST` | `/projects/:projectId/craap-evaluations/:evaluationId/reviews` | écriture | `VALIDATED`, `CORRECTED` (avec critères), `REJECTED` + commentaire ; lignes append-only |
| `GET` | `/projects/:projectId/craap-evaluations/:evaluationId` | lecture | détail d'une évaluation et de ses critères/ancrages/revues |

Règles de réponse :

- inclure `project_id`, `processed_item_id`, `version`, `source`, `status`, `coverage`, `overall_score`, `criteria[]`, `reviews[]`, `config_version`, `model_used`, `prompt_version` ;
- indiquer l'évaluation **effective** (dernière validation analyste/correction si elle existe, sinon dernière proposition) sans masquer la proposition non validée plus récente ;
- `404` si document/evaluation absent du projet ; `403` si non-membre ou rôle lecture seule en écriture ;
- ne jamais renvoyer de secret, de sortie LLM brute complète non validée ni d'identifiants d'autres projets.

---

## 7. Frontend proposé

| Fichier proposé | Rôle |
|---|---|
| `frontend/src/components/CraapEvaluationPanel.tsx` | affichage des 5 critères, scores/`Non évalué`, justifications, ancrages cliquables, couverture, source, version, limites ; boutons Valider/Corriger/Rejeter/Réévaluer selon permissions |
| `frontend/src/pages/projects/CraapConfigSection` (intégrée à `ProjectQualificationConfigPage.tsx` ou page dédiée) | édition de la config CRAAP avec validation, erreurs lisibles, mention version |
| `frontend/src/services/api.ts` | ajout de `craapService` (config, liste, détail, réévaluation, revue) |

Intégrations UI :

- `ProjectInsightDashboardPage.tsx` (onglet Preuves) : panneau CRAAP par document/preuve, sans mélanger avec la carte « Fiabilité de la source » ni « QCV ».
- `ProjectProcessedItemsPage.tsx` : accès au détail CRAAP du document.
- `ProjectEnrichedItemsPage.tsx` : continuer d'afficher « Confiance LLM » avec l'avertissement ; ne jamais la remplacer par CRAAP.
- `ProjectSourceReliabilityPage.tsx` : rappeler que le registre A–E évalue la source, avec lien/mention vers CRAAP contenu.
- Libellés obligatoires : « Crédibilité du contenu (CRAAP) », « Fiabilité de la source (A–E) », « Pertinence », « QCV », « Confiance LLM (génération) ».
- État `NON EVALUEE` explicite au lieu de 0 ou d'un tiret ambigu.
- Masquer les actions d'écriture pour `LECTEUR` si l'information de rôle est disponible, sans remplacer le contrôle backend.
- Pas de runner de test frontend : validation par `npm run build` et campagne navigateur documentée.

---

## 8. Gouvernance, sécurité et historique

- **Permissions** : mêmes rôles que l'existant (`PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE` écrivent ; `LECTEUR` lit ; non-membre refusé). Aucun nouvel accès accordé par le frontend.
- **Origine tracée** : `source` (`RULE`, `LLM`, `ANALYST`), `model_used`, `prompt_version`, `config_version`, `config_hash`, `created_by_user_id`, `created_at`.
- **Validation humaine** : `CraapEvaluationReview` conserve qui, quand, décision, commentaire. Une validation analyste n'est jamais écrasée par une proposition IA ; la proposition plus récente reste visible comme non validée jusqu'à nouvelle décision.
- **Immuabilité** : aucune mise à jour/suppression d'une évaluation ou d'une revue. Protection DB renforcée à ajouter dans la migration après autorisation (même approche que la proposition `ConfigChangeAudit` de 4a-1).
- **Isolation multi-projets** : FK composites et vérification d'appartenance à chaque route.
- **Données personnelles/secrets** : ne pas journaliser de contenu brut sensible, de clé API ou de token ; limiter les extraits stockés aux justificatifs nécessaires.

---

## 9. Stratégie de migration

**Aucune migration n'est créée pendant 4a-2 (audit).** Proposition pour la phase d'implémentation, après autorisation explicite :

1. Migration **purement additive** : nouveaux enums/tables CRAAP, `Project.craap_config` nullable, `Project.craap_config_version` avec défaut 1, relations Prisma.
2. Aucune colonne existante modifiée, aucune donnée supprimée, aucun backfill silencieux.
3. Les documents existants sans évaluation affichent `NON EVALUEE` ; une évaluation rétroactive éventuelle serait explicite, bornée et tracée.
4. Ajouter les protections append-only et les index après validation de la migration.
5. Tester la migration sur une copie/restauration locale avant toute application (procédure de sauvegarde existante `scripts/backup/*`).
6. Mettre à jour `backend/prisma/schema.prisma` et générer le client uniquement lors de la phase d'implémentation autorisée.

Impact sur l'existant : aucun changement de contrat des routes existantes ; aucun changement de la forme sérialisée de `Evidence` ; aucune modification de `qcv-status.ts` pour 4a-2.

---

## 10. Fichiers existants à lire avant implémentation

- `backend/prisma/schema.prisma` (modèles `ProcessedItem`, `RawItem`, `Evidence`, `DocumentQualification`, `DocumentQualificationReview`, `Project`, `EnrichedItem`, `SourceRegistry`)
- `backend/src/ai-enrichment/ai-enrichment.service.ts`, `two-stage-schema.ts`, `prompt-templates/*`, `quote-verification.ts`, `project-context.service.ts`
- `backend/src/common/paragraph-index.ts`, `backend/src/common/qcv-config.ts`, `backend/src/common/org-access.service.ts`
- `backend/src/evidence/evidence.service.ts`
- `backend/src/qualification/configuration/project-configuration.service.ts` et `.controller.ts`
- `backend/src/processing/content-quality.ts`, `advertisement.ts`, `near-duplicate.ts`, `processing.service.ts`
- `backend/src/source-registry/source-registry.service.ts`
- `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`, `ProjectProcessedItemsPage.tsx`, `ProjectEnrichedItemsPage.tsx`, `ProjectSourceReliabilityPage.tsx`, `ProjectQualificationConfigPage.tsx`
- `frontend/src/services/api.ts`
- `backend/src/ai-enrichment/*.spec.ts`, `evidence.service.spec.ts`, `source-registry.service.spec.ts`, `qualification/configuration/__tests__/*`
