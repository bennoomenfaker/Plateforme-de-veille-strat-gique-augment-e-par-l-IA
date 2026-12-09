# Architecture technique de l'analyse d'information — VeilleAI

> **Date** : 2026-12-05
> **Objet** : décrire l'architecture **réellement déployée** de VeilleAI (composants, flux,
> modèles de données, chaîne LLM, points d'entrée), et signaler les écarts avec
> l'architecture cible.
> **Statut** : lecture seule, aucun développement.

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
- **Stockage fichiers** : répertoire `uploads/` servi statiquement sur `/uploads/`.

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
| `upload` | `src/upload` | Upload PDF + extraction texte | ✅ |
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
| Traitement | `POST /projects/:id/process`, `POST /collection-plans/:id/process` | `processing.service.ts` |
| Qualification | **aucun** | — |
| Enrichissement | `POST /projects/:id/enrich`, `POST /collection-plans/:id/enrich` | `ai-enrichment.service.ts` |
| Preuves / QCV | pendant l'enrichissement | `saveEvidence`, `updateHypothesisEvaluation` |
| Insights | `POST /insight-engine/*/detect/:projectId`, `POST /insight-engine/generate/:projectId` | `insight-*` services |
| Alertes | `@Cron(EVERY_HOUR)` | `alertes.service.ts` |
| Rapports | `GET /reports/:projectId` | `reports.service.ts` |

**Aucun orchestrateur** ne chaîne les étages. La collecte n'appelle ni le traitement ni
l'enrichissement. C'est une architecture **en étages indépendants**, pilotée manuellement
(hors crons).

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
| Enrichissement | `prompt-templates/enrichment.prompt.ts` (v2.0) | JSON strict | ❌ aucune (parse + défauts) |
| Copilote (suggest/refine) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |
| Copilote (génération projet) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |
| Copilote (correction) | `ai-copilot.controller.ts` (inline) | JSON | ❌ aucune |

**Mistral et Groq exécutent les mêmes prompts** : le rôle est identique, seul le fournisseur
change (et donc la qualité/le coût/la latence). Il n'y a **pas de spécialisation** par tâche.

### 5.3 Garanties sur la sortie LLM

| Garantie | État |
|---|---|
| JSON parsable | ✅ (`JSON.parse` avec repli) |
| Champs attendus présents | ⚠️ défauts silencieux (`?? 0`, `?? null`) |
| Plages numériques valides | ❌ (pas de clamp à l'écriture, sauf usage ponctuel) |
| Citation exacte | ✅ (`findExactQuote`) |
| Fidélité du `claim` à la citation | ❌ |
| Polarité correcte | ❌ (non vérifiée) |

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

---

## 8. Architecture cible vs architecture réelle

| Capacité cible (docs) | Réel |
|---|---|
| Orchestrateur de pipeline | ❌ étages manuels |
| Qualification branchée à la collecte | 🟡 moteur prêt, non branché |
| Matrice de criticité 5×5 | ❌ |
| CRAAP de contenu / Admiralty | ❌ |
| Extraction par paragraphe / offsets | ❌ (unité = article) |
| RAG / contexte externe | ❌ |
| Validation de schéma de la sortie LLM | ❌ |
| Métriques bruit / précision / rappel | ❌ |
| Annotation humaine / corpus doré | ❌ |
| QCV pondéré + indépendance | ✅ |
| Registre de fiabilité versionné | ✅ |
| Signaux / tendances / anomalies | ✅ (heuristiques) |

---

## 9. Dette technique et risques structurels

1. **Double pipeline** : `EtlService` + modèles `RawData`/`WatchResult` (legacy) coexistent
   avec le pipeline `RawItem/ProcessedItem/EnrichedItem` ; cron legacy commenté.
2. **Stub** : `AnalyseService.analyseProject` renvoie `analysed: 0`.
3. **Méthodes mortes** : `detectSentiment`, `detectTrend`, `extractKeywords` dans `analyse.service.ts`.
4. **Duplication de constantes** : `GRADE_SCORES`, défauts QCV, normaliseurs de texte.
5. **Hardcode géographique** : liste de 24 pays dans `geo-matcher.ts`.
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
