# État d'avancement — VeilleAI

> **Date de cette mise à jour** : 2026-12-08 (audit initial : 2026-12-06)
> **Portée** : état réel constaté par audit du code, du schéma, des migrations, des
> tests et de la base de production (lecture seule).
> **Règle** : ce tableau est la **seule source de vérité** sur les statuts.
> `ROADMAP_GLOBALE_VEILLEAI.md` décrit le plan ; ce document décrit où on en est.
> **Mise à jour obligatoire** : avant/pendant/après chaque mission (voir §7 de la roadmap).
>
> **Dernier changement (2026-12-08)** : **`T-0.10` `DONE`** — **décision humaine :
> scénario A validé sous conditions** (les 5 migrations en une fenêtre contrôlée).
> ADR-011 est **`ACCEPTÉE`** ; l'**exécution reste `NO-GO`** jusqu'aux prérequis
> (sauvegarde restaurable, image alignée, fenêtre, répétition à blanc).
> **`T-0.6` `PARTIAL`** — **chaîne de sauvegarde/restauration prouvée en local**
> le 2026-12-08 : dump `-Fc` chiffré GPG AES-256, SHA-256, déchiffrement
> identique, restauration en base jetable validée (459 lignes, 0 écart), base
> supprimée après contrôle, test négatif (base conservée sur échec). Rapport :
> `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`. Restent le **dump
> de production** et la **copie hors machine** (autorisations requises).
> Rappel : `T-0.7`/`T-0.7d` `DONE` (`6f23315` + `28acd21`, CI verte), journal
> `JOURNAL_T0_7_CHECKPOINT_GIT_2026-12-07.md`, synthèse
> `RAPPORT_CHECKPOINT_T0_7_C1_C8_2026-12-07.md`.

---

## 0. Légende

| Statut | Signification |
|---|---|
| ✅ `DONE` | Critère d'acceptation vérifié, preuve disponible |
| 🟡 `PARTIAL` | Une partie fonctionne, le reste manque ou n'est pas prouvé |
| 🔵 `IN PROGRESS` | Travail commencé, non terminé |
| ⬜ `TODO` | Prévu, non commencé |
| ⛔ `BLOCKED` | Attend une autorisation, une ressource ou une décision humaine |

**Règles** : un code qui existe n'est pas `DONE`. Un test local vert ne vaut pas
validation production. Une fonctionnalité décrite dans un document n'est `DONE` que
si le code et la preuve concordent.

---

## 1. Preuves transverses

