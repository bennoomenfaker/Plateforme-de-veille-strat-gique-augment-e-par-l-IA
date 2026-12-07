# Audit de généricité, multi-projets et multi-tenant — VeilleAI

> **Date** : 2026-12-05
> **Type** : audit technique en **lecture seule**. Aucun fichier applicatif, aucun schéma
> Prisma, aucune migration, aucune donnée, aucun prompt n'a été modifié. Aucun commit/push.
> **Méthode** : lecture du code backend/frontend, du schéma Prisma, des controllers, des
> services et des tests. Chaque constat est rattaché à un fichier/une fonction réels.
> **Statuts** : `CONFIRMÉE` (fonctionnel et vérifié), `PARTIELLE`, `ABSENTE`.

---

## 1. Résumé exécutif

**Verdict court : OUI pour le modèle de données, NON pour l'isolation en l'état.**

VeilleAI est **déjà** une application **multi-projets** et **multi-organisations** sur le
plan du modèle de données : `Organisation`, `MembreOrganisation`, `Project.organisation_id`,
et la quasi-totalité des tables métier portent un `project_id`. Les prompts LLM sont
génériques et reçoivent le contexte du projet actif. **Aucun secteur, pays, concurrent ou
client n'est imposé par le code applicatif** (hors une liste de pays dans le matcher
géographique de qualification, dormant).

En revanche, l'**isolation multi-tenant au niveau API est incomplète et non fiable** :
plusieurs familles d'endpoints (`analyse`, `ai-enrichment`, `evidence`, `insight-engine`,
`processing`, `sources`, `etl`, `source-registry`, `folders`, `alertes`) **n'appellent pas**
`OrgAccessService` et acceptent un `projectId` (ou un `id` de ressource) arbitraire. Un
utilisateur authentifié du tenant A peut donc **lire, déclencher ou modifier** des données
du tenant B en connaissant/ devinant un identifiant. S'y ajoutent une **déduplication
globale** (`RawItem.hash @unique`) qui traverse les projets, et un **JWT incohérent**
(signature avec `JWT_SECRET`, vérification avec un secret codé en dur).

**Réponse à la question finale** : VeilleAI **peut** devenir une plateforme SaaS générique
multi-tenant — l'architecture de données le permet — **mais ne l'est pas encore de façon
sûre**. Il manque principalement (P0) : l'application systématique du contrôle d'accès projet
sur tous les endpoints, un JWT unique et obligatoire, et le scoping de la déduplication.

---

## 2. État réel de la généricité

| Capacité | Statut | Preuve |
|---|---|---|
| Créer un projet sans modifier le code | **CONFIRMÉE** | `POST /projects` (`projects.controller.ts:24`), `ProjectsService.createProject` |
| Problématique / description / type de veille | **CONFIRMÉE** | `Project.problematique`, `Project.monitoring_type` (22 valeurs) |
| Objectifs / axes / hypothèses / questions | **CONFIRMÉE** | `ProjectObjective`, `ProjectAxis`, `ProjectHypothesis`, `CollectionPlan.question` |
| Périmètres géographiques / sectoriels libres | **CONFIRMÉE** | `ProjectPerimeter.type = GEOGRAPHIC \| SECTORAL`, `value` libre |
| Sources et fréquences par projet | **CONFIRMÉE** | `CollectionPlanSource`, `CollectionPlan.frequency` |
| Règles de qualification par projet | **PARTIELLE** | `ProjectKeyword`, `Competitor`, `qualification_config` existent mais le moteur n'est pas branché |
| Seuils d'analyse par projet | **PARTIELLE** | `Project.qcv_config` oui ; seuils tendance/signal/anomalie/alerte en dur |
| Prompts indépendants du domaine | **CONFIRMÉE** | `enrichment.prompt.ts` reçoit `question`, `hypothesis`, `perimeters` ; `ai-copilot` reçoit le contexte projet |
| Aucun secteur/pays/client imposé | **PARTIELLE** | Aucun en base/logique, mais `geo-matcher.ts` liste 24 pays (dormant) |

