# VeilleAI — Plateforme de veille stratégique augmentée par l'IA

Plateforme web de **veille stratégique augmentée par l'Intelligence Artificielle**. Elle permet à un utilisateur (individuel ou au sein d'une organisation) de cadrer une recherche de veille, d'en **collecter automatiquement les données** depuis des sources variées (RSS, web, PDF, API), de les **enrichir par IA** (résumé, entités, thématiques, sentiment, pertinence, impact sur hypothèses) puis d'en **tirer des insights** (tendances, signaux faibles, anomalies, évaluation d'hypothèses) à travers des tableaux de bord et des rapports.

> **Nom de l'application** : `VeilleAI`
> **Type** : Projet de fin d'études (PFE) — monorepo frontend + backend.

> **Mise à jour du 2026-12-29 (PR #30 fusionnée, `main` = `dbaf4ad`)** :
> les chantiers **CH-5 → CH-9** sont complétés sur le dernier `main`, sans
> modification de CH-0 à CH-4. Qualification explicable (`GET
> /projects/:projectId/qualifications/:id/explain`), criticité P×I expliquée
> (`POST /projects/:projectId/risks/criticality-preview`, champ
> `criticality_explanation`), orchestration gardée (`POST
> /collection-plans/:planId/orchestrate`, IA uniquement sur activation
> explicite), diffusion expliquée et évaluation méthodologique descriptive,
> healthchecks (`GET /health/live`, `GET /health/ready`) et migration RLS
> additive défensive. Correctif de câblage de tests inclus (`5193e5e`) :
> les specs HTTP de collecte enregistrent désormais
> `ExternalIngestionService` et `ConnectedAccountsService`. CI `main`
> verte sur Backend et Frontend ; le job d'intégration MinIO/ClamAV reste
> sauté tant que `MINIO_CI_IMAGE` n'est pas définie. Détail dans
> `docs/ETAT_AVANCEMENT_VEILLEAI.md`, `docs/ROADMAP_GLOBALE_VEILLEAI.md` et
> `docs/EXPLOITATION_CH9.md`.

---

## Table des matières

- [1. Objectif fonctionnel](#1-objectif-fonctionnel)
- [2. Fonctionnalités](#2-fonctionnalités)
- [3. Architecture globale](#3-architecture-globale)
- [4. Stack technique](#4-stack-technique)
- [5. Le pipeline de veille](#5-le-pipeline-de-veille)
- [6. Structure du dépôt](#6-structure-du-dépôt)
- [7. Démarrage rapide](#7-démarrage-rapide)
- [8. Variables d'environnement](#8-variables-denvironnement)
- [9. Modèle de données (aperçu)](#9-modèle-de-données-aperçu)
- [10. API (aperçu)](#10-api-aperçu)
- [11. Sécurité](#11-sécurité)
- [12. Tests](#12-tests)
- [13. Documentation détaillée](#13-documentation-détaillée)
- [14. Limites connues & pistes d'amélioration](#14-limites-connues--pistes-damélioration)

---

## 1. Objectif fonctionnel

La plateforme industrialise la **démarche de veille** en 5 temps :

1. **Cadrer** — créer un projet de veille avec une problématique, un type de veille, des objectifs stratégiques, des axes d'analyse, des hypothèses et des périmètres (géographiques / sectoriels).
2. **Collecter** — définir des plans de collecte (sources + mots-clés) et laisser le moteur aller chercher automatiquement les contenus (articles, flux RSS, PDF, API).
3. **Traiter** — nettoyer et normaliser les contenus bruts (extraction du texte, détection de langue, déduplication).
4. **Enrichir par IA** — résumer, extraire les entités et thématiques, classer le sentiment, noter la pertinence et l'impact de chaque contenu sur les hypothèses.
5. **Décider** — visualiser les résultats (dashboards, graphes, Kanban d'hypothèses), détecter tendances / signaux faibles / anomalies, recevoir des alertes et générer des rapports.

---

## 2. Fonctionnalités

### Processus de veille stratégique

VeilleAI accompagne les organisations tout au long du processus de veille stratégique :

1. **Cadrage** : définition de la problématique, des objectifs, des axes et des hypothèses.
2. **Collecte** : récupération des informations depuis les flux RSS, le Web, les documents PDF et les API.
3. **Traitement** : nettoyage, normalisation, détection de langue et déduplication.
4. **Enrichissement par IA** : résumé, extraction d'entités, classification et évaluation de la pertinence.
5. **Analyse et aide à la décision** : tendances, signaux faibles, anomalies, alertes et rapports.

### Périmètre de responsabilité (CTO & Head of Data and AI)

En tant que CTO & Head of Data and AI, le rôle couvre la conception et la réalisation du socle technologique de VeilleAI.

1. **Architecture technique**
   - Architecture Frontend / Backend.
   - Développement des API REST.
   - Gestion de la base de données PostgreSQL.
   - Conteneurisation avec Docker et déploiement.
2. **Data Engineering**
   - Collecte multi-sources : RSS, Web, PDF et API.
   - Extraction et structuration des informations.
   - Nettoyage, normalisation et déduplication des données.
3. **Intégration de l'intelligence artificielle**
   - Intégration des modèles Mistral, Groq et Ollama.
   - Conception et amélioration des prompts.
   - Génération de résumés.
   - Extraction d'entités et de thématiques.
   - Analyse du sentiment et évaluation de la pertinence des contenus.
4. **Moteur d'analyse stratégique**
   - Détection de tendances.
   - Identification de signaux faibles.
   - Détection d'anomalies.
   - Analyse des informations par rapport aux hypothèses de veille.
5. **Visualisation et aide à la décision**
   - Tableaux de bord et indicateurs clés (KPI).
   - Graphes de relations.
   - Alertes et rapports.
   - Suivi des hypothèses stratégiques.
6. **Évolutivité et sécurité**
   - Gestion des utilisateurs et des organisations.
   - Gestion des rôles et des accès.
   - Authentification.
   - Renforcement de l'isolation et de la sécurité des données.

### Architecture technique (synthèse)

**Sources d'information** : RSS · Web scraping · PDF · API REST

**Data Engineering** : Axios · Cheerio · RSS Parser · SHA-256  
Collecte, filtrage, nettoyage, extraction et déduplication.

**Intelligence artificielle** :
- **Mistral** : fournisseur de modèles IA.
- **Groq** : fournisseur cloud avec mécanisme de recours.
- **Ollama** : exécution locale de modèles.

Enrichissement : résumés · entités · sentiment · pertinence · impact sur les hypothèses.

**Moteur d'intelligence** : Tendances · Signaux faibles · Anomalies · Évaluation des hypothèses.

**Aide à la décision** : Tableaux de bord · Alertes · Graphes · Rapports stratégiques.

**Socle technologique** :
- Frontend : React 19, TypeScript, Vite.
- Backend : NestJS, TypeScript.
- Base de données : PostgreSQL.
- ORM : Prisma.
- Déploiement : Docker, Docker Compose et Nginx.

> Architecture synthétisée à partir de la documentation technique du dépôt.

### Fonctionnalités à présenter en démonstration

Il est préférable de montrer le fonctionnement métier de la plateforme plutôt que de consacrer trop de temps au code.

1. **Tableau de bord** : indicateurs et suivi des projets de veille.
2. **Copilote IA** : assistance au cadrage et à la formulation des hypothèses.
3. **Analyse stratégique** : consultation des contenus enrichis et des visualisations.
4. **Graphe stratégique** : relations entre projets, objectifs, axes et hypothèses.

**Exemple métier : Tunisair**  
Le projet de démonstration « Tunisair — Hub Tunisie–Afrique et veille concurrentielle » illustre comment une entreprise peut utiliser VeilleAI pour surveiller son environnement, ses concurrents et les opportunités de développement à partir de sources publiques.

> Il faut préciser que cette démonstration repose sur des informations publiques et ne donne pas accès aux données internes de Tunisair.

### Limites actuelles et perspectives d'évolution

Pour présenter la solution avec crédibilité, il est important de distinguer les fonctions disponibles des automatisations qui restent à développer.

D'après la documentation technique :
- La collecte planifiée peut être automatisée avec Cron.
- Le traitement et l'enrichissement par IA nécessitent encore un déclenchement manuel.
- La génération des insights est également déclenchée manuellement.
- Des améliorations restent à apporter à certains aspects de la sécurité et des tests.

### Gestion du cadrage
- **Assistant de création de projet en 8 étapes** (Projet → Objectifs → Axes → Hypothèses → Périmètres → Plans de collecte → Parties prenantes → Révision), état conservé en `sessionStorage`.
- Hiérarchie **Projet → Objectif (max 5) → Axe (max 5) → Hypothèse**.
- **22 types de veille** (stratégique, concurrentielle, technologique, réglementaire, géopolitique, cybersécurité, économie, réputation, etc.).
- Périmètres **géographiques** et **sectoriels**, rattachables aux hypothèses.
- Parties prenantes d'un projet d'organisation (décideur / analyste / observateur).
- Cycle de vie projet : **clôture, réouverture, archivage, duplication complète, suppression**.

### Collecte de données
- Sources **RSS**, **web (scraping d'articles)**, **PDF** (téléchargement + upload manuel) et **API REST (JSON)**.
- **Planification** des plans de collecte (à la demande, quotidienne, hebdomadaire, mensuelle) via un cron horaire.
- **Synchronisation incrémentale** (Lot 2) : requêtes conditionnelles ETag / Last-Modified avec court-circuit `304` (RSS/Web), pagination API configurable PAGE / OFFSET / CURSOR avec reprise sur curseur persisté, découverte sitemap Web (lien déclaré, `robots.txt`, `/sitemap.xml`, index) ; état par source (`sync_state` : dernier succès/échec, échecs consécutifs) visible dans les logs des jobs — un échec ne fait jamais avancer les curseurs.
- Règles avancées avec groupes de mots-clés, expressions exactes, logiques AND/OR, exclusions et synonymes ; **versioning des règles** et **comparaison de simulations** avant/après (Lots 1 et 3).
- Adaptation des filtres à chaque connecteur : les connecteurs ne sont pas supposés interpréter uniformément la syntaxe Google Alerts.
- Simulation explicable des documents retenus, rejetés ou à vérifier (`KEEP` / `REJECT` / `REVIEW`), avec raisons détaillées par règle et mots-clés déclencheurs ; requêtes mal formées signalées (`ADVANCED_QUERY_INVALID`, décision `REVIEW`).
- **Google Alerts** : pas d'API officielle — l'alerte est créée en mode « Flux RSS » et son URL ajoutée comme source RSS du plan (catalogue vérifié dans `external-sources.service.ts`).
- Déduplication de collecte par source : les occurrences identiques provenant de sources distinctes conservent chacune leur provenance.
- Suivi des **jobs de collecte** (`PENDING → RUNNING → DONE/FAILED`) avec progression temps réel et **relance ciblée des sources en échec** depuis l'historique (Lot 3 clos, `6ea94a2`) : `POST /collection-jobs/:jobId/retry` ne rejoue que les sources `FAILED` du job d'origine (`retry_of_job_id` tracé dans les logs) ; repli sur le plan complet si aucune source en échec n'est identifiable.
- Upload manuel de documents dans un plan : **PDF, DOCX, TXT, MD, CSV, XLSX, PPTX, HTML, HTM**.

### Traitement & Enrichissement IA
- **Extraction documentaire** (Lot 4) : PDF (pages et offsets tracés), DOCX, **XLSX, PPTX, HTML** (nouveaux), TXT/MD/CSV ; **OCR réel** des PDF scannés (`pdftoppm` + `tesseract`, repli propre si les binaires sont absents). Détail : [`docs/COLLECTE_TRAITEMENT.md`](./docs/COLLECTE_TRAITEMENT.md).
- Nettoyage HTML (Cheerio), détection de langue, extraction d'extraits, statistiques de contenu.
- Corpus qualifié avec pagination serveur et filtres par décision, langue, dates, axe, hypothèse, question et statut de classification.
- Consultation séparée du contenu brut et nettoyé, de la provenance, des raisons de qualification et des propositions stratégiques.
- Correction humaine des rattachements multi-objectifs, axes, hypothèses et questions, avec validation persistée.
- **Qualification explicable (CH-5)** : `GET /projects/:projectId/qualifications/:id/explain` décompose les scores persistés (pertinence, mots-clés, géographie, concurrents), expose les preuves `found_*`, la traçabilité humain/automatique, les ambiguïtés détectées et l'éligibilité courante à l'enrichissement — en lecture seule, sans recalcul de la décision.
- **Enrichissement automatique multi-fournisseur** avec chaîne de repli : **Mistral → Groq → Ollama (local)**.
- **Orchestration gardée (CH-7)** : `POST /collection-plans/:planId/orchestrate` enchaîne traitement puis enrichissement IA **uniquement si `runAiEnrichment: true` est explicite**, avec verrou anti-concurrence par plan, idempotence, repli `FAILED_RETRYABLE` et signalement `human_review_required` quand des décisions `REVIEW` attendent une validation humaine.
- Par contenu : `answer`, `summary`, `entities[]`, `topics[]`, `sentiment`, `relevance_score`, `hypothesis_impact`, `confidence_score`.
- **Évaluation automatique des hypothèses** (`OPEN`, `PARTIALLY_SUPPORTED`, `SUPPORTED`, `CONTRADICTED`, `NEEDS_MORE_RESEARCH`).
- **Copilote IA** de conception : suggestions, réécriture de questions/hypothèses, génération/correction automatique d'un projet.

### Analyse & Insights
- **Dashboards** : KPI, camemberts de sentiment, barres d'impact, widgets configurables (persistés en `localStorage`).
- **Graphe ReactFlow** : arbre `Projet → Objectif → Axe → Hypothèse (+ périmètre)` et réseau d'entités.
- **Moteur d'insights** (heuristique, sans LLM) : détection de **tendances**, **signaux faibles**, **anomalies** (pic de volume, changement de sentiment, explosion de volume) et analyse d'hypothèses. Correctifs du 2026-12-27 : scoring des signaux faibles fondé sur les corroborations indépendantes confirmées (`4576ffc`), tendance persistante seulement avec persistance mesurée des deux côtés (`d6e8b0e`), variation `null` sans période précédente, dénominateurs calendaires harmonisés et sentiment sur fenêtres 14 j/14 j (`8bdb567`) ; le Dashboard affiche les émergents sans pourcentage artificiel.
- **Kanban des hypothèses** par statut.
- **Criticité expliquée (CH-6)** : `POST /projects/:projectId/risks/criticality-preview` prévisualise `P × I = n/25` sans persistance ; le détail d'un risque expose `criticality_explanation` (facteurs contributifs, définitions d'échelle, distance au niveau supérieur). Les seuils restent ceux du projet.
- **Alertes** (score élevé, hypothèse contredite, contenu pertinent) avec notification par email.
- **Diffusion expliquée (CH-8)** : `GET /alertes/project/:projectId/:id/explanation` explique pourquoi une alerte est diffusée (source résolue, preuves vérifiées, recommandations liées, historique) ; `GET /alertes/project/:projectId/methodological-evaluation` donne des indicateurs descriptifs (couverture, preuves, revues humaines) avec leurs limites — aucune précision/rappel n'est affirmée sans vérité terrain.
- **Export** : rapport HTML téléchargeable, export CSV des données enrichies.

### Collaboration & administration
- Utilisateurs **individuels** ou **organisations**.
- Rôles d'organisation : **Propriétaire, Manager, Équipe veille, Lecteur** (vérifiés le 2026-12-27, `org-access-roles.spec.ts`). Le **Manager** écrit dans les projets comme l'Équipe veille, avec des droits de validation CRAAP supplémentaires, mais n'administre pas l'organisation (réservé au Propriétaire) ; il est invité/ajouté/promu par le propriétaire — les codes d'adhésion ne donnent que **Équipe veille** ou **Lecteur** (lecture seule).
- **Invitations par email** (token), **codes de jonction** équipe / lecteur, régénérables.
- **Espace super-administrateur** : supervision des utilisateurs, organisations, logs et du pipeline.

### Comptes & sécurité
- Authentification **JWT** (access token + refresh token avec rotation).
- **Mot de passe oublié / réinitialisation** (token à durée limitée).
- Modification de profil et **upload d'avatar**.

---

## 3. Architecture globale

```
                        ┌──────────────────────────────┐
                        │           Frontend           │
                        │   React 19 + Vite 8 + TW 4   │
                        │   servi par Nginx (port 80)  │
                        └──────────────┬───────────────┘
                                       │  /api/*  (proxy)
                        ┌──────────────▼───────────────┐
                        │           Backend            │
                        │      NestJS 10 + Prisma 6     │
                        │        (port 3000)            │
                        └───┬───────────────┬───────────┘
                            │               │
              ┌─────────────▼──┐      ┌─────▼──────────────┐
              │  PostgreSQL 15 │      │  Fournisseurs LLM  │
              │  (Prisma ORM)  │      │ Mistral / Groq /   │
              └────────────────┘      │ Ollama (local)     │
                                      └────────────────────┘
                            ┌───────────────┐
                            │   SMTP (mail) │
                            └───────────────┘
```

- Le **frontend** (SPA React) est compilé par Vite puis servi par **Nginx**, qui est aussi le reverse-proxy `/api/* → backend:3000`.
- Le **backend** expose une API REST sécurisée qui orchestre la base **PostgreSQL** (via Prisma) et les moteurs de collecte, de traitement, d'enrichissement IA et d'insights.
- Le tout est orchestré par **Docker Compose** (services `db`, `ollama`, `api`, `frontend`).

---

## 4. Stack technique

| Couche | Technologie |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, React Router 7 |
| UI / data-viz | Recharts (graphiques), ReactFlow (graphes), TanStack Query 5 (données), Axios |
| **Backend** | NestJS 10, TypeScript, Prisma ORM 6 |
| Base de données | PostgreSQL 15 |
| IA / LLM | Ollama (Mistral en local) + Mistral API + Groq API (chaîne de repli) |
| Collecte | rss-parser, Cheerio, Axios |
| Auth | JWT (access + refresh), Passport, bcrypt, @nestjs/throttler |
| Email | Nodemailer (SMTP) |
| Planification | @nestjs/schedule (cron) |
| Conteneurisation | Docker, Docker Compose, Nginx |

---

## 5. Le pipeline de veille

Le cœur métier est une chaîne de traitement de contenus, matérialisée par trois entités chaînées : **`RawItem` → `ProcessedItem` → `EnrichedItem`**.

```
              ┌────────────────────────────── CRON horaire ──────────────────────────────┐
              ▼                                                                          │
  CollectionPlan ──► CollectionManager.runCollectionPlan                                 │
                          │  (connecteurs RSS / WEB / PDF / API, filtrage mots-clés)       │
                          ▼                                                                │
                     RawItem  (hash SHA-256 unique → déduplication)                        │
                          │                                                                │
                          ▼   POST /projects/:id/process            (déclenchement manuel) │
                     ProcessedItem  (nettoyage HTML, langue, extrait, stats)               │
                          │                                                                │
                          ▼   POST /projects/:projectId/enrich     (déclenchement manuel) │
        EnrichedItem + HypothesisEvaluation  (LLM : résumé, entités, sentiment, impact)   │
                          │                                                                │
                          ▼   POST /insight-engine/generate/:projectId                     │
        Insight  (+ WeakSignal, TrendPoint)  (tendances, signaux faibles, anomalies)       │
                          │                                                                │
                          ▼   CRON horaire                                                 │
                     Alert  (+ email) ─────────────────────────────────────────────────┘
```

- **Automatisé** : la **collecte** (cron horaire du `SchedulerService`) et les **alertes** (cron horaire du `AlertesService`).
- **Manuel (via API)** : le traitement, l'enrichissement IA et la génération d'insights sont déclenchés par l'utilisateur depuis l'interface (boutons « Traiter », « Enrichir », « Générer les insights »).
- **Orchestration à la demande (CH-7)** : `POST /collection-plans/:planId/orchestrate` enchaîne le traitement du plan puis, **seulement si `runAiEnrichment: true`**, l'enrichissement IA. Le cron horaire existant reste limité à la collecte ; l'enrichissement n'est jamais déclenché automatiquement.

> Détails complets du pipeline : voir [`backend/README.md`](./backend/README.md#6-le-pipeline-de-données).

---

## 6. Structure du dépôt

```
veille/
├── docker-compose.yml          # Orchestration : db, ollama, api, frontend
├── .env                        # Variables Docker (db)
├── README.md                   # ← ce fichier (vue globale)
│
├── backend/                    # API NestJS + Prisma
│   ├── README.md               # Doc technique backend
│   ├── Dockerfile
│   ├── prisma/
│   │   ├── schema.prisma       # Modèle de données
│   │   └── migrations/         # 34 migrations
│   └── src/                    # 37 modules NestJS (voir README backend)
│
├── frontend/                   # SPA React (Vite)
│   ├── README.md               # Doc technique frontend
│   ├── Dockerfile
│   ├── nginx.conf              # Sert la SPA + proxy /api
│   └── src/                    # pages, composants, services (voir README frontend)
│
└── uploads/                    # Fichiers uploadés (avatars, PDF)
```

---

## 7. Démarrage rapide

### Prérequis
- **Docker** & **Docker Compose**
- **Node.js 20+** (uniquement pour le développement sans Docker)

### A. Avec Docker (recommandé)

```bash
# 1. Créer le réseau externe (une seule fois)
docker network create veille_net

# 2. Créer les fichiers de variables (voir section 8)
cp backend/.env.dev.example backend/.env
# éditer backend/.env (DATABASE_URL, clés LLM, SMTP...)

# 3. Créer le fichier racine .env pour la base
echo "DATABASE_USER=eya" > .env
echo "DATABASE_PASSWORD=change_me" >> .env

# 4. Lancer la stack
docker compose up -d --build

# 5. Télécharger le modèle LLM local (facultatif si Mistral/Groq configurés)
docker exec veille-ollama-1 ollama pull mistral
```

Accès :
- **Frontend** : http://localhost:8080
- **API** : http://localhost:3000

### B. Sans Docker (développement)

```bash
# 1. Base de données PostgreSQL
docker run -d --name veille-db \
  -e POSTGRES_USER=root -e POSTGRES_PASSWORD=root -e POSTGRES_DB=veille_db \
  -p 5432:5432 postgres:15

# 2. Ollama (si vous n'utilisez pas Mistral/Groq)
docker run -d --name veille-ollama -p 11434:11434 ollama/ollama:latest
docker exec veille-ollama ollama pull mistral

# 3. Backend
cd backend
cp .env.dev.example .env.dev      # configurer les variables
npm install
npx prisma migrate dev            # applique les migrations
npm run start:dev                 # → http://localhost:3000

# 4. Frontend (dans un autre terminal)
cd frontend
npm install
npm run dev                       # → http://localhost:5173
```

> En dev, Vite redirige `/api` vers `http://localhost:3000` (variable `VITE_API_PROXY_TARGET`).

---

## 8. Variables d'environnement

### Racine `.env` (Docker Compose — base de données)
| Variable | Rôle |
|---|---|
| `DATABASE_USER` | Utilisateur PostgreSQL |
| `DATABASE_PASSWORD` | Mot de passe PostgreSQL |

### `backend/.env` (API)
| Variable | Rôle | Exemple |
|---|---|---|
| `DATABASE_URL` | URL de connexion Prisma | `postgresql://user:pass@db:5432/veille_db` |
| `PORT` | Port HTTP de l'API | `3000` |
| `JWT_SECRET` | Clé de signature des JWT | *(secret)* |
| `FRONTEND_URL` | Base utilisée dans les liens d'email | `http://localhost:8080` |
| `OLLAMA_URL` | URL du serveur Ollama | `http://ollama:11434` |
| `OLLAMA_MODEL` | Modèle local | `mistral` |
| `LLM_DELAY_MS` | Pause entre deux appels LLM | `600` |
| `MISTRAL_API_KEY` / `MISTRAL_MODEL` | Fournisseur IA cloud n°1 | `mistral-large-latest` |
| `GROQ_API_KEY` / `GROQ_MODEL` | Fournisseur IA cloud n°2 (repli) | `llama-3.3-70b-versatile` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | Envoi d'emails | — |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` | Compte super-administrateur | — |
| `UPLOAD_AVATAR_DIR` | Dossier des avatars | `./uploads/avatars` |

### `frontend/.env.development`
| Variable | Rôle |
|---|---|
| `VITE_API_PROXY_TARGET` | Cible du proxy `/api` en dev | `http://localhost:3000` |

> ⚠️ **Ne jamais commiter** les fichiers `.env` / `.env.dev` (ils sont dans `.gitignore`). Utilisez `.env.dev.example` comme modèle.

---

## 9. Modèle de données (aperçu)

```
User ─┬─ Organisation ─── MembreOrganisation ─── User
      │                └─ InvitationOrganisation
      ├─ Folder ──── Project
      └─ Project (individuel)

Project
 ├─ ProjectObjective (max 5) ─ ProjectAxis (max 5) ─ ProjectHypothesis
 │                                                       ├─ CollectionPlan
 │                                                       │    ├─ CollectionPlanSource
 │                                                       │    ├─ CollectionPlanKeyword
 │                                                       │    └─ CollectionJob
 │                                                       └─ HypothesisPerimeter ─ ProjectPerimeter
 ├─ ProjectPerimeter (GEOGRAPHIC / SECTORAL)
 ├─ Source ─ RawData ─ WatchResult            (pipeline hérité)
 ├─ RawItem ─ ProcessedItem ─ EnrichedItem    (pipeline actuel)
 ├─ ProjectStakeholder / Alert / Report
 └─ WeakSignal / TrendPoint / Insight / HypothesisEvaluation

Comptes & sécurité : RefreshToken, PasswordResetToken, UserActivityLog
```

Le schéma complet (1 832 lignes, 63 modèles + 41 enums) est dans [`backend/prisma/schema.prisma`](./backend/prisma/schema.prisma).

---

## 10. API (aperçu)

L'API REST est servie sous `/api` (via Nginx) et directement sur `:3000`. Principaux groupes de routes :

| Préfixe | Domaine |
|---|---|
| `/auth` | Authentification, profil, invitations, mot de passe |
| `/organisations` | Organisations, membres, invitations, codes |
| `/projects` | Projets, graph, archivage, CSV |
| `/projects/:id/{objectives,axes,hypotheses,perimeters,stakeholders}` | Cadrage |
| `/collection-plans`, `/hypotheses/:id/collection-plans` | Plans de collecte |
| `/collection-plans/:id/run`, `/collection-jobs/:id` | Collecte |
| `/projects/:id/process`, `/projects/:id/corpus`, `/projects/:id/processed-items/:itemId/classification` | Traitement, corpus qualifié et classification stratégique |
| `/projects/:id/classification-options` | Options de rattachement stratégique du projet |
| `/projects/:id/enrich`, `/enrichment-jobs/:id` | Enrichissement IA |
| `/projects/:projectId/qualifications/:id/explain` | Explication d'une décision de qualification (CH-5, lecture seule) |
| `/projects/:projectId/risks/criticality-preview`, `/projects/:projectId/risks/:riskId` | Criticité P×I expliquée (CH-6) |
| `/collection-plans/:planId/orchestrate` | Orchestration traitement (+ IA explicite) d'un plan (CH-7) |
| `/alertes/project/:projectId/:id/explanation`, `/alertes/project/:projectId/methodological-evaluation` | Diffusion expliquée et évaluation méthodologique (CH-8) |
| `/health/live`, `/health/ready` | Liveness / readiness (CH-9) |
| `/insight-engine` | Tendances, signaux faibles, anomalies, insights |
| `/analyse` | Statistiques et dashboards |
| `/alertes` | Alertes |
| `/reports` | Rapports HTML |
| `/uploads` | Upload PDF |
| `/ai-copilot` | Assistant IA |
| `/admin` | Back-office super-admin |

> Liste détaillée des endpoints : voir [`backend/README.md`](./backend/README.md#8-api).

---

## 11. Sécurité

- **JWT** : access token (1 jour) + refresh token (7 jours, rotation à chaque rafraîchissement), hash de mot de passe **bcrypt** (10 rounds).
- **Isolation multi-tenant** : un utilisateur n'accède qu'à ses projets individuels et aux projets des organisations dont il est membre actif (contrôlé par `OrgAccessService`).
- **Rôles d'organisation** : écrire = Propriétaire / Manager / Équipe veille ; lire = Lecteur.
- **Rate limiting** (`@nestjs/throttler`) : 20 req/min global, 5/min sur le login, 3/min sur « mot de passe oublié ».
- **Super-admin** protégé par un guard dédié.
- **Journalisation** des actions utilisateur (`UserActivityLog`).
- **RLS défensive (CH-9)** : la migration `20261229130000_ch9_rls_defense_in_depth` active une Row-Level Security **permissive par défaut** tant que le contexte `app.current_project_id` n'est pas alimenté par Prisma. L'isolation effective reste le filtrage applicatif par `project_id`, les FK composites et `OrgAccessService` ; ne pas passer en `FORCE ROW LEVEL SECURITY` avant le branchement transactionnel du contexte (voir [`docs/EXPLOITATION_CH9.md`](./docs/EXPLOITATION_CH9.md)).

> Des points de durcissement restent à traiter (voir [section 14](#14-limites-connues--pistes-damélioration)).

---

## 12. Tests

```bash
cd backend
npm run test        # tests unitaires (Jest)
npm run test:cov    # couverture
npm run test:e2e    # smoke test app + suites HTTP E2E configurées
npm run test:e2e:validation # E2E HTTP Lot 9, isolé de la base de données
```

Le test E2E Lot 9 couvre l’authentification, l’accès projet et l’historique transversal. Le brief §12 qui définit les 13 cas n’est pas présent dans le dépôt; leur couverture reste inconnue. Le frontend ne dispose pas encore de tests automatisés.

CI GitHub (`.github/workflows/ci.yml`) : job **Backend** (Prisma validate/generate, build, tests unitaires `--runInBand`), job **Frontend** (typecheck + build) et job **Intégration réelle (MinIO/ClamAV/PostgreSQL)** conditionné à `vars.MINIO_CI_IMAGE != ''`. Tant que cette variable n'est pas définie (l'image Docker Hub `minio/minio` a disparu), le job d'intégration est **sauté volontairement** — il apparaît donc en « Skipped » sur les runs `push` et `pull_request`. Les suites dépendant d'une vraie base (`TEST_DATABASE_URL`) sont également sautées dans le job unitaire. Sur `main` après la PR #30 (run `52543051738`), Backend et Frontend sont verts.

---

## 13. Documentation détaillée

La documentation est nettoyée depuis le 2026-12-26 et mise à jour le 2026-12-29 (CH-5 → CH-9, PR #30) : [`docs/README.md`](./docs/README.md) est l'index des documents maintenus (les anciens rapports/audits datés restent dans l'historique Git).

- **[`backend/README.md`](./backend/README.md)** — architecture modulaire, pipeline de données, connecteurs (sync incrémentale, sitemap, pagination API), extraction et OCR, moteurs IA, sécurité, modèle de données, API, configuration.
- **[`frontend/README.md`](./frontend/README.md)** — stack, routes/pages, authentification client, client API, composants IA (versions de règles, simulation comparée), design system et transitions UI, état & données.
- **[`docs/COLLECTE_TRAITEMENT.md`](./docs/COLLECTE_TRAITEMENT.md)** — synthèse à jour des phases 1-2 (fermées au Lot 4) : connecteurs, requêtes avancées versionnées, Google Alerts en RSS, extraction PDF/DOCX/XLSX/PPTX/HTML/TXT et OCR.
- **[`docs/CORPUS_QUALIFIE_CLASSIFICATION.md`](./docs/CORPUS_QUALIFIE_CLASSIFICATION.md)** — parcours du corpus qualifié, filtres paginés et endpoints de classification.
- **[`docs/COMPRENDRE_LES_INDICATEURS_IA.md`](./docs/COMPRENDRE_LES_INDICATEURS_IA.md)** — signification réelle de `pertinence`, `confiance`, `sentiment` et `hypothesis_impact` : ce sont des estimations du LLM, pas des mesures métier. Explique aussi l'anomalie `hypothesis_id = null` et la différence avec le prototype `PFE_Veille_IA`.
- **[`docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`](./docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md)** — vision métier cible : trois niveaux (document / preuve / connaissance), cycle de veille en 15 étapes, scores distincts (bruit, pertinence, CRAAP, importance, nouveauté, urgence, criticité), extraction par paragraphe, étiquetage multi-labels, croisement et signaux faibles, questions sourcées, alertes et recommandations, modèle de données et audit de l'existant.
- **[`docs/ROADMAP_GLOBALE_VEILLEAI.md`](./docs/ROADMAP_GLOBALE_VEILLEAI.md)** — roadmap globale et planification ; l'avancement réel reste suivi dans [`docs/ETAT_AVANCEMENT_VEILLEAI.md`](./docs/ETAT_AVANCEMENT_VEILLEAI.md).
- **[`docs/LOT8_VALIDATION_ET_EVALUATION.md`](./docs/LOT8_VALIDATION_ET_EVALUATION.md)** et **[`docs/LOT9_TESTS_E2E_ET_HARMONISATION.md`](./docs/LOT9_TESTS_E2E_ET_HARMONISATION.md)** — validation transversale, métriques non mesurées sans corpus et couverture E2E vérifiée.
- **[`docs/EXPLOITATION_CH9.md`](./docs/EXPLOITATION_CH9.md)** — healthchecks, sauvegarde/restauration (scripts existants conservés), RLS défensive et checklist de production (CH-9).

---

## 14. Limites connues & pistes d'amélioration

**Orchestration**
- Le pipeline n'est pas chaîné automatiquement : traitement → enrichissement → insights doivent être lancés manuellement. CH-7 ajoute un chaînage **à la demande** (`POST /collection-plans/:planId/orchestrate`) avec IA seulement sur activation explicite ; le cron reste limité à la collecte. Un chaînage automatique par cron n'est pas implémenté.
- **RLS non forcée** : la politique CH-9 reste permissive tant que `app.current_project_id` n'est pas posé par Prisma ; l'activation stricte (`FORCE ROW LEVEL SECURITY`) exige d'abord le middleware transactionnel (voir `docs/EXPLOITATION_CH9.md`).
- **Job CI d'intégration sauté** tant que `MINIO_CI_IMAGE` n'est pas définie (image MinIO à choisir par un humain).

**Qualité / bugs connus**
- Le champ historique `EnrichedItem.hypothesis_id` peut rester absent lorsqu'aucune hypothèse n'est associée; les rattachements multi-axes/hypothèses/questions du corpus stratégique sont enregistrés séparément dans la classification du document.
- Les connecteurs n'offrent pas tous les mêmes opérateurs de recherche; les règles sont simulées et adaptées à leurs capacités plutôt que traduites uniformément en syntaxe Google.
- Le traitement, l'enrichissement et la génération d'insights ne sont pas automatiquement enchaînés.

**Sécurité**
- Les nouveaux endpoints du corpus contrôlent l'accès au projet via `OrgAccessService`; les routes héritées doivent continuer à être évaluées séparément avant d'étendre les permissions.
- `JWT_SECRET` est validé au démarrage et doit être fourni dans la configuration; aucun secret de repli n'est attendu dans le code.

**Maintenance**
- Coexistence d'un pipeline hérité (`Source`/`RawData`/`WatchResult`) et du pipeline actuel (`RawItem`/`ProcessedItem`/`EnrichedItem`).
- Le frontend ne dispose pas encore de tests automatisés; les builds TypeScript et Vite restent les vérifications disponibles côté interface.

---

*VeilleAI — projet de veille stratégique augmentée par l'IA.*
