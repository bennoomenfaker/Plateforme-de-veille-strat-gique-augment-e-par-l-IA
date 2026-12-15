# Architecture technique de l'analyse d'information — VeilleAI

> **Date** : 2026-12-05
> **Objet** : décrire l'architecture **réellement déployée** de VeilleAI (composants, flux,
> modèles de données, chaîne LLM, points d'entrée), et signaler les écarts avec
> l'architecture cible.
> **Statut** : lecture seule, aucun développement.
>
> **Mise à jour Lot 3 (2026-12-15)** — chaîne de qualité documentaire :
> `published-date.ts` normalise les dates en UTC (`null` si absente/invalide) ;
> `keyword.filter.ts` applique la normalisation partagée et les groupes
> `ProjectKeyword` ; `cleaning.ts` et `language.ts` sont des modules purs,
> versionnés (`lot3-v1`), appelés par `ProcessingService` et tracés dans
> `ProcessedItem.metadata` (`transformation`, `language_detection`). Aucun
> framework d'orchestration IA (LangChain/LangGraph/n8n/Hexabot) n'est introduit
> dans ce lot ; ces modules restent indépendants de la base et du réseau pour un
> futur moteur d'analyse.

---

## 1. Vue d'ensemble

```
┌──────────────────────────────────────────────────────────────────────┐
│                          FRONTEND (React + Vite)                      │
│  pages/projects, analyse, dashboard, reports, copilot, settings       │
│  services/api.ts  →  fetch HTTP  →  /api/*                            │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP JSON (JWT Bearer)
┌───────────────────────────────▼──────────────────────────────────────┐
│                        BACKEND (NestJS 10)                            │
│  Guards: JwtAuthGuard + OrgAccessService (partiel)                    │
│  Modules métier (controllers + services)                              │
│    auth · organisations · projects · collection-engine · processing   │
│    source-registry · ai-enrichment · evidence · qualification         │
│    insight-engine · analyse · reports · alertes · ai-copilot          │
│    scheduler · upload                                                 │
└──────┬───────────────────┬───────────────────────┬───────────────────┘
       │ Prisma Client      │ HTTP (LLM)            │ fichiers
┌──────▼──────────┐  ┌──────▼──────────────────┐  ┌─▼─────────────┐
│ PostgreSQL      │  │ Mistral → Groq → Ollama │  │ uploads/      │
│ (schéma Prisma) │  │ (fallback séquentiel)   │  │ (PDF stockés) │
└─────────────────┘  └─────────────────────────┘  └───────────────┘
```

- **Backend** : NestJS, TypeScript, Prisma ORM, PostgreSQL.
- **Frontend** : React + Vite + TypeScript, client API centralisé (`services/api.ts`),
  graphiques Recharts.
- **LLM** : appels HTTP directs (pas de SDK obligatoire), chaîne de repli.
- **Stockage fichiers** : `StorageService` commun (`STORAGE_PROVIDER=local` ou `minio`),
  accès via routes authentifiées `/uploads/*` et contrôle d'accès projet (plus de
  statique public). Audit en lecture seule des références de stockage (Lot 2).

---

## 2. Cartographie des modules backend