**Conclusion** : la généricité **fonctionnelle** est réelle. La seule dépendance métier
codée en dur est la liste de pays du matcher de qualification (module non branché), plus des
données de seed tunisiennes.

---

## 3. État réel du multi-projets

**CONFIRMÉE.** Un utilisateur peut créer N projets indépendants.

- `ProjectsService.createProject` (`backend/src/projects/projects.service.ts:31`) crée un
  projet avec `owner_user_id` et, si l'utilisateur a une organisation, `organisation_id`.
- Chaque projet porte ses `perimeters`, `objectives → axes → hypotheses → collection_plans`,
  `stakeholders`, `qcv_config`.
- Les tables d'analyse filtrent par `project_id` : `RawItem`, `ProcessedItem`,
  `EnrichedItem`, `Evidence`, `HypothesisEvaluation`, `WeakSignal`, `TrendPoint`, `Insight`.
- Les endpoints protégés (`projects`, `objectives`, `axes`, `hypotheses`, `perimeters`,
  `stakeholders`, `collection-plans`, `reports`, `upload`) vérifient l'appartenance.

**Limites multi-projets :**
1. `createProject` rattache automatiquement le projet à la **première** organisation trouvée
   (`findFirst`), pas à une organisation choisie — ambigu pour un utilisateur multi-orgs.
2. `getArchivedProjects` ne liste que `owner_user_id = userId` : les projets d'organisation
   archivés sont invisibles pour les autres membres.
3. La déduplication `RawItem.hash @unique` est **globale**, pas par projet (voir §8 et §10).

---

## 4. État réel du multi-tenant

### 4.1 Modèle de données : présent

| Élément | Statut | Preuve |
|---|---|---|
| `Organisation` | **CONFIRMÉE** | `schema.prisma:113` |
| `MembreOrganisation` (rôle, statut) | **CONFIRMÉE** | `schema.prisma:129` |
| `Project.organisation_id` | **CONFIRMÉE** (nullable) | `schema.prisma:188` |
| `Folder.organisation_id` | **CONFIRMÉE** (nullable) | `schema.prisma:147` |
| Projet individuel (`owner_user_id`) | **CONFIRMÉE** | `schema.prisma:190` |
| Rôles `PROPRIETAIRE/MANAGER/EQUIPE_VEILLE/LECTEUR` | **CONFIRMÉE** | enum `OrgRole` |

### 4.2 Isolation applicative : **PARTIELLE et hétérogène**

`OrgAccessService` (`backend/src/common/org-access.service.ts`) implémente correctement :
- `getProjectWithAccess` : owner direct **ou** membre `ACTIF` de l'organisation du projet ;
- `assertProjectRead` / `assertProjectWrite` (écriture réservée à `PROPRIETAIRE`, `MANAGER`,
  `EQUIPE_VEILLE`) ;
- `assertOrgOwner`, `getOrgMemberRole`.

Mais **seuls certains modules l'utilisent** (voir la matrice §10). Les autres se contentent
de `JwtAuthGuard`, qui prouve seulement que l'utilisateur est connecté, **pas** qu'il a le
droit d'accéder à la ressource.

### 4.3 Absence de garde globale

`app.module.ts` n'enregistre **aucun** `APP_GUARD` d'autorisation projet. Chaque controller
doit donc penser à vérifier — ce qui n'est pas fait partout.

### 4.4 Conséquences multi-tenant

- Un utilisateur de l'organisation A peut appeler `GET /analyse/dashboard/:projetB`,
  `GET /projects/:projetB/evidence`, `POST /projects/:projetB/enrich`,
  `GET /insight-engine/insights/:projetB`, etc., avec l'id du projet B, et obtenir les
  données de B (IDOR / fuite inter-tenant).
- `GET /sources/project/:projetB`, `POST /sources`, `DELETE /sources/:id` ne vérifient rien.
- `GET /source-registry/projects/:projetB/override/:domain` expose les overrides de B.
- `PUT /source-registry` (registre global) est ouvert à tout utilisateur authentifié.