| Contrôle | Commande | Résultat (2026-12-07) |
|---|---|---|
| Compilation TypeScript | `npx tsc --noEmit` | **0 erreur** (backend + frontend, rejoué le 2026-12-07) |
| Build backend | `npm run build` | **OK** (rejoué le 2026-12-07) |
| Tests backend | `npx jest --runInBand` | **21 suites / 100 tests — 100 %** (rejoué le 2026-12-07) |
| CI GitHub (code) | run `47828869447` | ✅ **succès** — Backend 1 m 38 s, Frontend 1 m 14 s |
| CI GitHub (docs) | run `47831012449` | ✅ **succès** — Backend 35 s, Frontend 23 s |
| Worktree | `git status --porcelain -uall` | **5 docs suivis modifiés + 14 chemins non suivis** (10 docs de travail + 4 scripts `scripts/backup/`), **aucune modification de code** (comptage à la date de rédaction, 2026-12-08 ; l'ancienne mention « 3 docs + 1 » était périmée) |
| Documentation | `git ls-files docs` | **35 fichiers suivis** + **9 docs non suivis** (`ANALYSE_T0_10…`, `AUDIT_PERIMETRES_DYNAMIQUES…`, `CLOTURE_SECURITE_LOCALE…`, `FICHE_DEMARRAGE_T5_7…`, `PASSATION_AGENT_IA…`, `PLAN_SAUVEGARDE_RESTAURATION_T0_6…`, `PROMPT_REPRISE_KILO_CODE_FREEBUFF…`, `PROPOSITION_PERIMETRES_ACTEUR_MARCHE…`, `RAPPORT_TEST_T0_6…`) |
| Clôture sécurité locale | preuves T-0.6 + `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` | **`DONE_LOCAL`** : chaîne dump → chiffrement → vérification → restauration prouvée ; **opérations de production toujours ouvertes** (dump prod, restauration de ce dump, copie hors site, passphrase séparée) |
| `HEAD` local | `git log -1` | **`75d13ce`** — commit documentaire **local non poussé** ; `origin/main` = `28acd21` (divergence 0 / 1) |
| Sauvegarde du code | archives chiffrées hors dépôt | v1 `c34fcce9…` · v2 `34d27093…` · **v3 `c22ae442…`** |
| Code déployé en production | `/srv/veille` | `408b6dc` — **antérieur** au HEAD local |
| Schéma | `backend/prisma/schema.prisma` | 1 013 lignes, `RawItem @@unique([project_id, hash])` |
| Migrations locales | `backend/prisma/migrations` | **16** dossiers |
| Migrations production | `_prisma_migrations` | **11** appliquées, **5** en attente |

---

## 2. Tableau de suivi

### CH-0 — Stabilisation, isolation multi-tenant, sauvegardes

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-0.1 | Déduplication `RawItem` par projet (code + schéma + migration locale) | ✅ `DONE` (local) | `schema.prisma` (`@@unique([project_id, hash])`) ; `migration 20261206150000…` ; `collection.manager.ts`, `upload.service.ts`, `etl.service.ts` ; 24 tests dédup | — | Inclure dans la fenêtre prod (T-0.3) |
| T-0.2 | Précontrôles production (lecture seule) | ✅ `DONE` | `PRECONTROLES_PRODUCTION_DEDUP.md` ; 0 doublon, 0 hash invalide, 0 incohérence, checksums 11/11 | — | — |
| T-0.3 | Fenêtre de maintenance production | ⛔ `BLOCKED` | Verdict NO-GO dans `PRECONTROLES_PRODUCTION_DEDUP.md` §11–12 | T-0.6, T-0.10, autorisation | Attendre décision humaine |
| T-0.4 | Recollecte des ≈ 6 463 documents perdus | ⬜ `TODO` | Estimation §8 du rapport de précontrôles ; 24 sources partagées, 10 projets | T-0.3 | Planifier après migration |
| T-0.5 | Tests HTTP adversariaux multi-tenant (JWT/guards/IDOR) | ⬜ `TODO` | `AUDIT_GENERICITE…` §10.2 ; contrôle de service présent, pas de preuve HTTP | T-0.1 | Écrire une suite e2e |
| T-0.6 | Sauvegardes automatiques + restauration testée | 🟡 `PARTIAL` — chaîne **prouvée en local** le 2026-12-08 | `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md` ; dump chiffré **192 148 → 104 891 octets**, SHA-256 OK, déchiffrement identique ; restauration jetable **459 lignes / 61 lignes de rapport identiques**, doublons 0, base supprimée après validation ; test négatif : base conservée sur échec ; `veille_db` inchangée | Autorisation (dump prod + copie hors machine) | Dump prod + restauration de ce dump + copie offsite |
| T-0.7 | Checkpoint git : code commité et poussé | ✅ `DONE` | 8 commits C1–C8 sur `origin/main` → `6f23315` (124 fichiers, 0 doublon) ; `tsc` 0, Jest 21/100, build OK ; CI `47828869447` verte ; archives v1/v2/v3 ; IP prod masquée ; documentation publiée en `28acd21` (CI `47831012449`) | — | — |
| T-0.8 | Dettes de sécurité résiduelles | ⬜ `TODO` | Voir §2.1 | — | Traiter par lots (voir §2.1) |
| T-0.9 | Persistance des uploads en production | ⛔ `BLOCKED` | `veille-api-1` sans volume ; 2 `file_path` déjà absents | Autorisation | Monter un volume + sauvegarder |
| T-0.10 | Arbitrage des 5 migrations en attente | ✅ `DONE` (local, doc) | **Décision humaine du 2026-12-08 : scénario A validé sous conditions** ; analyse `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` ; atomicité **par fichier** vérifiée (Prisma 6.19.3 / PG 15.18) ; matrice de reprise M1→M5 ; ADR-011 `ACCEPTÉE` | — | Exécution = **NO-GO** jusqu'aux prérequis P1–P9 ; suite : T-0.6 |

#### 2.1 Détail T-0.8 — dettes de sécurité constatées

| Réf. | Dette | Fichier / preuve | Gravité |
|---|---|---|---|
| P2-1 | `createProject` rattache à la 1ʳᵉ organisation trouvée | `projects.service.ts:57` | P2 |
| P2-2 | Projets archivés listés owner-only | `projects.service.ts:358` | P2 |
| P2-5 | `UserActivityLog` non tenant-scopé | `schema.prisma` (`UserActivityLog`) | P2 |
| P2-6 | `CollectionPlan*` sans `project_id` | `schema.prisma` | P2 |
| P2-7 | `SourceRegistry` global modifiable | `source-registry.controller.ts` (`PUT /`) | P1 |
| P3-1 | Pas d'unicité `MembreOrganisation(organisation_id, user_id)` | `schema.prisma` | P3 |
| P3-2 | `organisation_id` non indexé partout | `schema.prisma` | P3 |
| P3-3 | Legacy camelCase `Source`/`RawData`/`WatchResult` | `schema.prisma` | P3 |
| P3-4 | Pas de RLS PostgreSQL | — | P3 |
| **NEW-1** | `/uploads/*` servi **sans authentification** | `main.ts` (`useStaticAssets`) | **P1** |
| **NEW-2** | Refresh tokens stockés **en clair** | `auth.service.ts:606-612` | **P1** |
| **NEW-3** | Upload PDF sans limite de taille ni filtre MIME | `upload.controller.ts:22` | **P1** |

---

### CH-1 — Collecte intelligente

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-1.1 | RSS | ✅ `DONE` | `connectors/rss.service.ts` ; `collection.manager.ts:180` | — | — |
| T-1.2 | WEB statique | ✅ `DONE` | `connectors/web.service.ts` ; `cheerio` | — | — |
| T-1.3 | PDF par URL | ✅ `DONE` | `connectors/pdf-scraper.service.ts` ; branche `PDF` | — | — |
| T-1.4 | API JSON | 🟡 `PARTIAL` | branche `API` générique dans `collection.manager.ts:194` | — | Définir un contrat par source |
| T-1.5 | Playwright / SPA | ⬜ `TODO` | Absent de `backend/package.json` | T-1.1–1.4 | Prototype comparatif |
| T-1.6 | Pagination / lazy load / scroll | ⬜ `TODO` | — | T-1.5 | Inclure dans le prototype |
| T-1.7 | Détection de changement de structure | ⬜ `TODO` | — | T-1.5 | — |
| T-1.8 | Rate limiting / backoff / reprise | 🟡 `PARTIAL` | `CollectionJob` + statuts ; pas de backoff | — | Politique de reprise |
| T-1.9 | Filtrage mots-clés par projet | 🟡 `PARTIAL` | `keyword.filter.ts` (OR pur) ; `ProjectKeyword` non utilisé en collecte | T-5.5 | Basculer sur les groupes REQUIRED/CONTEXT |
| T-1.10 | Registre de sources dans la collecte | 🟡 `PARTIAL` | `SourceRegistry` existe, utilisé surtout en analyse | T-5.2 | Brancher le grade dans la collecte |
| T-1.11 | Sessions/cookies de sites | ⬜ `TODO` | — | T-1.5 | Étude de légalité |

---

### CH-2 — Authentification et sessions

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-2.1 | Secret JWT sans repli | ✅ `DONE` | `auth/jwt-secret.ts`, `jwt-secret.spec.ts` ; 21 modules | — | — |
| T-2.2 | Jetons hors `localStorage` | ⬜ `TODO` | `frontend/src/services/api.ts:29,43-51` | T-2.3 | Décider (ADR-008) |
| T-2.3 | Cookies `HttpOnly`/`Secure`/`SameSite` | ⬜ `TODO` | Auth par `Bearer` uniquement | T-2.2 | Concevoir puis tester |
| T-2.4 | Rotation / révocation / hash des refresh tokens | 🟡 `PARTIAL` | rotation OK (`auth.service.ts:517-537`) ; stockage **en clair** | — | Hasher le jeton en base |
| T-2.5 | CSRF / Origin / Referer | ⬜ `TODO` | Sans objet tant que `Bearer` ; requis avec cookies | T-2.3 | Inclure dans la conception |
| T-2.6 | Tests HTTP de sessions | ⬜ `TODO` | — | T-2.3 | e2e auth |
| T-2.7 | Multi-appareils | 🟡 `PARTIAL` | plusieurs `RefreshToken` par utilisateur | — | UI de révocation |

**Constat** : `localStorage` est vulnérable à toute XSS ; le déploiement actuel est
same-origin via nginx (`/api` → `api:3000`), donc pas de CORS ouvert constaté.

---

### CH-3 — Gestion documentaire et stockage

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-3.1 | Upload PDF + extraction + dédup projet | ✅ `DONE` | `upload.service.ts` ; `pdf-parse` ; `P2002` typé ; 404 inter-tenant | T-0.1 | — |
| T-3.2 | Persistance (volume/objet) | 🟡 `PARTIAL` | local : `./uploads/pdfs` ; prod : **aucun volume** | T-0.9 | Stratégie (ADR-009) |
| T-3.3 | Validation MIME / taille / malware | ⬜ `TODO` | `FileInterceptor('file')` sans `limits` ni `fileFilter` | — | Ajouter 10 Mo + `application/pdf` |
| T-3.4 | Étude disque vs MinIO vs S3 | ⬜ `TODO` | — | T-3.2 | Matrice de décision (archi cible §6) |
| T-3.5 | Accès fichiers authentifié | ⬜ `TODO` | `main.ts` sert `/uploads` en statique public | — | Route protégée + suppression du statique |
| T-3.6 | Rétention / suppression / orphelins | 🟡 `PARTIAL` | `deleteUpload` supprime le fichier ; pas de purge | — | Politique de rétention |
| T-3.7 | OCR / bureautique | ⬜ `TODO` | Aucune dépendance OCR (`tesseract`) | T-3.1 | Étude |
| T-3.8 | Cycle documentaire complet | 🟡 `PARTIAL` | upload → extraction → `ProcessedItem` → enrichissement | T-3.2 | Unifier avec la collecte |

**Preuve production** : 2 `RawItem` `UPLOAD`, 2 `file_path` en base, **0 fichier**
sur disque dans le conteneur.

---

### CH-4 — Prétraitement et qualité

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-4.1 | Nettoyage HTML | ✅ `DONE` | `processing.service.ts` (`cheerio`) | — | — |
| T-4.2 | Détection de langue | 🟡 `PARTIAL` | `detectLanguage` heuristique ; `language = 'und'` par défaut | — | Étude `franc`/`cld` |
| T-4.3 | Normalisation dates/métadonnées | 🟡 `PARTIAL` | champs stockés, pas de normalisation systématique | — | Règles par source |
| T-4.4 | Documents vides/incomplets | ⬜ `TODO` | — | T-4.1 | Seuils + statut `SKIPPED` |
| T-4.5 | Quasi-doublons | ⬜ `TODO` | Aucun `jaccard`/`levenshtein`/`fuzzy` | T-0.1 | Similarité sur titre + empreinte |
| T-4.6 | Traçabilité des transformations | 🟡 `PARTIAL` | `metadata`, `processing_status`, `error_message` | — | Journal de transformations |
| T-4.7 | Conservation de l'original | 🟡 `PARTIAL` | `content_raw` conservé ; fichier non garanti | T-3.2 | Stockage objet |

---

### CH-5 — Qualification et analyse de l'information

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-5.1 | `Evidence` + QCV + versions | P1 | ✅ `DONE` | `evidence/`, `EnrichedItemVersion`, 4 preuves réelles (local) | — | — |
| T-5.2 | `SourceRegistry` A–E + overrides | P2 | ✅ `DONE` | `source-registry/`, `SourceRegistryHistory`, `ProjectSourceOverride` | T-5.1 | — |
| T-5.3 | Cohérence QCV (E1/E2/E6) | P2b | ✅ `DONE` | onglet Preuves, `GET /projects/:id/evidence` + `/summary`, tests `qcv-status` | T-5.1, T-5.2 | — |
| T-5.4 | Schéma de qualification | P3.1 | ✅ `DONE` (local) | migration `20261204170000_p3_qualification_schema` ; `P3_1_AUDIT_POST_MIGRATION…` | — | Inclure dans T-0.3 |
| T-5.5 | Backfill `ProjectKeyword` | P3.2 | ✅ `DONE` (local) | `P3_2_BACKFILL…` : 6 créés, idempotent | T-5.4 | — |
| T-5.6 | Moteur de qualification | P3.3 | ✅ `DONE` (local) | `qualification/`, 9 suites / 28 tests | T-5.4 | — |
| T-5.7 | API + UI de qualification | P3.4 | ⬜ `TODO` | Aucun controller `qualification` ; aucun écran | T-5.6 | **Prochaine grande tâche** — fiche : `FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md` |
| T-5.8 | CRAAP | P8 | ⬜ `TODO` | Aucun modèle `CraapEvaluation` | T-5.2 | Concevoir après T-6.2 |
| T-5.9 | Deux prompts + `ProjectContext` | P4 | ⬜ `TODO` | `enrichment.prompt.ts` unique, centré hypothèse | T-5.7 | — |
| T-5.10 | Extraction par paragraphe + étiquetage | P9 | ⬜ `TODO` | — | T-5.9 | — |
| T-5.11 | Branchement réel dans le pipeline | P1-4 | ⬜ `TODO` | `QualificationService` **jamais injecté** hors module | T-5.7 | Injecter après `ProcessedItem` |
| T-5.12 | Pays configurables | P1-5 | ⬜ `TODO` | 24 pays dans `geo-matcher.ts` | T-5.4 | Lire `ProjectPerimeter` |

**Preuve du non-branchement** : `grep -rn "QualificationService" backend/src` ne
retourne que le module et les tests. `DocumentQualification` n'est écrit que par
`qualification.service.ts`, lui-même jamais appelé par le pipeline.

---

### CH-6 — Scoring, bruit, criticité

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-6.1 | Audit des scores existants | — | 🟡 `PARTIAL` | `enrichment-schema.ts` (relevance/confidence/sentiment) ; docs formules | — | Formaliser les seuils |
| T-6.2 | Taux de bruit | P7 | ⬜ `TODO` | Aucun modèle/indicateur de bruit | T-5.7 | Concevoir statuts + raisons |
| T-6.3 | Importance / nouveauté / urgence | — | ⬜ `TODO` | — | T-6.2 | — |
| T-6.4 | Criticité `P × I` (5×5) | — | ⬜ `TODO` | — | T-6.3 | — |
| T-6.5 | Opportunité / menace / signaux | — | 🟡 `PARTIAL` | `weak-signal.service.ts`, `trend-detection.service.ts` | — | Sourcer les signaux |
| T-6.6 | Risques + recommandations + alertes expliquées | P12 | ⬜ `TODO` | — | T-6.4, T-8.5 | — |
| T-6.7 | Formules/seuils documentés | — | 🟡 `PARTIAL` | `FORMULAIRES_SCIENTIFIQUES…`, `ARCHITECTURE_FONCTIONNELLE…` | — | Aligner avec l'implémenté |

---

### CH-7 — Orchestration et intelligence augmentée

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-7.1 | Orchestrateur de pipeline | ⬜ `TODO` | Scheduler = collecte seule ; étapes manuelles via endpoints | T-5.11 | Concevoir `PipelineRun` |
| T-7.2 | Journal + reprise par étape | ⬜ `TODO` | `CollectionJob`/`ProcessingJob`/`AiEnrichmentJob` séparés | T-7.1 | — |
| T-7.3 | Files asynchrones | ⬜ `TODO` | Aucun `redis`/`bull`/`bullmq` | T-7.1 | Décision ADR-010 |
| T-7.4 | RAG / recherche documentaire | ⬜ `TODO` | — | T-5.10 | — |
| T-7.5 | Croisement/syndication/`StrategicSignal` | ⬜ `TODO` | — | T-5.10 | — |
| T-7.6 | Tendances / anomalies | 🟡 `PARTIAL` | `trend-detection.service.ts`, `anomaly-detection.service.ts` | — | Tester la qualité |
| T-7.7 | Coûts LLM / quotas / traçabilité | 🟡 `PARTIAL` | `EnrichmentAttempt`, `llm-provider.service.ts` ; pas de budget | — | Compteurs par projet |

---

### CH-8 — Diffusion et aide à la décision

| ID | Tâche | Alias | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|---|
| T-8.1 | Insights (moteurs existants) | — | 🟡 `PARTIAL` | `insight-engine/`, `ProjectInsightDashboardPage.tsx` | — | — |
| T-8.2 | Refonte insights sourcés | P6 | ⬜ `TODO` | — | T-7.5 | — |
| T-8.3 | Alertes | — | 🟡 `PARTIAL` | `alertes.service.ts` (seuils fixes, `contains`), email critique | T-6.2 | Seuils par projet |
| T-8.4 | Rapports | — | 🟡 `PARTIAL` | `reports.service.ts` HTML ; `GET /reports/project/:id/html` et `/download` | — | PDF + planification |
| T-8.5 | Questions de veille sourcées | P11 | ⬜ `TODO` | — | T-7.5 | — |
| T-8.6 | Citations / preuves UI | P2b | ✅ `DONE` | onglet Preuves, `ProjectDetailPage.tsx` | — | — |
| T-8.7 | Évaluation méthodologique | P13 | ⬜ `TODO` | — | T-5.7 | — |
| T-8.8 | Tableau de bord stratégique | — | 🟡 `PARTIAL` | `DashboardPage.tsx`, `analyse`, `graph` (reactflow) | — | — |

---

### CH-9 — Architecture et industrialisation

| ID | Tâche | Statut | Preuve | Dépendance | Prochaine action |
|---|---|---|---|---|---|
| T-9.1 | RLS PostgreSQL | ⬜ `TODO` | — | T-0.5 | Étude après tests HTTP |
| T-9.2 | CI/CD | 🟡 `PARTIAL` | `.github/workflows/ci.yml` : backend (build/tests/prisma) + frontend (typecheck/build) ; **run `47828869447` vert** ; pas de CD/déploiement | T-0.7 | Ajouter lint + déploiement contrôlé |
| T-9.3 | Observabilité | 🟡 `PARTIAL` | logs Nest ; pas de métriques/traces | — | Logs structurés |
| T-9.4 | Sauvegarde / reprise | ⬜ `TODO` | Voir T-0.6 | — | — |
| T-9.5 | Performance / coûts | ⬜ `TODO` | 99 MB, 88 MB de texte ; pas de mesure LLM | — | Instrumenter |
| T-9.6 | Suppression du legacy | ⬜ `TODO` | `Source`, `RawData`, `WatchResult`, `etl/` coexistent | T-4.7 | Plan de migration |
| T-9.7 | Décision Redis/BullMQ | ⬜ `TODO` | — | T-7.1 | ADR-010 |

---

## 3. Réalité production vs local (au 2026-12-06)

| Élément | Local (worktree) | Production |
|---|---|---|
| Code dédup | présent, testé | **absent** (image `408b6dc`, ancien `catch`) |
| Migration dédup | appliquée en local | **non appliquée** |
| Migrations P3 (4) | appliquées en local | **non appliquées** |
| Index `RawItem_hash_key` | supprimé | **présent** |
| Index composite | présent | **absent** |
| `DocumentQualification` | 0 ligne (moteur non branché) | table absente |
| Uploads | fonctionnels en local | **2 fichiers perdus**, pas de volume |
| Sauvegarde | dumps locaux vérifiés | **aucune sauvegarde exploitable** |
| Tests | 100/100 | image non testée par la CI |

---

## 4. Ce qui est réellement opérationnel (production)

| Domaine | Opérationnel | Preuve |
|---|---|---|
| Authentification | login, refresh, reset, invitation | 35 utilisateurs |
| Organisations | 5 orgs, rôles, invitations | base prod |
| Projets | 87 projets, objectifs/axes/hypothèses/plans | base prod |
| Collecte | RSS/WEB/PDF/API, 68 plans, scheduler horaire | 15 821 `RawItem`, jobs `DONE` |
| Traitement | `ProcessedItem` (590) | base prod |
| Enrichissement | `EnrichedItem` (469) | base prod |
| Analyse | QCV, preuves, insights, tendances, signaux | code + pages |
| Diffusion | alertes email, rapports HTML, dashboard, graphe | code + pages |

## 5. Ce qui n'est **pas** opérationnel

- Déduplication multi-projets en production (perte silencieuse active).
- Qualification `KEEP/REVIEW/EXCLUDE` (moteur prêt, non branché).
- CRAAP, bruit, criticité `P×I`, recommandations.
- Playwright / SPA.
- Persistance fiable des documents.
- Orchestration automatique de bout en bout.
- Tests HTTP adversariaux multi-tenant.
- Sauvegardes automatiques et CI/CD.

---

## 6. Correspondance des alias historiques

| Alias | Signification | Tâche canonique |
|---|---|---|
| `P0-8` / `0.5` | déduplication `RawItem` | T-0.1 |
| `P1` (scientifique) | Evidence + QCV | T-5.1 |
| `P2` (scientifique) | SourceRegistry | T-5.2 |
| `P2b` | cohérence QCV | T-5.3 |
| `P3.1` | schéma qualification | T-5.4 |
| `P3.2` | backfill mots-clés | T-5.5 |
| `P3.3` | moteur de qualification | T-5.6 |
| `P3.4` | API + UI qualification | T-5.7 |
| `P1-4` | branchement pipeline | T-5.11 |
| `P1-5` | pays configurables | T-5.12 |
| `P4` | deux prompts + `ProjectContext` | T-5.9 |
| `P6` | refonte des insights | T-8.2 |
| `P7` | bruit | T-6.2 |
| `P8` | CRAAP | T-5.8 |
| `P9` | extraction/étiquetage | T-5.10 |
| `P10` | croisement/syndication | T-7.5 |
| `P11` | questions sourcées | T-8.5 |
| `P12` | risques/recommandations | T-6.6 |
| `P13` | évaluation méthodologique | T-8.7 |
| `Phase 0…7` (roadmap scientifique) | découpage alternatif | **ne plus utiliser** ; voir CH-0…CH-9 |
| `P0`…`P3` (audit sécurité) | priorité | colonne « Prio » de la roadmap |

---

## 7. Journal des mises à jour

| Date | Mission | Tâches passées | Preuve |
|---|---|---|---|
| 2026-12-04 | P3.1 schéma | T-5.4 `DONE` (local) | `P3_1_AUDIT_POST_MIGRATION…` |
| 2026-12-04 | P3.2 backfill | T-5.5 `DONE` (local) | `P3_2_BACKFILL…` |
| 2026-12-04 | P3.3 moteur | T-5.6 `DONE` (local) | `P3_3_IMPLEMENTATION_RESULT…` |
| 2026-12-06 | Déduplication multi-tenant | T-0.1 `DONE` (local) | `IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md` |
| 2026-12-06 | Précontrôles production | T-0.2 `DONE` | `PRECONTROLES_PRODUCTION_DEDUP.md` |
| 2026-12-06 | Audit global + roadmap maître | Documentation | Ce document + 4 documents liés |
| 2026-12-07 | Push documentation seule (`4680ca4`, `f15b48d`) | T-0.7 `PARTIAL` (docs) | 33 fichiers `docs/` sur `origin/main` ; code restant non commité |
| 2026-12-07 | **Audit T-0.7 read-only** | T-0.7 `PARTIAL` | 124 fichiers réels (70 `M` + 54 non suivis / 22 entrées, et non 92) ; `tsc` 0, `jest` 21/100, build OK, 16/16 migrations locales ; plan C1–C8 124/124 ; `JOURNAL_T0_7_CHECKPOINT_GIT_2026-12-07.md` |
| 2026-12-07 | **Sauvegarde chiffrée du code** | T-0.7 `PARTIAL` | `worktree-2026-12-07.tar.gz.gpg` (AES-256, 3,3 Mo, SHA-256 `c34fcce9…`) ; déchiffrement + `rsync` de contrôle sans écart ; 124/124 fichiers présents |
| 2026-12-07 | **Assainissement avant publication** | T-0.7 `PARTIAL` | IP prod du VPS masquée en `<IP_VPS_PROD>` dans `MODIFICATIONS_VEILLEAI.md` ; aucun secret/clé/IP dans les 124 fichiers ; `backend/README.md` (suivi, non modifié) à corriger plus tard |
| 2026-12-07 | **Réconciliation + archives v2/v3** | T-0.7 `PARTIAL` | 124 code + 3 docs = **127 chemins** (0 doublon, 0 non classé) ; archives AES-256 v1 `c34fcce9…`, v2 `34d27093…`, **v3 finale** ; déchiffrement + `rsync` sans écart, 127/127 présents ; ancienne archive conservée |
| 2026-12-07 | **Staging C1–C8** | T-0.7 `PARTIAL` | 124 fichiers stagés par lot (2+13+6+28+24+32+14+5), delta contrôlé après chaque `git add` ; 0 doc, 0 `.env` ; `git diff --cached --stat` = 124 files, +9 149 / −451 |
| 2026-12-07 | **8 commits C1–C8** | T-0.7 `PARTIAL` | `5fa8644` → `6f23315` ; 124 fichiers uniques, 0 doublon ; contenu de chaque commit vérifié par `git show --name-only` ; aucun doc |
| 2026-12-07 | **Validation technique du tip** | T-0.7 `PARTIAL` | `tsc` backend/frontend 0 ; Jest 21/100 ; `nest build` OK ; `vite build` OK ; `prisma validate` OK ; 16/16 migrations locales, checksums identiques |
| 2026-12-07 | **Push C1–C8 + CI verte** | T-0.7 `DONE` | `git push origin main` `f15b48d..6f23315` ; `HEAD = origin/main`, divergence 0/0 ; CI `47828869447` verte (Backend + Frontend) ; prod `408b6dc` inchangée |
| 2026-12-07 | **Publication documentaire (`28acd21`)** | T-0.7d `DONE` | Commit `28acd21` = 4 `.md` (+478/−32, 0 code, 0 secret) puis push `6f23315..28acd21` (fast-forward) ; CI `47831012449` verte (Backend 35 s, Frontend 23 s) ; `HEAD = origin/main`, divergence 0/0 ; worktree propre ; 35 docs suivis |
| 2026-12-08 | **Vérification transactionnelle des migrations** | T-0.10 `PARTIAL` | 5 `migration.sql` sans `BEGIN`/`COMMIT` ; Prisma n'ajoute pas de transaction (`CREATE INDEX CONCURRENTLY` accepté) ; atomicité **par fichier** confirmée sur bases jetables (échec → fichier annulé, `applied_steps_count = 0`) ; migrations antérieures conservées ; reprise `P3009` → `resolve --rolled-back` → `deploy` validée ; aucune transaction globale des 5 |
| 2026-12-08 | **Analyse et arbitrage T-0.10** | T-0.10 `PARTIAL` | `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` (document local, **non commité**) : matrice de reprise M1→M5, verrous, rollback réévalué, scénarios A/B/C, prérequis P1–P9 ; recommandation **A sous conditions** ; ADR-011 `OUVERTE` ; **décision humaine en attente** ; exécution prod **NO-GO** |
| 2026-12-08 | **Décision humaine T-0.10 : scénario A** | T-0.10 `DONE` | Le décideur **valide officiellement A** (les 5 migrations ensemble, fenêtre de maintenance contrôlée) ; ADR-011 passe à **`ACCEPTÉE`** (périmètre tranché) ; **exécution toujours `NO-GO`** jusqu'aux prérequis P1/P4/P5/P6/P8 ; aucune action prod ; docs locales non commitées |
| 2026-12-08 | **Clôture de la sécurité locale** | `T-0.6` **`DONE_LOCAL`** (local uniquement) | Vérification des preuves existantes, sans rejouer les tests : rapport T-0.6 et plan §8 concordants (critères 1–4, 6–7, 9–10 satisfaits ; 5 et 8 ouverts). Rapport de passation `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` : clôture locale, reste **production** (dump prod, restauration de ce dump, égalité des comptes, copie hors site, passphrase séparée). Aucune action prod, aucune migration, aucun commit/push, aucun code modifié. |
| 2026-12-08 | **T-0.6 — test local complet sauvegarde chiffrée + restauration** | T-0.6 `PARTIAL` (local prouvé) | Sur `veille_db` uniquement : passphrase créée (`600`, sur décision utilisateur) ; dump `-Fc` **192 148 octets** ; archive **GPG AES-256 104 891 octets**, SHA-256 des deux vérifié ; déchiffrement **identique octet à octet** ; mauvaise passphrase rejetée ; restauration en base jetable `veille_restore_test_*` **validée** (459 lignes, **61 lignes de rapport identiques**, doublons 0, migration échouée 0) ; base **supprimée après validation** ; test négatif (archive tronquée) → base **conservée** pour diagnostic ; `veille_db` **inchangée**. Deux défauts corrigés : manifeste `.gpg` et suppression d'une base non validée. Rapport `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`. **Aucun accès prod, aucune migration, aucun conteneur arrêté, aucune donnée modifiée, aucun commit/push.** |

---

## 8. Prochaine tâche autorisable

**`T-0.7` et `T-0.7d` sont `DONE`** : 124 fichiers publiés en 8 commits
(`f15b48d..6f23315`) puis la documentation en `28acd21` ; CI verte deux fois
(`47828869447`, `47831012449`) ; `HEAD = origin/main`, worktree propre ;
production inchangée.

**`T-0.10` est `DONE`** : décision humaine du 2026-12-08 — **scénario A validé**
sous conditions ; ADR-011 `ACCEPTÉE`. L'**exécution des migrations reste `NO-GO`**
jusqu'aux prérequis P1–P9 de `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`.

Tâche en cours : **`T-0.6` `PARTIAL`** — chaîne **prouvée en local** le
2026-12-08 (`RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`) : dump
`-Fc` chiffré GPG, SHA-256, déchiffrement identique, restauration en base jetable
validée (459 lignes, 0 écart), base supprimée après contrôle, conservation
prouvée en cas d'échec. Aucune connexion ni commande sur la production.

Restent à faire pour clore T-0.6 : dump **de production** rapatrié et vérifié,
restauration de **ce** dump, égalité des comptes prod, copie hors machine.

Après validation de T-0.6, l'ordre est :

1. **`T-0.3`** — fenêtre de maintenance production (API/scheduler arrêtés,
   `migrate deploy`, contrôle index et `_prisma_migrations`) — scénario A.
2. **`T-0.9`** — volume de persistance des uploads + sauvegarde de l'existant
   (prérequis P4).
3. **`T-5.7`** — API + UI de qualification `KEEP`/`REVIEW`/`EXCLUDE`, en local.
4. **`T-5.11`** — branchement réel du moteur dans le pipeline, **étape distincte**
   de T-5.7 (vérifier que `DocumentQualification` est effectivement alimenté).
5. **`T-5.12`** — périmètre géographique configurable (`ProjectPerimeter`).

**Interdits maintenus jusqu'à nouvelle autorisation** : migration production,
collecte production, backfill, déploiement, commit/push de code non autorisé,
toute action sur la base de production.

### 8.1 Dossier de passation (créé le 2026-12-08)

| Document | Contenu |
|---|---|
| `PASSATION_AGENT_IA_VEILLEAI.md` | contexte, état réel, garde-fous, backlog priorisé, incohérences constatées, points non vérifiés |
| `PROMPT_REPRISE_KILO_CODE_FREEBUFF.md` | prompt autonome copiable (version longue + variante courte) |
| `FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md` | fiche complète T-5.7 (routes, règles, cas limites, tests, critères, risques) |

Ces trois documents sont **non commités** ; leur publication exige une autorisation.