| Module | Dossier | Rôle réel | Controller ? |
|---|---|---|---|
| `auth` | `src/auth` | JWT, login, refresh, reset | ✅ |
| `organisations` | `src/organisations` | Organisations, membres, rôles | ✅ |
| `projects` | `src/projects` | Projets, objectifs, axes, hypothèses, périmètres | ✅ |
| `collection-engine` | `src/collection-engine` | Plans, connecteurs RSS/WEB/PDF, exécution | ✅ |
| `processing` | `src/processing` | Nettoyage HTML → texte | ✅ |
| `source-registry` | `src/source-registry` | Notes A–E, overrides, config QCV | ✅ |
| `ai-enrichment` | `src/ai-enrichment` | Prompt, appel LLM, preuves, QCV | ✅ |
| `evidence` | `src/evidence` | Lecture preuves + résumé (read-only) | ✅ |
| `qualification` | `src/qualification` | Moteur de qualification P3.3 | ❌ **aucun controller** |
| `insight-engine` | `src/insight-engine` | Tendances, signaux, anomalies, insights | ✅ |
| `analyse` | `src/analyse` | Dashboards, stats, résultats | ✅ |
| `reports` | `src/reports` | Rapport HTML | ✅ |
| `alertes` | `src/alertes` | Cron horaire, alertes | ✅ |
| `ai-copilot` | `src/ai-copilot` | Suggestions, génération de projet | ✅ |
| `scheduler` | `src/scheduler` | Cron de collecte horaire | ⚙️ (interne) |
| `upload` | `src/upload` | Upload PDF/DOCX/TXT, stockage, extraction, suppression contrôlée, audit références | ✅ |
| `prisma` | `src/prisma` | Accès base | ⚙️ |
| `common` | `src/common` | Normalisation texte partagée | ⚙️ |

**Point clé** : `QualificationModule` est importé par `AppModule` mais n'expose **aucune
route** et `QualificationService` n'est appelé par **aucun** autre service (seulement par les
tests). C'est la principale fonctionnalité « présente mais non branchée ».

---

## 3. Le flux de données réel

```
RawItem  ──processing──▶  ProcessedItem  ──enrichment──▶  EnrichedItem
   ▲                            │                              │
   │                            │ (qualification dormante)     ├─▶ Evidence ──▶ HypothesisEvaluation (QCV)
   │                            ▼                              │
 collecte                  DocumentQualification (jamais écrit) └─▶ (topics/entities) ──▶ Trend/WeakSignal/Anomaly
   ▲                                                                                         │
   │                                                                                         ▼
CollectionPlan / Sources                                                                    Insight
                                                                                              │
                                                              Alert ◀── cron alertes ─────────┘
                                                              Report ◀── génération HTML
```

### 3.1 Déclencheurs par étage

| Étage | Déclencheur | Fichier |
|---|---|---|
| Collecte | `@Cron(EVERY_HOUR)` + `POST /collection-plans/:id/run` | `scheduler.service.ts`, `collection.manager.ts` |
| Traitement | `POST /projects/:id/process`, `POST /collection-plans/:id/process`, `@Cron('30 * * * *')` rattrapage | `processing.service.ts`, `scheduler.service.ts` |
| Qualification | automatique après chaque `ProcessedItem DONE` (trigger `COLLECTION`), ou `POST /qualification/*` | `qualification.service.ts` |
| Enrichissement | `POST /projects/:id/enrich`, `POST /collection-plans/:id/enrich` | `ai-enrichment.service.ts` |
| Preuves / QCV | pendant l'enrichissement | `saveEvidence`, `updateHypothesisEvaluation` |
| Insights | `POST /insight-engine/*/detect/:projectId`, `POST /insight-engine/generate/:projectId` | `insight-*` services |
| Alertes | `@Cron(EVERY_HOUR)` | `alertes.service.ts` |
| Rapports | `GET /reports/:projectId` | `reports.service.ts` |

**Aucun orchestrateur** ne chaîne les étages. La collecte n'appelle ni le traitement ni
l'enrichissement. C'est une architecture **en étages indépendants**, pilotée manuellement
(hors crons : collecte horaire, rattrapage traitement/qualification à la minute 30).

**Concurrence du traitement (Lot 1.1)** : la création d'un `ProcessingJob` est
protégée par un verrou consultatif PostgreSQL (`pg_advisory_xact_lock` sur le
projet) dans une transaction courte ; chaque document est réservé atomiquement
(`ProcessedItem` `RUNNING` ou `UPDATE` conditionnel des `FAILED` avec incrément
du compteur) ; un heartbeat est écrit dans `ProcessingJob.logs.heartbeat_at`
avant et après chaque élément ; l'expiration et les finalisations sont
conditionnelles (`status = RUNNING`).