**Verdict multi-tenant : ABSENT au niveau garantie ; PARTIEL au niveau implémentation.**

---

## 5. Dépendances à la Tunisie

| Emplacement | Nature | Gravité | Statut |
|---|---|---|---|
| `backend/src/qualification/geo-matcher.ts:33-58` | Liste `KNOWN_COUNTRY_TERMS` : 24 pays dont `tunisie`, `algerie`, `maroc`, `france` | **Moyenne** — comportement runtime du matcher géo (module dormant) | PARTIELLE |
| `backend/scripts/seed-source-registry.js:22-68` | Sources de démonstration tunisiennes (`leaders.com.tn`, `legislation.tn`, `ins.tn`, `leconomistemaghrebin.com`) | **Faible** — données de seed | Donnée de démo |
| `backend/src/common/text-normalize.ts:7` | Commentaire mentionnant `hôtellerie`, `algérie` | **Nulle** — commentaire | Sans effet |
| Tests `backend/src/qualification/__tests__/*` | Fixtures `Tunisie`, `Maroc` | **Nulle** — tests | Fixture |

**Aucune autre référence pays/secteur** dans `backend/src` ou `frontend/src` hors
tests/docs (vérifié par `grep -rniE "tunisie|maroc|algerie|..."`).

**Conséquence** : la collecte, l'analyse, les prompts et les dashboards ne sont **pas**
limités à la Tunisie. La seule limite réelle est que `OUT_OF_SCOPE` n'est prononcé que pour
les 24 pays de la liste ; tout autre pays renvoie `UNKNOWN` (neutre), ce qui **n'empêche pas**
de collecter/analyser mais **dégrade** la qualification géographique.

---

## 6. Dépendances à Booking et au tourisme

| Emplacement | Nature | Gravité |
|---|---|---|
| Tests `07-competitors-scores.spec.ts` (`Booking.com`, `Expedia`) | Fixtures | Nulle |
| Docs (`README`, `docs/*`) | Exemples de démonstration | Nulle |
| `backend/src` / `frontend/src` hors tests | **Aucune occurrence** | — |

**Verdict : ABSENTE dans le code de production.** Booking, Expedia, Traveltodo et le
tourisme n'apparaissent que comme données de test/documentation. Le moteur de qualification
traite les concurrents comme des données de projet (`Competitor`), pas comme des constantes.

---

## 7. Dépendances à d'autres secteurs ou cas d'usage

| Élément | Statut | Preuve |
|---|---|---|
| Secteurs prédéfinis en base | **ABSENTE** | `ProjectPerimeter.value` est une chaîne libre ; aucun enum de secteur |
| Concurrents codés en dur | **ABSENTE** | `Competitor` par projet |
| Mots-clés imposés | **ABSENTE** | `ProjectKeyword` / `CollectionPlanKeyword` par projet |
| Règles de qualification sectorielles | **ABSENTE** | moteur générique REQUIRED/CONTEXT/EXCLUDED |
| Prompts supposant un domaine | **ABSENTE** | prompts paramétrés par `question/hypothesis/perimeters` |
| Dashboards supposant un cas d'usage | **ABSENTE** | agrégations par `project_id`, pas de branche métier |
| Seuils non configurables | **PARTIELLE** | alertes 0.8/0.6, tendances ±20 %, signaux 0.3, anomalies 1.5/0.2/3, seuils QCV 0.4/0.1/−0.4 |
| Liste de pays fixe | **PARTIELLE** | `geo-matcher.ts` |

---

## 8. Audit du moteur de collecte et d'analyse

