# Architecture cible — VeilleAI

> **Date** : 2026-12-06
> **Objet** : décrire l'architecture **réellement constatée**, puis l'architecture
> **cible**, les flux, le cycle documentaire et les choix technologiques.
> **Règle** : aucune brique cible n'est un engagement d'implémentation ; chaque
> ajout exige une tâche autorisée et, si structurant, une ADR.

---

## 1. Architecture actuelle (constatée)

### 1.1 Composants déployés

```
                      Internet
                         │
              ┌──────────▼──────────┐
              │  frontend (nginx)   │  React 18 + Vite + TypeScript
              │  :8080 → :80        │  react-router, axios, reactflow
              └──────────┬──────────┘
                         │ /api/* (proxy same-origin)
              ┌──────────▼──────────┐
              │  api (NestJS)       │  :3000
              │  Prisma + JWT       │  scheduler @Cron horaire
              └───┬─────────────┬───┘
                  │             │
      ┌───────────▼──┐   ┌──────▼─────────┐
      │ PostgreSQL 15│   │ Ollama local   │
      │ veille_db    │   │ + Mistral/Groq │
      │ (volume)     │   │ (API externes) │
      └──────────────┘   └────────────────┘
```

**Constaté dans** : `docker-compose.yml`, `frontend/nginx.conf`, `backend/src/main.ts`,
`backend/src/ai-enrichment/llm-provider.service.ts`.

- **Frontend** : React 18, Vite, axios, `reactflow` (graphe). 21 pages.
- **Backend** : NestJS, Prisma, PostgreSQL 15, `@nestjs/schedule`.
- **LLM** : Ollama (local, prioritaire si configuré), sinon Mistral, sinon Groq.
- **Files** : **aucune** file de messages (pas de Redis/BullMQ).
- **Stockage fichiers** : disque local `./uploads/pdfs`, servi en statique `/uploads`.
- **Déploiement** : `docker compose` sur un VPS unique ; pas de CI/CD constatée.

### 1.2 Modules backend (28 domaines)

`admin`, `auth`, `auth-mail`, `organisations`, `folders`, `projects`, `objectives`,
`axes`, `hypotheses`, `perimeters`, `collection-plans`, `collection-engine`,
`sources`, `upload`, `etl` (legacy), `processing`, `ai-enrichment`, `evidence`,
`source-registry`, `qualification`, `insight-engine`, `analyse`, `alertes`,
`reports`, `stakeholders`, `ai-copilot`, `scheduler`, `prisma`, `common`.

### 1.3 Modèle de données (constaté)

```
User ──< MembreOrganisation >── Organisation ──< Folder ──< Project
Project ──< ProjectObjective ──< ProjectAxis ──< ProjectHypothesis
ProjectHypothesis ──< CollectionPlan ──< CollectionPlanSource
                                     └──< CollectionPlanKeyword
CollectionPlan ──< CollectionJob
CollectionPlan ──< RawItem ──1 ProcessedItem ──1 EnrichedItem
                                      └──< DocumentQualification
Project ──< ProjectKeyword / Competitor / ProjectPerimeter / Scope
SourceRegistry ──< SourceRegistryHistory
               └──< ProjectSourceOverride
EnrichedItem ──< Evidence
             └──< EnrichedItemVersion
ProcessedItem ──< EnrichmentAttempt
Project ──< WeakSignal / TrendPoint / Insight / Alert / Report
```

**Points structurants** :
- La hiérarchie métier impose le chemin `Project → Objective → Axis → Hypothesis →
  Plan → Item`. `CollectionPlan` **n'a pas** de `project_id` : il est déduit.
- `RawItem` porte `project_id` **et** `collection_plan_id` (dénormalisation assumée,
  contrôlée par des requêtes de cohérence).
- `ProcessedItem` porte `project_id` + `@@unique([project_id, id])`, ce qui permet à
  `DocumentQualification` d'avoir une FK composite vers `(project_id, processed_item_id)`.
- Les tables legacy `Source`, `RawData`, `WatchResult` coexistent.

---

## 2. Cycle documentaire actuel

```
[Plan de collecte]
      │  scheduler horaire / exécution manuelle
      ▼
[Connecteur]  RSS | WEB (cheerio) | PDF | API
      │  items normalisés
      ▼
[RawItem]  hash = sha256(contenu)  ← dédup PAR PROJET (local) / GLOBALE (prod)
      │
      ▼
[Processing]  nettoyage cheerio, langue, compteurs → ProcessedItem
      │
      ├──────────────► [ETL legacy]  Source → RawData → WatchResult
      │
      ▼
[AI Enrichment]  LLM + validation Zod → EnrichedItem
      │           preuves Evidence, versions EnrichedItemVersion
      │
      ▼
[Analyse]  QCV, insights, tendances, signaux faibles, anomalies
      │
      ▼
[Diffusion]  dashboard, alertes email, rapports HTML, graphe
```

