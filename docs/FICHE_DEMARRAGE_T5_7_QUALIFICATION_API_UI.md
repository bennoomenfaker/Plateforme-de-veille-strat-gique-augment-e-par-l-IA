# Fiche de démarrage — T-5.7 « API + UI de qualification »

> **Date** : 2026-12-08 (fiche) — **implémentée le 2026-12-09**
> **Statut** : **`T-5.7` `DONE` (local)** depuis le 2026-12-09. La fiche reste la
> référence de cadrage ; le code livré est décrit dans
> `ETAT_AVANCEMENT_VEILLEAI.md` §7. Aucune migration, aucune modification de
> production.
> **But** : permettre à un agent (Kilo Code / Freebuff) de démarrer T-5.7 sans
> ré-auditer le module ni prendre de décision non validée.
> **Documents liés** : `ROADMAP_GLOBALE_VEILLEAI.md` (CH-5, jalon J5),
> `ETAT_AVANCEMENT_VEILLEAI.md` (T-5.6 et T-5.7 `DONE (local)`),
> `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md` §1.3,
> `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §2–§3,
> `DECISIONS_ARCHITECTURE_VEILLEAI.md` (ADR-013).

---

## 0. Pourquoi T-5.7 et pas autre chose

Ordre de travail retenu : **T-0.10 → T-0.6 → T-0.3 → T-5.7 → T-5.11 → T-5.12**.

- T-0.10 est `DONE` (décision A, exécution `NO-GO`).
- T-0.6 reste `PARTIAL` : il exige le dump **de production**, la restauration de
  ce dump et une copie hors machine → **autorisation humaine + accès prod**.
- T-0.3 et T-0.9 sont des opérations **production** (`BLOCKED`).
- **T-5.7 est la première tâche de la file réalisable intégralement en local**,
  sans migration (la table `DocumentQualification` existe déjà dans la base
  locale via `20261204170000_p3_qualification_schema`).

Justification documentaire :

| Source | Constat |
|---|---|
| `ETAT_AVANCEMENT_VEILLEAI.md` T-5.6 | Moteur `DONE` (9 suites / 28 tests) |
| `ETAT_AVANCEMENT_VEILLEAI.md` T-5.7 | `TODO` — « Aucun controller `qualification` ; aucun écran » |
| `ROADMAP_GLOBALE_VEILLEAI.md` CH-5 | « le moteur existe, il n'est pas exploitable » ; jalon **J5** |
| `AUDIT_FONCTIONNALITES…` §1.3 | « Endpoint / UI de qualification : ❌ Absent — P1 » |
| `ARCHITECTURE_TECHNIQUE…` §2 | `QualificationModule` importé par `AppModule`, **aucune route** |

**Hors périmètre de T-5.7** : brancher le moteur dans la collecte/processing
(c'est **T-5.11**, étape distincte), externaliser les pays (**T-5.12**), CRAAP
(T-5.8), bruit (T-6.2), toute migration et tout déploiement.

---

## 1. Objectif métier

Rendre la qualification **exploitable par un analyste** : voir, pour chaque
document traité, la décision `KEEP` / `REVIEW` / `EXCLUDE`, ses **raisons
traçables**, les termes/périmètres/concurrents trouvés, puis pouvoir **relancer**
une qualification (manuellement, après changement de configuration) sans jamais
écraser l'historique.

Valeur produit : c'est le premier écran qui sépare le **bruit** du **pertinent**
et qui rend la promesse « plateforme de veille stratégique » crédible. Aujourd'hui
le module calcule mais ne restitue rien.

---

## 2. Problème fonctionnel à résoudre

| # | Problème constaté | Preuve |
|---|---|---|
| 1 | `QualificationService` n'est appelé par **aucun** service/controller | `grep -rn "QualificationService" backend/src` → seulement `qualification/` |
| 2 | Aucune route HTTP `qualification` | `qualification.module.ts` : ni `controllers`, ni `imports` |
| 3 | `DocumentQualification` n'est jamais écrit hors tests | table à 0 ligne en local |
| 4 | Aucun écran frontend | `grep -rn "qualification" frontend/src` → 0 résultat |
| 5 | La config (`ProjectKeyword`, `ProjectPerimeter`, `Competitor`) est éditable ailleurs mais son **effet** est invisible | pas de restitution |
| 6 | Une re-qualification après changement de config n'a **aucun point d'entrée** | `qualifyDocument(..., 'MANUAL')` jamais exposé |

---

## 3. État actuel du code (vérifié le 2026-12-08)

### 3.1 Backend — module `backend/src/qualification/`

| Fichier | Rôle | Utilisable tel quel ? |
|---|---|---|
| `qualification.engine.ts` | moteur **pur**, aucune I/O ; produit `decision`, scores, `found*`, `reasons`, `signals` | ✅ |
| `qualification.service.ts` | persistance append-only : `qualifyDocument(projectId, processedItemId, trigger)` ; `prepare()` ; `persistInTransaction()` | ✅ **à exposer** |
| `qualification-config.ts` | `buildEffectiveConfig`, `computeConfigHash`, `buildConfigSnapshot` | ✅ |
| `document-fingerprint.ts` | empreinte du document (idempotence) | ✅ |
| `keyword-matcher.ts`, `geo-matcher.ts`, `competitor-matcher.ts`, `scoring.ts` | matching | ✅ |
| `qualification.types.ts` | `QualificationResult`, `QualificationReason`, `QualificationMatches`, `QualificationPersistResult` | ✅ |
| `qualification.module.ts` | `providers: [QualificationService, PrismaService]`, `exports: [QualificationService]`, **0 controller** | 🔧 à compléter |
| `__tests__/01…09` | 9 suites / 28 tests (dont test DB `08-history-idempotency`) | ✅ |

Contrat exact du service :

```ts
async qualifyDocument(
  projectId: string,
  processedItemId: string,
  trigger: 'MANUAL' | 'COLLECTION' | 'RECONFIGURATION' = 'MANUAL',
): Promise<{ created: boolean; qualificationId: string; result: QualificationResult }>
```

- `NotFoundException` si le `ProcessedItem` n'appartient pas au projet (déjà
  inter-tenant) ;
- idempotence : si `config_hash` **et** `document_fingerprint` sont identiques à
  la dernière ligne → `created: false`, aucune écriture ;
- sinon `create` avec `supersedes_id = dernière ligne` (append-only) ;
- verrou `pg_advisory_xact_lock` par `(project, processedItem)`.

### 3.2 Modèle de données concerné (déjà en base locale)

`DocumentQualification` (`schema.prisma:979`) :

| Champ | Usage pour l'API/UI |
|---|---|
| `decision` | `KEEP` / `REVIEW` / `EXCLUDE` |
| `geo_decision` | `DIRECT` / `INDIRECT` / `OUT_OF_SCOPE` / `UNKNOWN` |
| `relevance_score`, `keyword_score`, `geo_score`, `competitor_score` | affichage séparé (jamais fusionné) |
| `found_required`, `found_context`, `found_excluded`, `found_perimeters`, `found_competitors` | preuves de matching |
| `matches` (JSON) | offsets/snippets + `meta.document_fingerprint` |
| `reasons` (JSON) | `QualificationReason[]` : `code`, `severity`, `message`, `evidence` |
| `config_version`, `config_hash`, `config_snapshot` | reproductibilité |
| `trigger` | `MANUAL` / `COLLECTION` / `RECONFIGURATION` |
| `supersedes_id` / `superseded_by` | historique |
| `evaluated_at` | tri |

Modèles lus par la config : `ProjectKeyword` (groupes `REQUIRED` / `CONTEXT` /
`EXCLUDED`), `ProjectPerimeter` (`GEOGRAPHIC` / `SECTORAL`), `Competitor`,
`Project.qualification_config` + `qualification_config_version`.

**Aucune migration n'est nécessaire.** La table existe déjà dans `veille_db`.

> ⚠️ **Deux pièges vérifiés le 2026-12-08** :
> 1. `ProjectKeyword` et `Competitor` n'ont **aucun CRUD API** — impossible de
>    modifier la config de qualification depuis l'application aujourd'hui.
> 2. L'UI existante édite `CollectionPlanKeyword` avec `INCLUDE` / `PRINCIPAL` /
>    `EXCLUDE`, alors que le moteur lit `ProjectKeyword` avec `REQUIRED` /
>    `CONTEXT` / `EXCLUDED`. **Ce sont deux tables et deux sémantiques
>    différentes** : ne pas les confondre, ne pas « réutiliser » l'écran de plan
>    comme config de qualification sans décision explicite.
> Pour T-5.7, la restitution (lecture) est prioritaire ; l'édition de la config
> peut rester hors périmètre et être notée comme manque.

> ⚠️ En **production**, cette table est **absente** (migrations P3 non
> appliquées). T-5.7 est donc strictement **local** : aucun déploiement, aucune
> image, aucun `migrate deploy`.

### 3.3 Frontend — points d'accroche existants

| Élément | Fichier |
|---|---|
| Client API centralisé (axios) | `frontend/src/services/api.ts` |
| Liste des documents traités (modèle à imiter) | `frontend/src/pages/projects/ProjectProcessedItemsPage.tsx` |
| Détail projet + onglets (`cadrage` / `veille` / `suivi`) | `frontend/src/pages/projects/ProjectDetailPage.tsx:753` |
| Routes protégées | `frontend/src/App.tsx` (`PrivateRoute`) |
| Data fetching | `@tanstack/react-query` |
| UI | React + Vite + TS, styles inline/Tailwind selon le fichier existant |

---

## 4. Modifications attendues

### 4.1 Backend — API (nouveau controller)

Fichier à créer : `backend/src/qualification/qualification.controller.ts`.
Module à compléter : `qualification.module.ts` (`controllers`, `imports: [CommonModule]`,
`JwtAuthGuard` ; garder `PrismaService` comme les autres modules ou importer le
module Prisma selon le pattern local).

Routes proposées (préfixe cohérent avec `evidence.controller.ts`) :

| Méthode | Route | Rôle | Garde |
|---|---|---|---|
| `GET` | `/projects/:projectId/qualifications` | liste paginée + filtres `decision`, `geo_decision`, `search`, `page`, `limit` | `JwtAuthGuard` + `assertProjectRead` |
| `GET` | `/projects/:projectId/qualifications/summary` | compteurs par décision + taux de couverture (`qualifiés / processed`) | idem |
| `GET` | `/projects/:projectId/qualifications/:id` | détail + historique (`supersedes` / `superseded_by`) | idem |
| `GET` | `/projects/:projectId/processed-items/:processedItemId/qualification` | dernière décision + `created`/`wouldExclude` ; 404 si jamais qualifié | idem |
| `POST` | `/projects/:projectId/processed-items/:processedItemId/qualify` | qualifie (trigger `MANUAL`) ; renvoie `created` | `assertProjectWrite` |
| `POST` | `/projects/:projectId/qualifications/run` | re-qualification en lot des `ProcessedItem` **non qualifiés** ou dont la config a changé (`config_hash` différent), avec `limit` plafonné | `assertProjectWrite` |

Règles d'implémentation :

- **pas de `PATCH`/`DELETE`** : append-only, jamais de modification d'une décision ;
- validation d'entrée : `page ≥ 1`, `limit ≤ 100` (défaut 20), `decision` ∈ enum ;
- toute route vérifie l'appartenance **avant** de lire/écrire ;
- réponse JSON stable : `decision`, `geo_decision`, scores séparés, `reasons[]`,
  `found_*`, `config_version`, `evaluated_at`, `trigger` ;
- le lot est **borné** et séquentiel (pas de file asynchrone : T-7.1/T-7.3 non faits) ;
- ne jamais exposer `config_snapshot` brut si l'on n'en a pas besoin (volume).

Service : ajouter uniquement des **lectures** (`list`, `summary`, `findLatestForItem`,
`listCandidates`) et réutiliser `qualifyDocument`. Ne pas dupliquer le moteur.

### 4.2 Backend — DTO / types

Créer `qualification.dto.ts` (ou types locaux) : `ListQualificationsQuery`,
`RunQualificationDto` (`limit`, `onlyStale`). Les DTO du projet restent légers ;
appliquer un clamping explicite côté service.

### 4.3 Frontend — UI

Nouvelle page : `frontend/src/pages/projects/ProjectQualificationPage.tsx`
(route protégée `/projects/:id/qualification` dans `App.tsx`).

Contenu minimal :

1. **En-tête** : compteurs `KEEP` / `REVIEW` / `EXCLUDE`, total qualifié /
   total traité, bouton « Qualifier les documents en attente » ;
2. **Filtres** : décision, `geo_decision`, recherche texte, pagination ;
3. **Tableau** : titre, source, date, décision (badge couleur), `geo_decision`,
   score de pertinence, motif principal (`reasons[0].message`), date d'évaluation ;
4. **Panneau de détail** : scores séparés, listes `found_required` /
   `found_context` / `found_excluded` / périmètres / concurrents, **toutes** les
   `reasons` avec sévérité, `config_version`, historique des versions ;
5. **Actions** : « Re-qualifier » (unitaire), « Qualifier le lot » ;
6. **États** : chargement (skeleton), vide (« Aucun document qualifié — lancez
   une qualification »), erreur (message + retry), succès/désaccord via toast ou
   bandeau local (pattern déjà utilisé dans `ProjectProcessedItemsPage`).

Client API : ajouter `qualificationService` dans `services/api.ts` (mêmes
conventions que `processingService`). Ajouter un lien/onglet depuis
`ProjectDetailPage` (onglet « veille »).

**Ne pas** afficher `confidence` LLM comme un niveau de soutien (règle E1) ;
les scores de qualification sont des scores de **filtrage**, pas des conclusions.

### 4.4 Documentation à mettre à jour (dans la même tâche)

- `ETAT_AVANCEMENT_VEILLEAI.md` : T-5.7 → `DONE` seulement après preuves ;
- `ROADMAP_GLOBALE_VEILLEAI.md` : état CH-5 ;
- `docs/JOURNAL_*` ou rapport de tâche ;
- `SYSTEM.md` §11/§12 si l'intervention touche l'environnement local.

---

## 5. Règles métier à respecter

1. `DocumentQualification` est **append-only** : une re-qualification crée une
   ligne, ne met jamais à jour l'ancienne.
2. `auto_exclude = false` par défaut (ADR-013) : un `EXCLUDE` est une **proposition**
   conservée, jamais une suppression de document.
3. Aucune décision ne peut être « forcée » par l'UI : le backend est seul à écrire
   `decision` ; l'analyste relance avec une configuration modifiée.
4. Idempotence : relancer sans changement de config ni de document → `created: false`,
   pas de doublon d'historique.
5. Isolation : un `processedItemId` d'un autre projet → `404` (déjà garanti par le
   service), et un `qualificationId` d'un autre projet → `404` côté lecture.
6. Le lot ne traite que les documents du projet, `limit` plafonné, erreurs
   comptées et renvoyées (jamais de `catch {}` muet).
7. Aucune écriture sur `RawItem` / `ProcessedItem` / `EnrichedItem`.

---

## 6. Cas limites à couvrir

- projet sans `ProjectKeyword` → `decision` selon moteur, raison `NO_REQUIRED_CONFIGURED` ;
- projet sans `ProjectPerimeter` → `geo_decision = UNKNOWN` (pas `OUT_OF_SCOPE`) ;
- document vide / `content_clean` null ;
- document déjà qualifié avec la même config → `created: false` ;
- document déjà qualifié puis config modifiée (`qualification_config_version` ou
  mots-clés) → nouvelle ligne, `supersedes_id` renseigné ;
- deux requêtes concurrentes sur le même document → une seule ligne (verrou) ;
- `limit` absent / > 100 / négatif ;
- pagination au-delà du dernier élément → liste vide, pas d'erreur 500 ;
- `ProcessedItem` d'un autre projet / inexistant → `404` ;
- utilisateur hors organisation → `403` (via `OrgAccessService`) ;
- très gros volume local (459 lignes aujourd'hui, mais prévoir l'index existant
  `@@index([project_id, processed_item_id, evaluated_at])`).

---

## 7. Tests

### 7.1 Unitaires (sans base)

- controller : délégation + appel des gardes d'accès (mock `OrgAccessService`) ;
- validation des query params (clamp `limit`, enum `decision`) ;
- mapping réponse (scores séparés, `reasons` non fusionnées, historique ordonné).

### 7.2 Intégration (base locale `veille_db` ou base de test dédiée)

Réutiliser le pattern de `__tests__/08-history-idempotency.spec.ts`
(`TEST_DATABASE_URL`). **Ne pas** écrire dans la base de production.

- `POST …/qualify` → une ligne créée, `created: true` ;
- second appel identique → `created: false`, toujours 1 ligne ;
- config modifiée → 2 lignes, `supersedes_id` correct ;
- `GET …/qualifications` : filtres, tri, pagination ;
- `GET …/summary` : cohérence des compteurs avec la liste ;
- isolation inter-projets (2 projets, 2 utilisateurs/orgs) → `403`/`404` ;
- lot : `limit` respecté, compteur de succès/échecs exact.

### 7.3 E2E HTTP (optionnel mais recommandé)

Étendre la suite existante (supertest) : login → `POST qualify` → `GET list`.
Vérifier qu'aucun endpoint n'est accessible sans JWT.

### 7.4 Commandes

```bash
cd backend
npx tsc --noEmit
npm run build
npx jest src/qualification --runInBand
# si base de test configurée :
TEST_DATABASE_URL=postgresql://… npx jest src/qualification/__tests__/08-history-idempotency.spec.ts --runInBand