---

## 4. Modèle de données (Prisma) — entités principales

```
User ─┬─ MembreOrganisation ─── Organisation
      └─ Project (owner)          │
                                  └─ Project (org)

Project ─┬─ ProjectPerimeter
         ├─ ProjectKeyword          (REQUIRED / CONTEXT / EXCLUDED)
         ├─ Competitor              (DIRECT / INDIRECT)
         ├─ ProjectObjective ─ ProjectAxis ─ ProjectHypothesis
         │                                     ├─ HypothesisPerimeter
         │                                     └─ CollectionPlan
         │                                          ├─ CollectionPlanSource
         │                                          └─ CollectionPlanKeyword
         ├─ RawItem ─ ProcessedItem ─ EnrichedItem ─┬─ EnrichedItemVersion
         │                                          ├─ Evidence
         │                                          └─ DocumentQualification (dormant)
         ├─ HypothesisEvaluation
         ├─ WeakSignal / TrendPoint / Insight
         ├─ Alert / Report
         └─ SourceRegistry (global) / ProjectSourceOverride / SourceRegistryHistory
```

### 4.1 Modèles clés et champs sensibles

| Modèle | Champs d'analyse | Remarques |
|---|---|---|
| `EnrichedItem` | `summary`, `entities Json`, `topics Json`, `sentiment`, `relevance_score`, `confidence_score`, `hypothesis_impact`, `raw_response`, `model_used`, `prompt_version`, `analysis_version` | **Pas de validation de schéma** sur la sortie LLM |
| `Evidence` | `claim`, `quote`, `quote_hash`, `polarity`, `weight`, `reliability`, `reliability_grade`, `relevance`, `verified`, `source_registry_id`, `registry_version`, `independence_key`, `analysis_version` | Photographie de la fiabilité |
| `HypothesisEvaluation` | `status`, `status_reason`, `weighted_score`, `verified_count`, `exploitable_count`, `excluded_count`, `independent_count`, `confidence`, `analysis_version` | `confidence` = audit seulement |
| `DocumentQualification` | `decision`, `geo_decision`, `reasons`, `config_hash`, `config_snapshot`, `supersedes_id` | Append-only, jamais écrit |
| `WeakSignal` | `entity_name`, `entity_type`, `score`, `metadata` | Remplacé à chaque détection |
| `TrendPoint` | `entity_name`, `date`, `frequency`, `variation_percent` | Upsert quotidien |
| `Insight` | `type`, `title`, `content`, `metadata`, `severity` | Types TREND/ANOMALY/WEAK_SIGNAL/HYPOTHESIS |
| `SourceRegistry` | `domain`, `reliability_grade`, `reliability_score`, `is_official`, `justification`, `version` | Versionné |

### 4.2 Enums structurants

- `MonitoringType` : 22 valeurs (aucune règle différenciée par type dans le code).
- `QualificationDecision` : `KEEP` / `REVIEW` / `EXCLUDE`.
- `GeoDecision` : `DIRECT` / `INDIRECT` / `OUT_OF_SCOPE` / `UNKNOWN`.
- `QcvStatus` : `OPEN` / `PARTIALLY_SUPPORTED` / `SUPPORTED` / `CONTRADICTED` / `NEEDS_MORE_RESEARCH`.
- `SourceType` : `RSS` / `WEB` / `API` / `DOCUMENT`.

---

## 5. Chaîne LLM

### 5.1 Fournisseurs et repli

**Fichier** : `backend/src/ai-enrichment/llm-provider.service.ts`.

```
1. Mistral  (si MISTRAL_API_KEY)   → modèle mistral-large-latest
2. Groq     (si GROQ_API_KEY)      → modèle llama-3.3-70b-versatile
3. Ollama   (local)                → OLLAMA_MODEL (défaut 'mistral')
```