**Étape manquante** : la **qualification** (`KEEP`/`REVIEW`/`EXCLUDE`) n'est pas
insérée entre `ProcessedItem` et l'enrichissement. Le moteur existe (P3.3), il n'est
jamais appelé.

**Étapes manuelles** : traitement, enrichissement, insights, qualification seraient
déclenchés par des endpoints distincts. Le scheduler ne fait que la collecte.

---

## 3. Isolation multi-tenant actuelle

| Besoin | Mécanisme constaté | Niveau de preuve |
|---|---|---|
| Plusieurs projets par utilisateur | `Project.owner_user_id` | code + données |
| Plusieurs projets par organisation | `Project.organisation_id` | code + données |
| Collaboration sur un projet | appartenance à l'organisation + rôle | service |
| Plusieurs organisations | `Organisation` + `MembreOrganisation` | données (5 orgs) |
| Isolation documentaire entre projets | `RawItem.project_id` + dédup scopée | **service + tests**, pas prod |
| Projet personnel sans organisation | `organisation_id = null` + `owner_user_id` | code |
| Rôles | `PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE`, `LECTEUR` | tests |
| Contrôle d'accès projet | `OrgAccessService.assertProjectRead/Write` | service |
| Isolation HTTP | guards JWT + contrôles de service | **non prouvé par tests e2e** |
| Isolation base | aucune RLS | absent |

**Nuance capitale** : un projet **personnel** n'a pas de table de membres ; il n'est
donc pas partageable entre utilisateurs. La collaboration multi-utilisateurs passe
**uniquement** par une organisation. C'est un choix implicite, pas documenté comme
tel — à confirmer (voir ADR-016 et décision ouverte).

**Conséquence** : on peut dire « multi-projets validé localement », « multi-tenant
validé au niveau service », mais **pas** « multi-tenant validé de bout en bout ».

---

## 4. Architecture cible

### 4.1 Principes

1. **Une seule source de vérité par donnée** (pas de double pipeline à terme).
2. **Isolation en profondeur** : service → HTTP → base (RLS).
3. **Pipeline explicite et reprenable** : chaque étape journalisée, idempotente.
4. **Stockage abstrait** : le code ne connaît pas le support (disque/objet).
5. **Traçabilité scientifique** : version de prompt, de config, de modèle, de corpus.
6. **Coût maîtrisé** : budget LLM par projet, files seulement si nécessaires.

### 4.2 Cible fonctionnelle

```
                        ┌──────────────────────────────┐
                        │  Frontend (React)            │
                        │  projets, revue, preuves,    │
                        │  insights, alertes, admin    │
                        └──────────────┬───────────────┘
                                       │ HTTPS / API
                        ┌──────────────▼───────────────┐
                        │  API NestJS                  │
                        │  Auth · Projets · Collecte   │
                        │  Qualification · Analyse     │
                        │  Diffusion · Admin           │
                        └───┬─────────┬─────────┬──────┘
                            │         │         │
              ┌─────────────▼──┐  ┌───▼─────┐  ┌▼──────────────┐
              │ Orchestrateur  │  │ Stockage│  │ LLM Provider  │
              │ PipelineRun    │  │ abstrait│  │ Ollama/Mistral│
              │ (étapes, reprise)│ │ disque/ │  │ /Groq + budget│
              └───────┬────────┘  │ objet   │  └───────────────┘
                      │           └─────────┘
        ┌─────────────▼─────────────────────────────┐
        │ PostgreSQL : données métier + RLS         │
        │ + files (Redis/BullMQ) si justifié        │
        └───────────────────────────────────────────┘
```

### 4.3 Cible du pipeline

```
Plan → Collecte → RawItem → Nettoyage → ProcessedItem
     → Qualification (KEEP/REVIEW/EXCLUDE, raisons, config_hash)
     → Enrichissement (faits, citations vérifiées, QCV)
     → Évaluation (CRAAP, bruit, importance, criticité P×I)
     → Signaux (croisement, syndication, tendances, anomalies)
     → Décision (insights sourcés, alertes, rapports, recommandations)
```

Chaque flèche devient une étape d'un `PipelineRun` avec statut, durée, erreur,
idempotence et possibilité de rejeu.

### 4.4 Cible d'isolation

| Couche | Mesure cible |
|---|---|
| Service | `assertProjectRead/Write` sur **tous** les endpoints projet |
| HTTP | suite e2e adversariale : A→B doit renvoyer 403/404 |
| Base | RLS PostgreSQL sur les tables portant `project_id`/`organisation_id` |
| Fichiers | URL signée ou route authentifiée, jamais de statique public |
| Journaux | aucune donnée d'un tenant dans les logs d'un autre |

---

## 5. Comparaisons technologiques

### 5.1 NestJS vs Python par catégorie