cd ../frontend
npx tsc --noEmit
npm run build
```

> Ne pas lancer `prisma migrate` : T-5.7 n'ajoute aucun schéma.

---

## 8. Critères d'acceptation vérifiables

1. `POST /projects/:id/processed-items/:itemId/qualify` répond `200/201` avec
   `created` et une ligne `DocumentQualification` existe en base locale.
2. Un second appel sans changement renvoie `created: false` et **aucune** ligne
   supplémentaire.
3. Après modification d'un `ProjectKeyword`, l'appel crée une **nouvelle** ligne
   avec `supersedes_id` = précédente.
4. `GET /projects/:id/qualifications` retourne les décisions et `reasons`, avec
   filtres et pagination fonctionnels.
5. `GET …/summary` renvoie des compteurs égaux au comptage de la liste.
6. L'UI `/projects/:id/qualification` affiche les décisions, permet le filtrage,
   le détail et les deux actions (unitaire, lot), avec états vide/chargement/erreur.
7. Isolation : un utilisateur d'une autre organisation obtient `403`/`404`.
8. `tsc` = 0 erreur (backend + frontend), build OK, tests qualification verts
   (28 existants + nouveaux).
9. Aucune migration, aucun changement de schéma, aucune suppression de données.
10. `DocumentQualification` reste **append-only** (aucun `update`/`delete` dans le
    code ajouté).

---

## 9. Risques de régression

| Risque | Mitigation |
|---|---|
| Oubli d'`assertProjectRead/Write` → fuite inter-tenant | test HTTP 2 orgs + revue endpoint par endpoint (P0 sécurité) |
| Confusion `ProjectKeyword` (`REQUIRED`/`CONTEXT`/`EXCLUDED`) ↔ `CollectionPlanKeyword` (`INCLUDE`/`PRINCIPAL`/`EXCLUDE`) | deux tables distinctes : T-5.7 lit `ProjectKeyword` ; ne pas réutiliser l'écran de plan comme config ; documenter l'absence de CRUD |
| Re-qualification en masse trop longue (blocage requête) | `limit` plafonné, séquentiel, réponse avec compteurs ; file asynchrone hors périmètre |
| Écriture répétée / doublons d'historique | idempotence `config_hash` + fingerprint déjà testée ; ne pas la contourner |
| Confusion `decision` de filtrage ↔ conclusion stratégique | libellés UI explicites, pas de fusion avec QCV |
| Module `qualification` cassé par l'ajout d'`imports` (DI) | suivre le pattern d'`EvidenceModule` (JwtModule + CommonModule + PrismaService) |
| Régression des 28 tests existants | les exécuter avant/après ; ne pas modifier le moteur |
| Déploiement accidentel (table absente en prod) | aucun `docker`/`deploy`/migration dans la tâche ; prod reste `408b6dc` |
| Perte de la traçabilité si `config_snapshot` trop volumineux en réponse | ne pas l'inclure par défaut dans la liste |

---

## 10. Dépendances et prérequis

| Dépendance | État |
|---|---|
| T-5.4 schéma qualification (local) | ✅ appliqué en local |
| T-5.5 backfill `ProjectKeyword` | ✅ (6 mots-clés locaux) |
| T-5.6 moteur + service | ✅ 9 suites / 28 tests |
| `Organization access` (`OrgAccessService`) | ✅ disponible (`CommonModule`) |
| Base locale `veille_db` (`127.0.0.1:5434`) | ✅ `veille-db-1` |
| Autorisation humaine | ✅ implicite pour le **local** ; **aucune** autorisation prod |
| T-5.11 (branchement pipeline) | ✅ **fait le 2026-12-09** (étape distincte, voir `ETAT_AVANCEMENT`) |
| T-5.12 (pays configurables) | ⬜ après T-5.11 (le moteur lit déjà `ProjectPerimeter`) |

**Point de vigilance** : le test d'intégration `08` est **ignoré** sans
`TEST_DATABASE_URL`. Un agent qui ne configure pas de base de test peut croire
T-5.7 validé alors que la persistance n'a pas été rejouée. Exiger au minimum un
test manuel `POST` + vérification SQL locale.

---

## 11. Première action concrète (ordre suggéré)

1. Lire `qualification.service.ts`, `qualification.types.ts`,
   `evidence.controller.ts`, `evidence.module.ts`, `org-access.service.ts`.
2. Écrire le controller + les lectures de service **sans** toucher au moteur.
3. Tester `POST qualify` et l'idempotence en local (2 appels).
4. Ajouter `qualificationService` au client API, puis la page + la route.
5. Ajouter l'onglet/lien dans `ProjectDetailPage`.
6. Compléter les tests, exécuter `tsc`/`build`/`jest`.
7. Rédiger un rapport de tâche et mettre à jour `ETAT_AVANCEMENT` / `ROADMAP`.

---

## 12. Ce qui reste interdit pendant T-5.7

- Toute migration Prisma, tout `prisma migrate deploy`.
- Tout accès production (SSH, DB prod, VPS), tout déploiement, tout redémarrage.
- Toute collecte/enrichissement de masse sur la base locale sans nécessité de test.
- Toute suppression de ligne `DocumentQualification` (append-only).
- Tout commit/push sans autorisation explicite.
- Toute fusion avec T-5.11 : le branchement pipeline est une tâche **séparée**.