- Repli **séquentiel** : si un fournisseur échoue, le suivant est tenté.
- Retries sur `429` et `5xx` (Mistral/Groq).
- Température **0.3**.
- Contenu transmis **tronqué à 3 000 caractères**.
- Traitement par **lots de 5**, séquentiel.

### 5.2 Prompts

| Prompt | Fichier | Format | Validation sortie |
|---|---|---|---|
| **Prompt 1 — extraction factuelle** (T-5.9) | `prompt-templates/factual-extraction.prompt.ts` (v3.0-factual) | JSON strict | ✅ `validateFactualExtractionOutput` (`two-stage-schema.ts`) |
| **Prompt 2 — analyse stratégique** (T-5.9) | `prompt-templates/strategic-analysis.prompt.ts` (v3.0-strategic) | JSON strict | ✅ `validateStrategicAnalysisOutput` (faits vérifiés uniquement) |
| Copilote (suggest/refine) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |
| Copilote (génération projet) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |
| Copilote (correction) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |

**Mistral et Groq exécutent les mêmes prompts** : le rôle est identique, seul le fournisseur
change (et donc la qualité/le coût/la latence). Il n'y a **pas de spécialisation** par tâche.

### 5.3 Garanties sur la sortie LLM

| Garantie | État |
|---|---|
| JSON parsable | ✅ (`JSON.parse` avec repli, erreur explicite si vide) |
| Champs attendus présents | ✅ (validateurs T-5.9, `EnrichmentValidationError` avec chemin) |
| Plages numériques valides | ✅ (`0..1` vérifié, aucune réparation silencieuse) |
| Citation exacte | ✅ (`quote-verification.ts`, partagé par les deux étages) |
| Faits transmis à l'étage 2 | ✅ uniquement ceux dont une citation est vérifiée |
| Identifiants du contexte | ✅ objectifs/axes/hypothèses/questions restreints au projet |
| Fidélité du `claim` à la citation | ⚠️ le `claim` reste le `statement` du fait, non recoupé mot pour mot |
| Polarité correcte | ⚠️ normalisée, non vérifiée sémantiquement |

> **Mise à jour 2026-12-10 (T-5.9, couverture finalisée)** : la chaîne
> d'enrichissement est désormais à deux étages — `ProjectContext` propre au projet →
> Prompt 1 (faits + citations) → validation → vérification backend des citations →
> Prompt 2 (analyse stratégique sur les seuls faits vérifiés) → validation →
> persistance. Le contexte est chargé en une requête imbriquée par job (aucun N+1)
> et `hypothesis_id` est résolu depuis le plan puis vérifié comme appartenant au
> projet. Un document dont aucune citation n'est vérifiée ne déclenche **aucun**
> appel à l'étage 2 : la sortie persistée est déterministe
> (`evidence_sufficient=false`, `relevance_score=0`, `confidence_score=null`), ce
> qui évite toute conclusion inventée. Couverture : 48 tests sur 5 suites,
> 186/186 backend.

---

## 6. Sécurité et isolation

### 6.1 Authentification

- JWT (access + refresh), `JwtAuthGuard` sur la majorité des controllers.
- Politique de mot de passe NIST/OWASP implémentée et testée (`auth.utils.ts`).

### 6.2 Isolation projet

- `OrgAccessService.assertProjectRead` / `assertProjectWrite` existe et est utilisé par
  plusieurs modules (collecte, plans, organisations).
- **Tous les controllers ne l'appellent pas** : certains endpoints sont protégés seulement
  par `JwtAuthGuard`, sans vérification d'appartenance au projet.

### 6.3 Secrets

- `.env` contient de vraies clés (Mistral, Groq, SMTP) — ne pas committer.
- Repli JWT `'SECRET_KEY_SUPER_FORTE'` : **corrigé depuis** (T-2.1, `auth/jwt-secret.ts`
  échoue au démarrage si `JWT_SECRET` est absent ; la chaîne ne subsiste que comme
  liste de secrets refusés + test). Ce paragraphe décrit l'état du 2026-12-05.

### 6.4 Validation d'entrée