| Fonctionnalité | Statut | Généricité | Preuve / limite |
|---|---|---|---|
| Collecte RSS | **CONFIRMÉE** | Oui | `connectors/rss.service.ts` |
| Collecte Web / scraping | **CONFIRMÉE** | Oui | `connectors/web.service.ts` (extraction fragile) |
| Import fichiers (PDF) | **CONFIRMÉE** | Oui | `upload.service.ts`, `pdf-scraper.service.ts` ; **pas d'OCR** |
| Collecte via API | **PARTIELLE** | Oui | type `API` déclaré ; pas de connecteur API générique dédié |
| Fréquence par plan | **CONFIRMÉE** | Oui | `CollectionPlan.frequency`, `SchedulerService` |
| Déduplication | **PARTIELLE** | **Non scopée** | `RawItem.hash @unique` global ; upload `findUnique({hash})` traverse les projets |
| Normalisation | **CONFIRMÉE** | Oui | `processing.service.ts`, `common/text-normalize.ts` |
| Filtrage / réduction du bruit | **PARTIELLE** | Oui (mots-clés) | `keyword-filter.ts` ; pas de métrique bruit |
| Classification / qualification | **PARTIELLE** | Oui | moteur P3.3 non branché |
| Évaluation des sources | **CONFIRMÉE** | Oui | `SourceRegistry` + `ProjectSourceOverride` |
| Signaux faibles | **CONFIRMÉE** (buggée) | Oui | `weak-signal.service.ts` ; bugs `entityType`, `itemIds`, historique |
| Tendances | **CONFIRMÉE** | Oui | `trend-detection.service.ts` |
| Opportunités / menaces / risques | **ABSENTE** | — | pas de modèle `Risk` ; `hypothesis_impact` ≠ risque |
| Évaluation des hypothèses | **CONFIRMÉE** | Oui | `HypothesisEvaluation` |
| QCV | **CONFIRMÉE** | Oui | `qcv-status.ts` |
| Recommandations | **PARTIELLE** | Oui | insights/rapport, pas de moteur de recommandation dédié |
| Rapports | **CONFIRMÉE** | Oui | `reports.service.ts` |

**Isolation des traitements asynchrones** :
- Le cron (`SchedulerService.handleCron`) itère **tous** les plans de **toutes** les
  organisations, mais résout le `project` de chaque plan et transmet l'`ownerId` du projet à
  `runCollectionPlan`, qui appelle `assertProjectWrite(project.id, userId)`. Le contexte
  projet est donc **conservé**.
- En revanche, `handleCron` est un job système : il est normal qu'il traverse les tenants.
- Risque : `getProjectUserId` / owner introuvable → plan ignoré (pas de fuite, mais plan non
  exécuté).

---

## 9. Audit des prompts et des agents IA

| Point | Statut | Preuve |
|---|---|---|
| Enrichissement utilise le contexte du projet actif | **CONFIRMÉE** | `buildEnrichmentPrompt({question, hypothesis, perimeters, content, title})` ; appelé par projet |
| Aucun domaine imposé dans le prompt | **CONFIRMÉE** | prompt générique (`enrichment.prompt.ts`) |
| Copilote utilise le contexte projet | **CONFIRMÉE** | `ai-copilot.controller.ts:209-219` injecte `nom/description/problématique/monitoring_type/objectives/axes/hypotheses/questions` |
| Séparation des contextes entre projets | **CONFIRMÉE** sur le contenu | chaque appel est mono-projet |
| Validation de la sortie LLM | **ABSENTE** | pas de zod/ajv ; `JSON.parse` + défauts silencieux |
| Fuite de contexte entre projets | **ABSENTE** | pas de cache/RAG partagé |
| Langues multiples | **PARTIELLE** | prompts en français ; aucune contrainte de langue en sortie |

**Risque principal** : ce n'est pas le mélange de contextes, c'est l'**absence de contrôle
d'accès** aux endpoints qui déclenchent l'IA (`/projects/:id/enrich`) — un utilisateur peut
enrichir le projet d'un autre tenant.

---

## 10. Audit des permissions et de l'isolation des données

### 10.1 Matrice endpoint → protection réelle

Légende : ✅ vérifie l'appartenance projet/org ; ⚠️ partiel ; ❌ aucun contrôle (JWT seul).