| Catégorie | Recommandation | Justification | Coût de changement |
|---|---|---|---|
| API, auth, projets, CRUD | **NestJS** | déjà en place, typé, testé | — |
| Collecte HTTP/RSS/PDF | **NestJS** | connecteurs existants | — |
| Playwright | **NestJS** (Node) | même runtime, `playwright` Node | faible |
| Nettoyage/normalisation | **NestJS** | `cheerio` suffit | — |
| NLP avancé (NER, embeddings, similarité sémantique) | **Python** si besoin | écosystème mature | moyen (service isolé) |
| ML / évaluation de modèles | **Python** | standard | moyen |
| Orchestration | **NestJS** | cohérence avec les jobs | — |

**Conclusion** : ne pas multiplier les stacks. Python seulement pour une brique
identifiée, derrière une interface (ex. HTTP ou file), avec benchmark.

### 5.2 Playwright vs connecteurs HTTP

| Critère | HTTP (`cheerio`, `rss-parser`) | Playwright |
|---|---|---|
| Vitesse | rapide | lent (navigateur) |
| Coût mémoire | faible | élevé |
| Sites statiques / RSS | excellent | surdimensionné |
| SPA / rendu JS | **échec** | adapté |
| Pagination / scroll | manuel | natif |
| Maintenance | sélecteurs | sélecteurs + navigateurs |
| Robustesse anti-bot | faible | meilleure (sans garantie) |

**Recommandation** : Playwright **additionnel**, sélectionnable par source, après
prototype et mesure. Aucun remplacement en masse.

### 5.3 Disque vs MinIO vs S3

| Critère | Disque + volume | MinIO auto-hébergé | S3 / compatible |
|---|---|---|---|
| Mise en œuvre | immédiate | moyenne | faible |
| Persistance | dépend du volume | forte | forte |
| Sauvegarde | à organiser | à organiser | native/managée |
| Multi-instance | non | oui | oui |
| Coût | inclus | serveur + stockage | variable |
| URLs signées | à coder | oui | oui |
| Chiffrement | disque | oui | oui |
| Exploitation | simple | à maintenir | déléguée |

**Recommandation** : volume persistant **maintenant** ; abstraction `StorageProvider` ;
objet seulement si multi-instance, volume important ou besoin de signatures.

### 5.4 Synchrone vs asynchrone

| Critère | Synchrone (actuel) | File (Redis/BullMQ) |
|---|---|---|
| Simplicité | forte | moyenne |
| Reprise sur erreur | manuelle | native (retry/backoff) |
| Charge longue (LLM) | bloque la requête | décorrélée |
| Observabilité | logs | tableaux de bord de file |
| Infrastructure | aucune | Redis à exploiter |

**Recommandation** : orchestrateur + `PipelineRun` d'abord ; file ensuite si la
charge ou la reprise l'exigent. Ne pas ajouter Redis « pour faire moderne ».

### 5.5 PostgreSQL seul vs PostgreSQL + Redis

| Besoin | PostgreSQL seul | + Redis |
|---|---|---|
| Données métier | ✅ | ✅ |
| Verrous / idempotence | ✅ (transactions, contraintes) | ✅ |
| File de jobs | possible (table + polling) | ✅ natif |
| Cache | possible | ✅ |
| Complexité | faible | moyenne |

**Recommandation** : PostgreSQL seul tant que la file n'est pas justifiée. Une table
de jobs bien conçue couvre le besoin initial.

---

## 6. Risques d'architecture actuels

| # | Risque | Impact | Mitigation |
|---|---|---|---|
| R1 | Worktree non commité (93 fichiers) | perte totale du travail | T-0.7 |
| R2 | Aucune sauvegarde production exploitable | migration irréversible | T-0.6 |
| R3 | Uploads dans le conteneur, sans volume | perte de documents | T-0.9, T-3.2 |
| R4 | `/uploads` public non authentifié | fuite documentaire | T-3.5 |
| R5 | Jetons en `localStorage` | vol de session par XSS | T-2.2, T-2.3 |
| R6 | Dédup globale encore active en prod | perte silencieuse continue | T-0.3 |
| R7 | Qualification non branchée | décisions non appliquées | T-5.7, T-5.11 |
| R8 | Pas de tests e2e multi-tenant | isolation non prouvée | T-0.5 |
| R9 | Double pipeline legacy/moderne | incohérences | T-9.6 |
| R10 | Pas de CI/CD | régressions non détectées | T-9.2 |

---

## 7. Ce qui ne change pas

- La hiérarchie métier `projet → objectifs → axes → hypothèses → questions/plans`.
- La séparation des indicateurs (pertinence, fiabilité, crédibilité, criticité, bruit).
- Le principe « le LLM propose, le backend vérifie, l'analyste valide ».
- Le stockage PostgreSQL pour les données métier.
- Les fournisseurs LLM existants (Ollama, Mistral, Groq) et leur ordre de priorité.
- L'absence de dépendance à un pays, un secteur ou un concurrent nommé.

---

## 8. Renvois

- Plan et tâches : `ROADMAP_GLOBALE_VEILLEAI.md`
- Suivi : `ETAT_AVANCEMENT_VEILLEAI.md`
- Décisions : `DECISIONS_ARCHITECTURE_VEILLEAI.md`
- Fonctionnel détaillé : `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`
- Technique de l'analyse : `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