- `ValidationPipe` global activé dans `main.ts`.
- Mais les DTO sont très légers (ex. `EnrichProjectDto` : un seul champ optionnel).
- La sortie LLM n'est **jamais** validée par un schéma.

---

## 7. Points d'entrée HTTP (vue synthétique)

| Domaine | Exemples de routes |
|---|---|
| Auth | `POST /auth/login`, `/auth/refresh`, `/auth/reset-password` |
| Projets | `GET/POST/PATCH /projects`, `/projects/:id/process`, `/projects/:id/enrich` |
| Collecte | `GET/POST /collection-plans`, `POST /collection-plans/:id/run` |
| Sources | `GET/POST /source-registry`, overrides projet |
| Preuves | `GET /projects/:id/evidence`, `/evidence/summary` |
| Insights | `POST /insight-engine/trends/detect/:id`, `/weak-signals`, `/anomalies`, `/generate/:id` |
| Analyse | `GET /analyse/projects/:id/dashboard`, `/stats`, `/results` |
| Rapports | `GET /reports/:projectId` (HTML) |
| Alertes | `GET /alertes`, `PATCH /alertes/:id/read` |
| Copilote | `POST /ai-copilot/suggest`, `/generate-project`, `/chat` |
| Upload / stockage | `POST /uploads/pdf` (`document`), `GET /uploads/plan/:planId`, `GET /uploads/raw-item/:id/file|url`, `DELETE /uploads/raw-item/:id`, `GET /uploads/projects/:projectId/storage-audit` |

---

## 8. Architecture cible vs architecture réelle

| Capacité cible (docs) | Réel |
|---|---|
| Orchestrateur de pipeline | ❌ étages manuels |
| Qualification branchée à la collecte | ✅ branchée (T-5.11, trigger `COLLECTION` après `ProcessedItem`) |
| Matrice de criticité 5×5 | ❌ |
| CRAAP de contenu / Admiralty | ❌ |
| Extraction par paragraphe / offsets | ✅ (T-5.10) : paragraphes + offsets + citation → paragraphe + étiquetage multi-dimensions (`InformationTag`, `ProjectTagDefinition`, offsets `Evidence`) |
| RAG / contexte externe | ❌ |
| Validation de schéma de la sortie LLM | ✅ deux étages validés (T-5.9) |
| Métriques bruit / précision / rappel | ❌ |
| Annotation humaine / corpus doré | ❌ |
| QCV pondéré + indépendance | ✅ |
| Registre de fiabilité versionné | ✅ |
| Signaux / tendances / anomalies | ✅ (heuristiques) |

### 8.1 Extraction par paragraphe et traçabilité (T-5.10)

Le pipeline conserve désormais les frontières de blocs du HTML (`<p>`, `<br>`,
titres, listes) : `content_clean` n'est plus aplati en une seule ligne. Chaque
`ProcessedItem` `DONE` reçoit un index sérialisé dans `metadata.paragraphs` :

```json
{
  "version": 1,
  "sourceCharCount": 1234,
  "sourceHash": "sha256…",
  "paragraphs": [
    { "index": 0, "charStart": 0, "charEnd": 87, "pageNumber": null }
  ]
}
```

- **Offsets absolus** : `content_clean.slice(charStart, charEnd)` restitue le
  paragraphe ; aucun texte dupliqué, aucune position approximée.
- **Source de vérité** : le contenu stocké (`content_clean`) ; si l'index manque
  ou ne correspond plus (longueur + hash), il est **recalculé à la volée**. Les
  documents déjà traités restent donc lisibles et interrogeables, sans backfill.
- **Anti-hallucination** : une citation n'est rattachée à un paragraphe qu'après
  vérification mot pour mot (`findQuoteRange`, même règle que `findExactQuote`).
  Une citation inventée/reformulée renvoie `verified=false` et aucun offset.
- **Traçabilité** : la localisation (`paragraphIndex`, `charStart`, `charEnd`,
  `pageNumber`) accompagne les citations vérifiées dans
  `EnrichedItem.raw_response.factual.citations[].paragraph`.