| Controller / route | Contrôle | Statut |
|---|---|---|
| `projects` (CRUD, archive, duplicate, export) | `OrgAccessService` | ✅ |
| `objectives`, `axes`, `hypotheses`, `perimeters`, `stakeholders` | `checkProjectAccess`/`checkAxisAccess` | ✅ |
| `collection-plans` | `OrgAccessService` | ✅ |
| `collection-engine` (`run`) | `OrgAccessService` | ✅ |
| `reports` | `assertProjectRead` | ✅ |
| `upload` | `assertPlanAccess` (owner/membre) | ✅ |
| `organisations` | `getOrgMemberRole`/`assertOrgOwner` | ✅ |
| `admin` | `SuperAdminGuard` | ✅ |
| `folders` (list) | filtre user/org | ✅ |
| `folders` (get by id) | **aucun** | ❌ IDOR |
| `folders` (create) | `organisation_id` accepté sans vérifier l'appartenance | ⚠️ |
| `folders` (update/delete) | `owner_user_id === userId` uniquement (dossiers d'org inéditables) | ⚠️ |
| `alertes` (mes alertes, read/delete) | filtre `userId` | ✅ (par utilisateur) |
| `alertes` (`POST /`, `POST /check`) | pas de contrôle projet ; `check` global | ⚠️ |
| `analyse` (`user-dashboard`) | `getUserProjectIds(userId)` | ✅ |
| `analyse` (`dashboard/:id`, `stats/:id`, `results/:id`, `project/:id`) | **aucun `userId`** | ❌ |
| `ai-enrichment` (toutes les routes projet) | **aucun `userId`** | ❌ |
| `evidence` (`list`, `summary`) | **aucun `userId`** | ❌ |
| `insight-engine` (toutes) | **aucun `userId`** | ❌ |
| `processing` (toutes, dont `GET /processed-items/:id`) | **aucun `userId`** | ❌ |
| `sources` (create/list/delete) | **aucun `userId`** | ❌ |
| `etl` (legacy) | **aucun `userId`** | ❌ |
| `source-registry` (global list/upsert) | JWT seul | ❌ |
| `source-registry` (override projet) | **aucun `userId`** | ❌ |
| `ai-copilot` (suggest/refine/project) | JWT seul (pas d'accès données) | ✅ (sans objet) |

### 10.2 Risques identifiés

| Risque | Où | Gravité |
|---|---|---|
| **IDOR lecture** | `analyse`, `evidence`, `insight-engine`, `processing`, `sources` | **P0** |
| **IDOR écriture/déclenchement** | `ai-enrichment` (enrich/retry), `insight-engine` (generate/detect) | **P0** |
| **Fuite via déduplication** | `RawItem.hash @unique` + `upload.findUnique({hash})` renvoie l'id d'un item d'un autre projet | **P0** |
| **JWT incohérent** | signature `process.env.JWT_SECRET` (AuthModule) vs vérification `'SECRET_KEY_SUPER_FORTE'` (`jwt.strategy.ts`) | **P0** |
| **Registre global modifiable** | `PUT /source-registry` par tout utilisateur | **P1** |
| **Dossier d'org lisible par tout authentifié** | `GET /folders/:id` | **P1** |
| **Alertes créées sur un projet arbitraire** | `POST /alertes` | **P2** |
| **Logs d'activité non tenant-scopés** | `UserActivityLog` sans `project_id`/`organisation_id` | **P2** |
| **Isolation frontend insuffisante** | le front masque des routes, mais le backend ne vérifie pas | **P0** (le backend doit décider) |

### 10.3 Contrôles absents au niveau base

- Pas de Row-Level Security PostgreSQL.
- Pas de `tenant_id` dénormalisé sur les tables enfants : l'isolation repose sur des jointures
  (`CollectionPlan → ProjectHypothesis → ProjectAxis → ProjectObjective → Project`).
- `MembreOrganisation` n'a pas de contrainte `@@unique([organisation_id, user_id])` : doublons
  de membership possibles.

---

## 11. Audit du schéma Prisma

| Vérification | Résultat | Preuve |
|---|---|---|
| Modèle `Organisation` / tenant | **CONFIRMÉE** | `schema.prisma:113` |
| Projet rattaché à une organisation | **PARTIELLE** — `organisation_id` **nullable** (projets individuels) | `schema.prisma:188` |
| Utilisateur multi-tenant | **CONFIRMÉE** — `MembreOrganisation[]` | `schema.prisma:103` |
| Tables métier avec `project_id` | **CONFIRMÉE** pour la plupart | `RawItem`, `ProcessedItem`, `Evidence`, `EnrichedItem`, `HypothesisEvaluation`, `WeakSignal`, `TrendPoint`, `Insight`, `ProjectKeyword`, `Competitor`, `DocumentQualification` |
| Tables **sans** `project_id` | ⚠️ `CollectionPlan`, `CollectionPlanSource`, `CollectionPlanKeyword`, `CollectionJob` — dérivent via `hypothesis` | `schema.prisma:279-336` |
| `Source`, `RawData`, `WatchResult` | ⚠️ `projectId` en camelCase (legacy) | `schema.prisma:348-388` |
| `Alert` | ✅ `projectId` + `userId` | `schema.prisma:433` |
| `Report` | ✅ `projectId` | `schema.prisma:444` |
| `UserActivityLog` | ❌ ni `project_id` ni `organisation_id` | `schema.prisma:423` |
| `SourceRegistry` | ⚠️ global (partagé entre tenants) ; override par projet | `schema.prisma:715` |
| Unicité correcte | ⚠️ `RawItem.hash @unique` **global** ; pas d'unicité `MembreOrganisation` | `schema.prisma:485`, `129` |
| Index par tenant/projet | **PARTIELLE** — index `project_id` présents sur les tables métier ; pas d'index `organisation_id` systématique | `schema.prisma` |
| Suppression sécurisée | ⚠️ `onDelete: Cascade` sur enfants ; `Project` en soft delete (`is_deleted`) ; pas de cascade organisation → projets | multiples |
| Tables non rattachées | `UserActivityLog` (voir ci-dessus) | — |

**Conclusion schéma** : la base **supporte** le multi-tenant applicatif, mais **ne l'impose
pas** (nullable, pas de RLS, pas de `tenant_id` enfant, unicité globale du hash). Aucune
modification de schéma n'est proposée sans étude d'impact (interdite dans cette mission).

---

## 12. Tableau des problèmes classés par priorité

### P0 — bloquants sécurité / isolation

| # | Problème | Preuve | Correction recommandée |
|---|---|---|---|
| P0-1 | JWT signé avec `JWT_SECRET` mais vérifié avec un secret codé en dur | `auth/auth.module.ts:14`, `auth/jwt.strategy.ts:11` | Source unique obligatoire, échec au démarrage si absent |
| P0-2 | `analyse` : 4 routes projet sans contrôle d'accès | `analyse/analyse.controller.ts` | `userId` + `assertProjectRead` |
| P0-3 | `ai-enrichment` : toutes les routes projet sans contrôle | `ai-enrichment/ai-enrichment.controller.ts` | `userId` + `assertProjectRead/Write` |
| P0-4 | `evidence` : list/summary sans contrôle | `evidence/evidence.controller.ts` | `assertProjectRead` |
| P0-5 | `insight-engine` : toutes les routes sans contrôle | `insight-engine/insight-engine.controller.ts` | `assertProjectRead/Write` |
| P0-6 | `processing` : routes + `GET /processed-items/:id` sans contrôle | `processing/processing.controller.ts` | `assertProjectRead` + scoper `getById` |
| P0-7 | `sources` : create/list/delete sans contrôle | `sources/sources.controller.ts` | `assertProjectRead/Write` |
| P0-8 | Déduplication globale `RawItem.hash` | `schema.prisma:485`, `upload.service.ts:54` | Scoper par projet (migration à valider) ou vérifier l'appartenance avant retour |
| P0-9 | `etl` legacy sans contrôle | `etl/etl.controller.ts` | Protéger ou désactiver |
| P0-10 | `source-registry` override projet sans contrôle | `source-registry.controller.ts` | `assertProjectRead/Write` |

### P1 — structurants

| # | Problème | Preuve |
|---|---|---|
| P1-1 | `PUT /source-registry` global ouvert à tout utilisateur | `source-registry.controller.ts` |
| P1-2 | `GET /folders/:id` IDOR | `folders.service.ts:39` |
| P1-3 | `createFolder` accepte une organisation arbitraire | `folders.service.ts:12` |
| P1-4 | Qualification non branchée | `qualification.module.ts` |
| P1-5 | Liste de pays codée en dur | `geo-matcher.ts:33` |
| P1-6 | Bugs signaux faibles | `weak-signal.service.ts` |
| P1-7 | Pas de validation de schéma LLM | `ai-enrichment.service.ts` |

### P2 — importants

| # | Problème | Preuve |
|---|---|---|
| P2-1 | `createProject` rattache à la 1ʳᵉ organisation trouvée | `projects.service.ts:41` |
| P2-2 | `getArchivedProjects` owner-only | `projects.service.ts:356` |
| P2-3 | `POST /alertes` accepte un `projectId` arbitraire | `alertes.service.ts:150` |
| P2-4 | `POST /alertes/check` global | `alertes.controller.ts:21` |
| P2-5 | `UserActivityLog` non tenant-scopé | `schema.prisma:423` |
| P2-6 | `CollectionPlan*` sans `project_id` | `schema.prisma:279` |
| P2-7 | `SourceRegistry` global partagé | `schema.prisma:715` |

### P3 — améliorations

| # | Problème |
|---|---|
| P3-1 | `MembreOrganisation` sans unicité `(organisation_id, user_id)` |
| P3-2 | Aucun index `organisation_id` systématique |
| P3-3 | `Source/RawData/WatchResult` en camelCase (legacy) |
| P3-4 | Pas de RLS PostgreSQL |

---

## 13. Architecture cible recommandée

```
Organisation (tenant)
  ├─ MembreOrganisation (rôle, statut)   ← unicité (organisation_id, user_id)
  └─ Project (organisation_id NOT NULL pour projets d'org)
        ├─ périmètres / objectifs / axes / hypothèses / plans
        └─ données métier (toutes avec project_id)

Contrôle d'accès :
  JwtAuthGuard (authentification)
    + ProjectAccessGuard / OrgAccessService (autorisation)
    + (option) APP_GUARD global par défaut, routes publiques explicitement marquées

Isolation :
  - Aucun endpoint projet sans assertProjectRead/Write
  - Déduplication scopée (project_id, hash)
  - Registre global en lecture pour tous, écriture réservée admin
  - RLS PostgreSQL en défense en profondeur (phase ultérieure)
```

Principes : **deny by default**, contrôle dans le **backend** (jamais seulement dans le
frontend), contexte projet transmis à tous les traitements (y compris asynchrones),
identifiants de déduplication/cache **scopés par tenant**.

---

## 14. Plan de correction progressif

| Étape | Contenu | Dépendances | Risque |
|---|---|---|---|
| **0.1** | JWT : secret unique obligatoire (`getJwtSecret()`), échec au démarrage | — | faible |
| **0.2** | Validation de schéma de la sortie LLM (types, plages, enums) | — | moyen (données existantes) |
| **0.3** | Contrôle d'accès : `analyse`, `ai-enrichment`, `evidence`, `insight-engine` | 0.1 | moyen |
| **0.4** | Contrôle d'accès : `processing`, `sources`, `source-registry`, `folders`, `alertes`, `etl` | 0.3 | moyen |
| **0.5** | Déduplication scopée + tests de non-régression | 0.3 | **migration à valider** |
| **1** | Brancher le moteur de qualification (P3.4) | 0.4 | moyen |
| **2** | Externaliser la liste de pays | 1 | faible |
| **3** | Corpus annoté + précision/rappel/bruit | 1 | élevé |
| **4** | Criticité P×I, crédibilité contenu | 1 | moyen |

Toute étape nécessitant une migration (0.5, P2-6) doit être **arrêtée et soumise à
autorisation**.

---

## 15. Tests de non-régression à ajouter

### 15.1 Isolation (priorité P0)

1. **Projet A → Projet B (lecture)** : un utilisateur du tenant A appelle chaque `GET`
   projet de B → `403` (ou `404`).
2. **Projet A → Projet B (écriture)** : `POST enrich`, `POST generate`, `POST detect`,
   `POST /sources`, `DELETE /sources/:id`, `PUT override` → `403`.
3. **Accès direct par ID** : `GET /processed-items/:id`, `GET /folders/:id`,
   `GET /insight-engine/insights/:id/...` d'un autre tenant → `403`/`404`.
4. **Déduplication** : uploader le même PDF dans deux projets → deux `RawItem` distincts
   (ou refus explicite sans révéler l'id de l'autre projet).
5. **Rôle LECTEUR** : tentative d'écriture → `403`.
6. **Utilisateur non membre** : projet d'organisation → `403`.
7. **JWT** : démarrage sans `JWT_SECRET` → échec explicite ; token signé avec un autre secret
   → `401`.

### 15.2 Généricité (P1)

8. Créer trois projets (bancaire Tunisie, IA mondiale, tourisme Maroc) → données, sources,
   analyses et QCV **séparés**.
9. Créer un projet sur un secteur absent des démos (ex. « veille spatiale ») → cycle complet
   sans modification de code.
10. Créer un projet multi-pays européen et un projet asiatique → collecte et analyse OK ;
    qualification géographique non limitée à la Tunisie (après externalisation de la liste).
11. Deux tenants avec plusieurs projets/utilisateurs → aucun accès croisé (matrice ci-dessus).

### 15.3 Non-régression fonctionnelle

12. `npx tsc --noEmit`, `npm run build`, `npx jest` (hors échec préexistant `scheduler`).
13. QCV, preuves, tendances, signaux → résultats inchangés sur le projet existant.

---

## 16. Réponse explicite à la question finale

> « Est-ce que VeilleAI peut devenir une plateforme SaaS générique de veille stratégique,
> capable d'accueillir plusieurs organisations clientes, chacune pouvant créer un nombre
> indépendant de projets dans n'importe quel secteur, pays ou domaine, sans modification du
> code source et sans risque de mélange ou de fuite des données ? »

**Oui pour la capacité fonctionnelle, non pour la garantie d'isolation en l'état.**

- **Généricité** : `CONFIRMÉE`. Aucun secteur/pays/client n'est imposé par le code ; les
  prompts sont paramétrés par le projet ; la création de projets ne nécessite pas de code.
  Seule réserve : la liste de pays du matcher géographique (dormant) et les données de seed.
- **Multi-projets** : `CONFIRMÉE`.
- **Multi-tenant (données)** : `CONFIRMÉE` (Organisation, membres, `project_id`).
- **Multi-tenant (isolation API)** : `PARTIELLE` → **non sûre aujourd'hui**. Au moins 9
  familles d'endpoints n'appliquent pas le contrôle d'accès projet ; la déduplication est
  globale ; le JWT est incohérent ; aucun garde global n'est enregistré.

**Donc** : VeilleAI **peut** devenir ce SaaS, mais **uniquement après** la Phase 0
(correction P0) et les tests d'isolation associés. Tant que ces corrections ne sont pas
faites, il existe un **risque réel de fuite inter-projets et inter-tenants** par IDOR.

---

## 17. Renvois

- `docs/FONCTIONNEL_VEILLEAI.md`
- `docs/METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- `docs/FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- `docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`
- `docs/ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