- **API** : `GET /processed-items/:id/paragraphs` (index + texte),
  `GET /processed-items/:id/paragraphs/locate?quote=…` (citation → paragraphe),
  toutes deux soumises à `OrgAccessService` (lecture du projet).
- **Limite assumée** : `pageNumber` vaut `null` — le texte extrait des PDF
  (`pdf-parse`) ne conserve pas la pagination.

### 8.2 Stockage et extraction documentaire (Lot 2)

> **Lot 2 (2026-12-15) — stockage et extraction documentaire** : voir aussi
> `docs/AUDIT_STOCKAGE_EXTRACTION_LOT2.md` et
> `docs/VALIDATION_LOT2_STOCKAGE_EXTRACTION.md`.
>
> - **Suppression** : un `RawItem` `UPLOAD` lié à une `DocumentQualification`
>   est refusé (`409`) avant toute écriture ; `ProcessedItem`, qualification,
>   historique et fichier restent intacts (FK `onDelete: Restrict`).
> - **Stockage** : `StorageService` local/MinIO ; références `minio://bucket/clé`
>   ou chemins locaux historiques ; bucket privé ; URL présignées MinIO bornées.
> - **Extraction** : un seul `DocumentExtractorService` pour l'upload manuel et
>   la collecte (`PdfExtractorService` en processus fils pour PDF, `ooxml-text`
>   pour DOCX, lecture UTF-8 pour TXT). Conservations : original, SHA-256, texte,
>   pages/offsets, source/URL. PDF scanné : `SKIPPED/no_text_layer` +
>   `ocrRequired` (pas d'OCR). Panne de stockage : `storage_unavailable`.
> - **API** : les réponses n'exposent ni `file_path`, ni clé/bucket, ni
>   `metadata.pdf.filePath` ; `file_name` est fourni pour l'affichage ; l'URL
>   locale pointe vers la route authentifiée dédiée.
> - **Audit** : `StorageReferenceAuditService` + `GET
>   /uploads/projects/:projectId/storage-audit` + script
>   `backend/scripts/audit-storage-references.ts` ; rapport `read_only` sans
>   chemins/secrets ; aucune suppression automatique.

### 8.3 Modèle d'étiquetage (T-5.10, migration appliquée en local)

Le schéma Prisma implémente la cible de la convention §3.4 ; la **migration a
été appliquée à la base locale/dev le 2026-12-11** après sauvegarde
restaurée-vérifiée, et le code métier écrit désormais ces tables.

| Élément | Rôle |
|---|---|
| `TagDimension` | 8 dimensions : `NATURE`, `SIGNAL_STRENGTH`, `ORIENTATION`, `EFFECT_TYPE`, `THEME`, `ATTACHMENT`, `TEMPORALITY`, `REVIEW_STATUS` |
| `TagSource` | `LLM`, `ANALYST`, `RULE` |
| `TagTargetType` | `OBJECTIF`, `AXE`, `HYPOTHESE`, `QUESTION` (dimension `ATTACHMENT`) |
| `ProjectTagDefinition` | valeurs autorisées **par projet**, alias, description, catégorie, ordre, actif/système |
| `InformationTag` | étiquette d'une `Evidence` : dimension, valeur, cible, confiance, origine, justification, validation, définition |
| `Evidence` | offsets nullables `paragraph_index`, `char_start`, `char_end`, `page_number` |

**Isolation multi-projets en base** (pas seulement applicative) :

- `InformationTag(project_id, evidence_id) → Evidence(project_id, id)` : une
  étiquette ne peut référencer une preuve d'un autre projet ;
- `InformationTag(project_id, definition_id, dimension) →
  ProjectTagDefinition(project_id, id, dimension)` : la définition doit être du
  même projet **et** de la même dimension ;
- `Evidence` reçoit `@@unique([project_id, id])` pour servir de cible composite.

**Contraintes et index** :

- unicité `(evidence_id, dimension, tag_value, target_id)` — `target_id` est une
  chaîne vide hors `ATTACHMENT` afin que PostgreSQL applique réellement
  l'unicité (plusieurs `NULL` y sont distincts) ;
- unicité `(project_id, dimension, normalized_value)` des définitions ;
- index `(project_id, dimension)`, `(project_id, tag_value)`,
  `(project_id, dimension, is_active)`, `(enriched_item_id, paragraph_index)` ;
- CHECK : confiance `[0,1]`, `ATTACHMENT` avec cible obligatoire et sans cible
  ailleurs, LLM interdit de produire `VALIDE` ou de valider, offsets tous
  présents ou tous absents avec `char_end > char_start`, `page_number >= 1`.

**Validation applicative** : `qualification/tagging/tag-rules.ts` résout une
valeur ou un alias dans les définitions **du seul projet** et de la seule
dimension, applique les règles de revue, et valide les offsets. Il est pur (sans
base) et couvert par 47 tests (`tag-rules`, `tag-schema`).

**Câblage métier** : `qualification/tagging/tagging.service.ts` est le seul
composant qui écrit `ProjectTagDefinition` et `InformationTag`. Il amorce
idempotemment les valeurs de base de la convention (`tag-defaults.ts`), résout
les alias vers la valeur canonique, refuse une valeur hors définitions quand
`requireDefinition` est vrai, protège une étiquette déjà validée contre un
nouveau passage du LLM, et convertit une validation analyste `LLM → ANALYST`
pour satisfaire le CHECK. `TaggingController` expose les routes scopées projet
(`tag-definitions`, `evidences/:id/tags`, validation, `location`) derrière
`JwtAuthGuard` + `OrgAccessService`. `ai-enrichment.service.ts` persiste aussi
les offsets `paragraph_index`/`char_start`/`char_end`/`page_number` de chaque
citation vérifiée.

**État** : migration appliquée **uniquement en local** (`prisma migrate deploy`,
jamais `dev/reset`), vérifiée (2 tables, 3 enums, 4 colonnes, 12 index, 4 FK,
8 CHECK, données existantes intactes). **12 tests d'intégration DB** couvrent
isolation, FK composites, unicité, CHECK et offsets ; total backend
**37 suites / 276 tests PASS**. Aucune production touchée.

---

## 9. Dette technique et risques structurels

1. **Double pipeline** : `EtlService` + modèles `RawData`/`WatchResult` (legacy) coexistent
   avec le pipeline `RawItem/ProcessedItem/EnrichedItem` ; cron legacy commenté.
2. **Stub** : `AnalyseService.analyseProject` renvoie `analysed: 0`.
3. **Méthodes mortes** : `detectSentiment`, `detectTrend`, `extractKeywords` dans `analyse.service.ts`.
4. **Duplication de constantes** : `GRADE_SCORES`, défauts QCV, normaliseurs de texte.
5. **Hardcode géographique** — **corrigé depuis** (T-5.12 : référentiel par
   projet via `geo_reference_terms`, défaut générique dans `geo-reference.ts`) ;
   constat conservé comme historique de l'audit du 2026-12-05.
6. **Secret JWT de repli** — **corrigé depuis** (T-2.1 : `auth/jwt-secret.ts`) ; constat
   conservé comme historique de l'audit du 2026-12-05.
7. **Tests fragiles** : `scheduler.service.spec.ts` échouait (DI manquante) — **corrigé**
   (T-0.7, 21 suites / 100 tests verts le 2026-12-07) ; la suite d'intégration
   `08` reste silencieusement ignorée sans base locale.
8. **Historique détruit** : `weak-signal.service.ts` fait `deleteMany` + `createMany`.

---

## 10. Renvois

- Fonctionnel : `FONCTIONNEL_VEILLEAI.md`
- Méthodologie : `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- Formules : `FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- Audit et matrice : `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`
- Roadmap : `ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
