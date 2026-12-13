# Passation Freebuff → OpenCode — VeilleAI : inventaire, tests et audit JWT / sessions

**Date :** 2026-12-11 (session Freebuff)
**Dépôt :** branche `main`, worktree **non commité**
**Portée :** audit et documentation uniquement. **Aucun code, aucune configuration, aucune base, aucune dépendance, aucun fichier existant n'a été modifié ou supprimé. Aucun commit, push, migration ou accès production/VPS.**

> **Règle de lecture de ce document.** Chaque affirmation est reliée à un fichier et, quand il est connu, à une ligne. Les points non vérifiables sont explicitement marqués `NON VÉRIFIÉ`. Les tests listés en §7 sont soit **relancés dans cette session** (résultat frais), soit **rapportés par la documentation existante** — la distinction est faite à chaque fois. Aucun secret, mot de passe, jeton ou clé n'est reproduit ici.

---

## 1. Résumé exécutif

1. **Le worktree est très en avance sur le dernier commit** : 28 fichiers suivis modifiés et ~48 fichiers non suivis, représentant les chantiers T-5.9, T-5.10, T-5.11, T-5.12, P7 (bruit), P8-A (registre de fiabilité) et T-0.6 (sauvegardes). Rien n'est commité.
2. **L'authentification est fonctionnelle mais repose sur un JWT `Bearer` stocké dans `localStorage`**, avec un refresh token opaque de 7 jours également dans `localStorage`. Aucun cookie n'est utilisé nulle part (`httpOnly`, `SameSite`, `withCredentials` : 0 occurrence dans `backend/src` et `frontend/src`).
3. **Points forts réels** : `JWT_SECRET` obligatoire, sans valeur de repli, minimum 32 caractères et placeholders interdits (`backend/src/auth/jwt-secret.ts`, testé) ; bcrypt coût 12 ; politique de mot de passe NIST (12 caractères, liste noire, refus du nom/email) ; messages de login génériques (anti-énumération de comptes) ; rotation du refresh token à chaque usage ; reset de mot de passe hashé en SHA-256, usage unique, expiration 1 h ; `JwtAuthGuard` appliqué sur tous les contrôleurs métier ; isolation projet/organisation centralisée dans `OrgAccessService`.
4. **Risques principaux confirmés par lecture du code** :
   - **Compte super-admin avec identifiants de repli codés en dur** dans `auth.service.ts` (`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` avec valeurs par défaut), route `POST /auth/admin/login` **sans rate limiting**.
   - **La déconnexion côté frontend ne révoque rien côté serveur** : `Layout.tsx:120` appelle seulement `logout()` du contexte, qui supprime le `localStorage`. Aucun appel à `POST /auth/logout` (le service existe mais n'est jamais appelé). Le refresh token reste valide 7 jours en base.
   - **Le refresh token ne vérifie pas le statut du compte** : un utilisateur suspendu peut renouveler son accès indéfiniment tant que le token n'a pas expiré.
   - **Les jetons d'accès ne sont jamais confrontés à la base** (`jwt.strategy.ts` : `validate` ne lit que le payload) : un compte supprimé ou suspendu conserve l'accès jusqu'à 24 h.
   - **Refresh tokens stockés en clair** dans `RefreshToken.token` (`schema.prisma:416-423`).
   - **Les codes d'invitation d'organisation sont renvoyés au client** : la réponse de `POST /auth/login` et `GET /auth/me` incluent `memberships[].organisation` en entier, donc `join_code_equipe` et `join_code_lecteur` (`schema.prisma:118-119`), et le frontend les persiste dans `localStorage` via `AuthContext.tsx:30`. Un `LECTEUR` peut donc lire le code « équipe de veille ».
   - **Clé API des sources exposée** : `api_key` est stockée dans `Source.metadata` (`collection-plans.service.ts:44`) et les lectures de plan renvoient `sources` en entier (`:187`, `:195`), y compris pour un `LECTEUR`.
   - **XSS stocké dans les rapports HTML** : `reports.service.ts` interpole `project.nom`, `obj.content`, `hyp.content`, `source_label`, `answers[].answer` sans échappement ; le rapport est ouvert via une URL `blob:` créée par `reportsService.openReportHtml` (`api.ts:466-474`), qui hérite de l'origine de l'application et peut donc lire `localStorage`.
   - **Uploads servis publiquement** : `main.ts:10` monte `uploads/` en statique sous `/uploads/` sans authentification.
   - **Aucun CORS, aucun `helmet`, aucun `cookie-parser`** : configuration par défaut de Nest (voir §11).
5. **Aucun test de sécurité HTTP de session n'existe** (T-2.6 `TODO`), et **aucun test d'intégration auth/DB** n'a été trouvé : les seules suites `src/auth` sont `jwt-secret.spec.ts` et `auth.utils.spec.ts`.

---

## 2. Périmètre, méthode et limites

**Méthode.** Lecture du code réel (backend et frontend), du schéma Prisma, des fichiers de configuration, de `git status` / `git diff --stat`, des documents de passation antérieurs ; recherche exhaustive des APIs de stockage navigateur ; exécution d'une seule suite de tests existante (`src/auth`).

**Limites explicites :**

| Limite | Conséquence |
|---|---|
| Aucun fichier non suivi ne peut être `diffé` | Pour les ~48 fichiers non suivis, la description est faite au niveau du module (nom, emplacement, rôle, tests présents), pas ligne à ligne. |
| Pas d'exécution du backend ni de la base | Les comportements runtime (401/403, refresh, headers) sont déduits du code, pas observés dans cette session, sauf mention contraire. |
| Pas de test offensif | Aucun token réel extrait, aucune requête d'attaque. |
| Déploiement inconnu | La topologie de production (même origine ? reverse proxy ?) est `NON VÉRIFIÉ` ; les conclusions CORS/cookies en dépendent partiellement. |
| Paternité des changements | Impossible à isoler par commit puisque tout est non commité ; l'attribution s'appuie sur `docs/2026-12-11-18h15-freebuff.md` et sur la nature des fichiers. |

---

## 3. Architecture technique actuelle

| Couche | Technologie | Emplacement |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind + TanStack Query + React Router | `frontend/src` |
| Client HTTP | Axios, instance `baseURL: '/api'`, deux intercepteurs | `frontend/src/services/api.ts:21-55` |
| Backend | NestJS 10, Prisma 6, Passport JWT, Throttler | `backend/src` |
| Base | PostgreSQL 15 (locale : `127.0.0.1:5434`, base `veille_db`) | `backend/prisma` |
| Auth | JWT HS* `Bearer` + refresh token opaque en base | `backend/src/auth` |
| Conteneurs | `veille-db-1`, API `veille-api-1` | hors périmètre de cette session |

**Chaîne de requête :** navigateur → Vite (dev, proxy `/api` → `localhost:3000`) → Nest → Prisma → PostgreSQL. En développement, le proxy rend le frontend et l'API **same-origin**, ce qui masque l'absence de configuration CORS.

**Points d'entrée backend :** 27 contrôleurs portent `JwtAuthGuard` (66 occurrences au total, `auth.controller.ts` inclus). `AdminController` ajoute `SuperAdminGuard` au niveau de la classe (`admin.controller.ts:14`).

## 4. Inventaire des fichiers modifiés

### 4.1 Attribution — ce que Freebuff a réellement fait

**Preuve disponible :** `docs/2026-12-11-18h15-freebuff.md` (créé par Freebuff) et l'historique de la session précédente.

| Fichier | Statut | Ce que Freebuff a fait | Test associé | État |
|---|---|---|---|---|
| `backend/src/collection-engine/connectors/web.service.ts` | `M` | **Seul fichier de code modifié par Freebuff.** Propagation des erreurs réseau au lieu de renvoyer `[]` ; délégation réelle des URL RSS/Atom à `RssService` (fin du stub) ; journalisation `warn` des articles individuels ignorés. | `npx tsc --noEmit` = 0 ; `jest collection-manager-dedup` = 12/12 ; test ciblé RSS et `ECONNREFUSED` (session précédente, **non rejoués ici**). | Corrigé ; **non validé sur une collecte réseau réelle** |
| `frontend/src/pages/projects/ProjectNoisePage.tsx` | `??` | Page P7 (indicateurs, catégories, motifs, tableau par lot, filtres lot/période, états). | Validation visuelle Chrome headless 1440×1000, 0 erreur console/HTTP (session précédente). | Intégré, visuellement validé sur 25 documents existants |
| `frontend/src/pages/projects/ProjectSourceReliabilityPage.tsx` | `??` | Page P8-A (registre A–E, recherche, détail, historique, `UNKNOWN` explicite, dérogation). | Idem. Écritures **non** testées. | Intégré ; lecture validée, écriture non testée |
| `frontend/src/pages/projects/ProjectTagDefinitionsPage.tsx` | `??` | Définitions d'étiquettes (seed, ajout, suppression non système). | Idem (lecture vide). Écritures **non** testées. | Intégré ; écriture non testée |
| `frontend/src/services/api.ts` | `M` | Ajout des blocs `noiseService`, `sourceRegistryService`, `taggingService` (`:280-350`). Le reste du fichier est antérieur. | Vérifié par appels API réels (session précédente). | Intégré |
| `frontend/src/App.tsx` | `M` | 3 routes : `/projects/:id/noise`, `/sources`, `/tags`. | Validation visuelle. | Intégré |
| `frontend/src/pages/projects/ProjectDetailPage.tsx` | `M` | Carte et liens « Bruit et fiabilité » ; mémorisation `veilleai:lastProjectId`. | Validation visuelle. | Intégré |
| `frontend/src/pages/projects/ProjectQualificationsPage.tsx` | `??` | Fichier **préexistant non suivi** ; ajout de deux liens (définitions d'étiquettes, bruit) attribué à la session P7/P8. | Validation visuelle. | Intégré |
| `docs/2026-12-11-18h15-freebuff.md` | `??` | Passation P7/P8 rédigée par Freebuff. | — | Livré |
| `docs/ETAT_AVANCEMENT_VEILLEAI.md`, `docs/ROADMAP_GLOBALE_VEILLEAI.md` | `M` | Mises à jour de suivi datées 2026-12-11. **La paternité exacte de chaque ligne n'est pas isolable sans commit.** | — | Documentation |

### 4.2 Modifications antérieures, présentes dans le worktree avant cette intervention

Ces fichiers sont modifiés ou non suivis **indépendamment** de Freebuff. Ils sont listés pour qu'OpenCode sache ce qu'il trouve, sans attribution erronée.

**Backend — socle de données et pipeline**

| Fichier | Statut | Fonctionnalité | Description / preuve | État |
|---|---|---|---|---|
| `backend/prisma/schema.prisma` | `M` (+114 l.) | T-5.10 étiquetage + offsets | Modèles `ProjectTagDefinition`, `InformationTag`, enums, colonnes d'offsets sur `Evidence`. Confirmé par `ETAT_AVANCEMENT` (37 suites / 276 tests) et par la migration associée. | Schéma modifié localement, migration appliquée en local selon la doc |
| `backend/prisma/migrations/20261210120000_t5_10_information_tags_and_evidence_offsets/migration.sql` | `??` | T-5.10 | SQL additif généré hors ligne + CHECK non exprimables par Prisma. | Migration appliquée en local (doc), **non rejouée ici** |
| `backend/src/ai-enrichment/ai-enrichment.service.ts` | `M` (+515/−) | T-5.9 deux étages | Orchestration Prompt 1 (faits + citations vérifiées) → Prompt 2 (analyse stratégique), persistance des offsets. | Local, couvert par tests |
| `backend/src/ai-enrichment/ai-enrichment.module.ts` | `M` | T-5.9 | Injections `ProjectContextService`, parsing. | Local |
| `backend/src/ai-enrichment/enrichment-schema.ts` | `M` (−110 l.) | T-5.9 | Schéma scindé vers `two-stage-schema.ts`. | Local |
| `backend/src/ai-enrichment/prompt-templates/enrichment.prompt.ts` | `M` | T-5.9 | Ajout de contexte projet au prompt. | Local |
| `backend/src/ai-enrichment/ai-enrichment.evidence.spec.ts` | `M` | T-5.9 | Adaptation aux nouveaux schémas. | Test existant |
| `backend/src/ai-enrichment/project-context.service.ts` / `.types.ts` / `.spec.ts` | `??` | T-5.9 | Contexte projet (objectifs, axes, hypothèses, périmètres) borné et isolé. | Local + test |
| `backend/src/ai-enrichment/quote-verification.ts` | `??` | T-5.9 | Vérification mot pour mot des citations. | Local |
| `backend/src/ai-enrichment/two-stage-schema.ts`, `validation-helpers.ts` | `??` | T-5.9 | Validation stricte des sorties JSON. | Local |
| `backend/src/ai-enrichment/prompt-templates/factual-extraction.prompt.ts`, `strategic-analysis.prompt.ts` | `??` | T-5.9 | Les deux prompts. | Local |
| `backend/src/ai-enrichment/*.spec.ts` (`two-stage`, `factual-extraction`, `strategic-analysis`, `two-stage-flow`) | `??` | T-5.9 | 4 suites de tests. | Tests écrits (non rejoués ici) |
| `backend/src/common/paragraph-index.ts`, `quote-range.ts`, `__tests__/paragraph-index.spec.ts` | `??` | T-5.10 paragraphes | Index de paragraphes à offsets absolus + localisation de citation. | Local + tests |
| `backend/src/processing/processing.service.ts` | `M` (+383/−) | T-4.4/T-4.5 + paragraphes + qualification | Calcul qualité, publicité, quasi-doublons, index paragraphes, appel qualification. | Local, non validé sur lot neuf |
| `backend/src/processing/processing.controller.ts`, `processing.module.ts` | `M` | Idem | Routes paragraphes, injections. | Local |
| `backend/src/processing/content-quality.ts`, `advertisement.ts`, `near-duplicate.ts` | `??` | T-4.4/T-4.5 | Détection vides/incomplets, publicité, quasi-doublons. | Local + tests unitaires |
| `backend/src/processing/__tests__/*.spec.ts` (7 fichiers) | `??` | T-4.x | advertisement, content-quality, near-duplicate, module, paragraphs, qualification (2). | Tests écrits |
| `backend/src/qualification/qualification.service.ts` | `M` (+327/−) | T-5.7/T-5.11 | Append-only, re-qualification bornée, branchement pipeline. | Local |
| `backend/src/qualification/qualification.controller.ts`, `.dto.ts`, `.view.ts` | `??` | T-5.7 | API de consultation/qualification. | Local |
| `backend/src/qualification/qualification.module.ts` | `M` | T-5.10 | Enregistrement du `TaggingModule`. | Local |
| `backend/src/qualification/qualification.engine.ts`, `qualification.types.ts`, `qualification-config.ts` | `M` | T-5.12 | Référentiel géographique par projet, `ENGINE_VERSION=2`. | Local + tests |
| `backend/src/qualification/geo-matcher.ts` | `M` | T-5.12 | Suppression de `KNOWN_COUNTRY_TERMS`, 4ᵉ argument `referenceTerms`. | Local + tests |
| `backend/src/qualification/geo-reference.ts` | `??` | T-5.12 | Défaut générique 24 termes + parsing/canonicalisation. | Local + tests |
| `backend/src/qualification/__tests__/06-geography.spec.ts`, `09-config-hash-normalize.spec.ts` | `M` | T-5.12 | Cas (e)(f)(g) et hash canonique. | Tests |
| `backend/src/qualification/__tests__/10-api.spec.ts`, `11-module.spec.ts`, `12-http.spec.ts` | `??` | T-5.7 | Tests API/module/HTTP. | Tests écrits |
| `backend/src/qualification/tagging/*` (service, controller, règles, défauts, 3 specs) | `??` | T-5.10 | Étiquetage multi-dimensions, isolation FK composites, alias, revue. | Local + 3 suites |
| `backend/src/noise/*` (calculator, service, controller, dto, module, 2 specs) | `??` | P7 / T-6.2 | `GET /projects/:id/noise-stats`, 5 catégories, erreurs techniques séparées. | Local ; testé sur données réelles, **pas sur lot neuf** |
| `backend/src/app.module.ts` | `M` | Modules P7/T-5.x | Ajout `NoiseModule` (+2 l.). | Local |
| `backend/scripts/probe-qualification.ts` | `??` | Outil | Script de sonde local. | Non exécuté ici |
| `scripts/backup/pg_backup.sh`, `pg_verify_dump.sh`, `pg_restore_test.sh`, `integrity_report.sql` | `??` | T-0.6 | Chaîne dump chiffré / vérification / restauration jetable. | Validée en local le 2026-12-08 (doc) |

**Documentation antérieure (non suivie)** : `docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md`, `docs/MIGRATION_T-5.10_INFORMATION_TAGS_PREPARATION.md`, `docs/PASSATION_T-5.10_OPENCODE.md`, `docs/PASSATION_T-5.12_OPENCODE.md`, `docs/FICHE PROJET – ….txt`, `docs/FICHE SPRINT 2 – ….txt`, `docs/plateforme SaaS de veille stratégique.txt`.

**Documentation suivie modifiée** (antérieure à Freebuff pour l'essentiel) : `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`, `docs/DECISIONS_ARCHITECTURE_VEILLEAI.md`, `docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md`, `docs/PROMPT_REPRISE_KILO_CODE_FREEBUFF.md`.

> **Ce que Freebuff n'a pas fait :** aucun changement de schéma Prisma, aucune migration, aucun module backend P7/T-5.x, aucune dépendance, aucune correction PDF, aucune configuration CORS/cookie, aucun test de sécurité.

## 5. Inventaire fonctionnel réel

Légende : **B** = backend métier, **A** = API HTTP, **F** = frontend, **T** = tests automatisés, **R** = validé sur données réelles. « — » = absent. Aucune case n'est cochée sur la seule existence d'un service ou d'une page.

| Fonctionnalité | B | A | F | T | R | Constat précis |
|---|---|---|---|---|---|
| Multi-projets | oui | oui | oui | oui | oui | `projects` + `OrgAccessService` sur chaque route ; pages `/projects`. |
| Objectifs / axes / hypothèses | oui | oui | oui | partiel | oui (doc) | `objectives`, `axes`, `hypotheses`, réordonnancement borné au parent. |
| Plans de collecte RSS | oui | oui | oui | oui | oui (doc) | `connectors/rss.service.ts` via `rss-parser`. |
| Plans de collecte WEB | oui | oui | oui | oui | partiel | `web.service.ts` (cheerio) ; erreurs désormais propagées (correctif Freebuff). |
| Plans de collecte PDF (URL) | oui | oui | oui | partiel | non | Téléchargement **sans extraction de texte** (`content_raw=null`). Voir §8. |
| Plans de collecte API JSON | partiel | oui | oui | non | non | Branche générique `collection.manager.ts` ; pas de contrat par source (roadmap T-1.4 `🟡`). |
| Upload PDF + extraction | partiel | oui | oui | non | non | `upload.service.ts` appelle `require('pdf-parse')` — **dépendance absente** de `package.json`. La roadmap T-3.1 la déclare pourtant `✅` : **incohérence documentaire confirmée**. |
| Prétraitement / nettoyage HTML | oui | oui | oui | oui | partiel | Nettoyage cheerio, frontières de blocs, index de paragraphes. |
| Détection vides / incomplets / publicité / quasi-doublons | oui | indirect | indirect | oui | non | T-4.4/T-4.5 codés et testés unitairement ; **aucun document en base ne porte ces métadonnées** (audit 2026-12-11). |
| Déduplication exacte par projet | oui | — | — | oui | oui | `RawItem @@unique([project_id, hash])`, `documents_seen = raw_items + doublons`. |
| Qualification documentaire | oui | oui | oui | oui | oui | Moteur append-only, score géographique configurable par projet, UI de revue. 1 qualification `MANUAL` en base locale. |
| Re-qualification bornée | oui | oui | oui | oui | non | `POST /projects/:id/qualifications/run` avec `limit`/`onlyStale`. |
| Mots-clés du projet (`ProjectKeyword`) | partiel | **non** | non | partiel | non | Backfill uniquement ; aucune route de lecture/écriture dédiée. Seuls les mots-clés **de plan** sont éditables (`collection-plans/.../keywords`). |
| Concurrents | partiel | **non** | non | non | non | Aucun contrôleur `competitor` (recherche : 0 résultat). Présents seulement comme entrée de configuration. |
| Bruit et doublons (P7) | oui | oui | oui | oui | partiel | `GET /projects/:id/noise-stats` ; testé sur 25 documents existants (`documents_seen=35`, `exact_duplicates=10`, `rate=0.2857`), **pas sur un lot neuf**. |
| Registre de fiabilité A–E (P8-A) | oui | oui | oui | oui | oui (lecture) | 4 sources réelles A/A/C/C ; `UNKNOWN` explicite sur domaine absent. Écritures de dérogation **non testées**. |
| Définitions d'étiquettes | oui | oui | oui | oui | lecture seule | Liste vide en base ; seed/ajout/suppression non testés (persisteraient des lignes). |
| Étiquetage des preuves | oui | oui | partiel | oui | non | Tables `InformationTag` vides ; câblage présent, non exercé sur données. |
| Traçabilité / historique | oui | partiel | partiel | oui | oui | `UserActivityLog`, `CollectionJob.logs`, historique `SourceRegistry`, qualification append-only, offsets de preuve. Pas d'écran d'audit global. |
| Enrichissement IA deux étages | oui | oui | oui | oui | partiel | T-5.9 `DONE (local)` ; citations vérifiées mot pour mot. |
| Insights | oui | oui | oui | non | non | `insight-engine` ; roadmap T-8.1 `🟡 partiel`. |
| Alertes | oui | oui | oui | non | non | CRUD + lecture ; seuils configurables et email absents (T-8.3). |
| Rapports | oui | oui | oui | non | non | HTML généré côté serveur **sans échappement** (§11.3). |
| Authentification / utilisateurs | oui | oui | oui | partiel | oui | Voir §9. Tests : uniquement `jwt-secret` et `auth.utils`. |
| Rôles / appartenance org | oui | oui | oui | partiel | non | `OrgAccessService` (écriture : PROPRIETAIRE, MANAGER, EQUIPE_VEILLE ; LECTEUR lecture seule). Pas de test HTTP adversarial (T-0.5 `TODO`). |
| Super-admin | oui | oui | oui | non | non | Jetons séparés (`admin_token`), guard classe. Risques §11.1. |

---

## 6. Corrections effectuées (et par qui)

### 6.1 Corrections Freebuff — session précédente

**`backend/src/collection-engine/connectors/web.service.ts`** — 3 défauts :

1. Les erreurs `fetch` renvoyaient `[]`, rendant « 0 résultat » indiscernable d'une panne. Désormais l'erreur est journalisée puis propagée ; `CollectionManager` incrémente `sourceLog.errors`.
2. `fetchAsRss()` était un stub renvoyant toujours `[]`. `WebService` injecte `RssService` et lui délègue les URL contenant `feed`, `rss` ou `atom`.
3. Les articles individuels en échec étaient ignorés silencieusement (`catch {}`) ; ils sont maintenant journalisés en `warn` avec l'URL.

*Preuves :* `tsc --noEmit` = 0, `jest collection-manager-dedup` = 12/12, test ciblé `ECONNREFUSED` (session précédente, **non rejoués ici**).

### 6.2 Corrections antérieures (T-5.x), présentes dans le worktree

- **Secret JWT** : plus aucun repli, minimum 32 caractères, placeholders interdits (`jwt-secret.ts`, commit `5fa8644`).
- **Anti-énumération** : message unique « Email ou mot de passe incorrect » ; statut du compte révélé seulement après preuve d'identité.
- **Politique de mot de passe** : 12 caractères, refus > 72 octets bcrypt, liste noire, refus du nom/email.
- **Isolation multi-tenant** : `OrgAccessService` systématique, commits `8d36a6d`.
- **Géographie par projet** (T-5.12) : fin des 24 pays codés dans le matcher.

### 6.3 Aucune correction de sécurité appliquée dans cette session

L'audit est en lecture seule. Les constats §11 sont **non corrigés**.

## 7. Résultats des tests

### 7.1 Relancé dans cette session (preuve fraîche)

```bash
cd backend && npx jest src/auth --runInBand
```

Résultat observé :

```
PASS src/auth/auth.utils.spec.ts
PASS src/auth/jwt-secret.spec.ts
Test Suites: 2 passed, 2 total
Tests:       16 passed, 16 total
Time:        6.152 s
```

Ces 16 tests couvrent la **validation du secret** (absent, vide, trop court, placeholder interdit, secret valide) et la **politique de mot de passe** (longueur, bcrypt 72 octets, liste noire, nom/email).

### 7.2 Rapportés par la documentation, non rejoués ici

| Preuve | Résultat annoncé | Source |
|---|---|---|
| Suite backend complète | **37 suites / 276 tests PASS** | `docs/ETAT_AVANCEMENT_VEILLEAI.md` |
| `src/qualification` | 12 suites / 54 tests PASS | `docs/PASSATION_T-5.12_OPENCODE.md` |
| `collection-manager-dedup` | 12/12 PASS | `docs/2026-12-11-18h15-freebuff.md` |
| `tsc --noEmit` backend/frontend | 0 erreur | idem |
| `nest build` / `vite build` | OK | idem |
| Sauvegarde/restauration T-0.6 | dump chiffré, restauration jetable identique (459 lignes), base supprimée | `docs/RAPPORT_TEST_T0_6_…` |

**Ce que ces chiffres ne couvrent pas :** aucun test d'intégration HTTP de session (401/403, refresh, logout, suspension), aucun test d'isolation adversarial (T-0.5 `TODO`), aucun test de collecte réelle après le correctif `web.service.ts`.

### 7.3 Contrôles statiques effectués dans cette session

| Contrôle | Résultat |
|---|---|
| Recherche `localStorage` / `sessionStorage` / `document.cookie` dans `frontend/src` | 31 occurrences, 6 fichiers (détail §10) |
| Recherche `withCredentials`, `httpOnly`, `SameSite`, `enableCors`, `helmet`, `cookieParser` | **0 occurrence** |
| Recherche `dangerouslySetInnerHTML` / `innerHTML` | **0 occurrence** |
| Recherche de secrets dans `frontend/src` | Aucun secret applicatif ; seuls des champs de formulaire `api_key` (`CollectionPlanDetailPage.tsx:80,170`) |
| Fichiers d'environnement versionnés | `frontend/.env.development` (1 variable de proxy) et `backend/.env.dev.example` (placeholders) ; `.env` et `.env.dev` sont ignorés par Git |
| `JwtAuthGuard` | 66 occurrences, 27 contrôleurs |

---

## 8. Fonctionnalités restantes ou non validées

| Sujet | État réel | Pourquoi / preuve |
|---|---|---|
| P7 sur lot neuf (`COLLECTION`) | **Bloqué** | Exige écritures + collecte réseau ; aucune autorisation. Le pipeline `COLLECTION` n'a jamais été observé en réel. |
| Extraction PDF | **Bloqué** | `pdf-parse` absent de `package.json` et de `node_modules`. Upload silencieusement sans texte ; collecte PDF stocke `file_path` avec `content_raw=null` ; `assessContentQuality` classe `OK` sur simple présence de fichier. |
| Écritures P8-A (dérogation) | Intégré, non testé | Persisterait une ligne. |
| Écritures d'étiquettes | Intégré, non testé | Seed/ajout/suppression non exécutés. |
| CRAAP (T-5.8) | **Absent** | Aucun modèle, aucun calcul, aucune UI. |
| Configuration mots-clés projet / concurrents | **Absent** | Aucun contrôleur, aucune UI. Seuls les mots-clés de plan sont éditables. |
| Orchestrateur de pipeline (T-7.1) / `PipelineRun` (T-7.2) | **Absent** | Enchaînement manuel. |
| Tests HTTP adversariaux (T-0.5) | **Absent** | Aucune preuve HTTP d'isolation. |
| RLS PostgreSQL (T-9.1) | **Absent** | Isolation applicative uniquement. |
| Migration en production | **Bloquée** | T-0.3 / T-0.10 `NO-GO` tant que prérequis non levés. |
| `collectionPlansService.getByProject` | Bug préexistant | Appelle `GET /collection-plans?projectId=` qui n'existe pas ; non utilisé par la page Bruit. |

## 9. Architecture d'authentification actuelle

### 9.1 Parcours complet, étape par étape

**1. Connexion.** `LoginPage.handleSubmit` (`frontend/src/pages/auth/LoginPage.tsx:22-30`) envoie `POST /auth/login` avec `{ email, mot_de_passe }`. La route est limitée à **5 requêtes/min** (`auth.controller.ts`, `@Throttle({ auth: { limit: 5, ttl: 60000 } })` + `ThrottlerGuard`).

**2. Réponse du backend.** `AuthService.login` : lecture `User` + `memberships` + `organisation`, `bcrypt.compare`, refus `SUSPENDU`/`INACTIF`, `logActivity('LOGIN')`, puis renvoie :

```json
{ "access_token": "<JWT>", "refresh_token": "<128 hex>", "user": { … } }
```

**3. Création du JWT.** `jwtService.sign({ sub, email, type })` via `JwtModule.register({ secret: getJwtSecret(), signOptions: { expiresIn: '1d' } })` (`auth.module.ts`). Durée : **24 h**. Algorithme : HS256 par défaut de `@nestjs/jwt` (non explicitement fixé).

**4. Stockage.** `AuthContext.login` (`AuthContext.tsx:26-33`) écrit **trois** clés : `access_token`, `refresh_token`, `user` (objet complet, donc `memberships[].organisation` **avec les codes d'invitation**).

**5. Récupération du token.** Intercepteur de requête Axios (`api.ts:24-31`) : `localStorage.getItem('access_token')` à **chaque** requête.

**6. Header.** `config.headers.Authorization = 'Bearer ' + token`.

**7. Vérification backend.** `JwtAuthGuard` → `JwtStrategy` (`jwt.strategy.ts`) : extraction `fromAuthHeaderAsBearerToken()`, `ignoreExpiration: false`, `secretOrKey: getJwtSecret()`. `validate(payload)` renvoie `{ userId: sub, email, role }`. **Aucune requête base** : ni existence, ni statut, ni rôle réel.

**8. Expiration.** Le JWT expire à 24 h. Aucun contrôle proactif côté frontend : `PrivateRoute` (`App.tsx:29-32`) ne teste que la **présence** du token (`isAuthenticated: !!token`).

**9. Renouvellement.** Intercepteur de réponse (`api.ts:33-55`) : sur `401` et si `!originalRequest._retry`, appel `POST /auth/refresh` avec le refresh token, remplacement de `access_token` en `localStorage`, rejeu de la requête. En cas d'échec : suppression des deux jetons et `window.location.href = '/login'`.

**10. Déconnexion.** `Layout.tsx:120` → `logout()` du contexte (`AuthContext.tsx:35-43`) : suppression de `access_token`, `refresh_token`, `user`, `admin_token`, puis navigation. **Aucun appel réseau.** `authService.logout` existe (`api.ts:63`) mais n'est appelé nulle part (recherche : 0 appel).

### 9.2 Caractéristiques vérifiées

| Question | Réponse | Preuve |
|---|---|---|
| Durée du JWT | **1 jour** | `auth.module.ts` (`expiresIn: '1d'`) |
| Durée du JWT super-admin | **8 heures** | `auth.service.ts`, `loginSuperAdmin` |
| Refresh token | **Oui**, opaque (64 octets aléatoires hex), **7 jours** | `generateRefreshToken` |
| Rotation | **Oui** : l'ancien est supprimé à chaque refresh | `refreshToken()` |
| Hash du refresh en base | **Non** : stocké en clair | `schema.prisma:416-423` |
| Révocation | Uniquement le refresh token, via `POST /auth/logout` — **jamais appelé par le frontend** | `Layout.tsx:120` |
| Révocation d'un access token | **Impossible** (stateless), 24 h de fenêtre | `jwt.strategy.ts` |
| Sessions multiples | **Oui** : N lignes `RefreshToken` par utilisateur, aucune UI de révocation | T-2.7 `🟡` |
| Suspension effective | **Non** : ni `refreshToken()` ni `JwtStrategy` ne lisent `user.statut` | §11 |
| Comportement après redémarrage du navigateur | **Session conservée** (localStorage persistant) | `AuthContext.tsx:20-25` |
| Comportement après expiration | Requête → 401 → refresh silencieux ; si refresh échoue → `/login` | `api.ts:33-55` |
| CSRF | **Sans objet aujourd'hui** (aucun cookie) | 0 occurrence `document.cookie` |
| CORS | **Aucune configuration** (`enableCors` absent de `main.ts`) | `main.ts` |
| En-têtes de sécurité | **Aucun** (`helmet` absent des dépendances) | `backend/package.json` |

### 9.3 Protections backend réellement en place

| Protection | État | Preuve |
|---|---|---|
| `JWT_SECRET` depuis l'environnement | Oui | `jwt-secret.ts` |
| Interdiction de repli / placeholder / < 32 car. | Oui, échec au démarrage | `jwt-secret.ts` + 6 tests |
| Vérification de signature | Oui | `passport-jwt` |
| Algorithme explicitement restreint | **Non** | `jwt.strategy.ts` ne passe pas `algorithms` |
| bcrypt coût 12 | Oui | `auth.utils.ts` |
| Politique de mot de passe | Oui (12 car., liste noire, nom/email) | `auth.utils.ts` |
| Anti-énumération au login | Oui | `auth.service.ts` |
| Rate limiting login / forgot / reset | Oui (5 / 3 / 5 par minute) | `auth.controller.ts` |
| Rate limiting `admin/login` | **Non** | aucun `@Throttle` |
| Rate limiting global | **Non** : `ThrottlerModule` configuré mais `ThrottlerGuard` n'est pas global | `app.module.ts` |
| Guards sur routes métier | Oui | 66 `JwtAuthGuard` |
| Rôle super-admin | Oui | `SuperAdminGuard` au niveau classe (`admin.controller.ts:14`) |
| Appartenance projet/organisation | Oui, centralisée | `OrgAccessService` |
| 401 / 403 distincts | Oui | `UnauthorizedException` / `ForbiddenException` |
| Validation globale `whitelist` + `forbidNonWhitelisted` | Oui, **mais** les routes auth utilisent `@Body() body: any` → validation inactive sur ces routes | `main.ts` + `auth.controller.ts` |
| Reset de mot de passe | Oui : SHA-256, 1 h, usage unique, `used_at` | `auth.service.ts` |
| Secret super-admin | **Valeurs par défaut codées en dur** | `auth.service.ts` |

## 10. Cartographie du stockage des jetons et des sessions

### 10.1 Toutes les utilisations de stockage navigateur

| Fichier:ligne | Clé | Opération | Contenu |
|---|---|---|---|
| `frontend/src/services/api.ts:29` | `access_token` | lecture | injecté dans `Authorization: Bearer` |
| `frontend/src/services/api.ts:43` | `refresh_token` | lecture | envoyé à `/auth/refresh` |
| `frontend/src/services/api.ts:46` | `access_token` | écriture | nouveau jeton après refresh |
| `frontend/src/services/api.ts:50-51` | `access_token`, `refresh_token` | suppression | refresh échoué |
| `frontend/src/context/AuthContext.tsx:20` | `user` | lecture (init) | objet utilisateur complet |
| `frontend/src/context/AuthContext.tsx:24` | `access_token` | lecture (init) | état `token` |
| `frontend/src/context/AuthContext.tsx:28-30` | `access_token`, `refresh_token`, `user` | écriture | à la connexion |
| `frontend/src/context/AuthContext.tsx:36-39` | `access_token`, `refresh_token`, `user`, `admin_token` | suppression | déconnexion **locale** |
| `frontend/src/pages/profile/ProfilePage.tsx:35-36` | `refresh_token` (lecture), `user` (écriture) | mise à jour profil | relit le refresh pour rappeler `login()` |
| `frontend/src/pages/profile/ProfilePage.tsx:55-56` | idem | mise à jour avatar | idem |
| `frontend/src/pages/admin/AdminPage.tsx:13` | `admin_token` | lecture | session super-admin séparée |
| `frontend/src/pages/admin/AdminPage.tsx:61` | `admin_token` | écriture | après `POST /auth/admin/login` |
| `frontend/src/pages/admin/AdminPage.tsx:71` | `admin_token` | suppression | déconnexion admin locale |
| `frontend/src/pages/projects/ProjectDetailPage.tsx:125` | `veilleai:lastProjectId` | écriture | préférence UI, non sensible |
| `frontend/src/pages/graph/GraphPage.tsx:38` | `veilleai:lastProjectId` | lecture | préférence UI |
| `frontend/src/pages/dashboard/DashboardPage.tsx:31,39,67` | `dashboard-widgets` | lecture/écriture | préférence UI |
| `frontend/src/pages/wizard/CreateProjectWizard.tsx:49,55,59` | clé de session wizard | `sessionStorage` | brouillon de formulaire (peut contenir des données projet) |

**Absents du code frontend :** `sessionStorage` pour un jeton, `document.cookie`, `withCredentials`, `Authorization` en dehors de l'intercepteur et de l'admin.

### 10.2 Contenu réellement exposé au navigateur

| Élément | Où | Sensibilité |
|---|---|---|
| JWT d'accès | `localStorage.access_token` | **Élevée** : accès complet à l'API pendant 24 h |
| Refresh token | `localStorage.refresh_token` | **Élevée** : renouvellement 7 jours, révocable seulement si appel serveur |
| Objet `user` | `localStorage.user` | Moyenne : email, nom, type, membreships |
| **Codes d'invitation** | `localStorage.user.memberships[].organisation.join_code_equipe` / `join_code_lecteur` | **Élevée** : présents dans la réponse de login (`include: { organisation: true }`) et dans `GET /auth/me` |
| JWT super-admin | `localStorage.admin_token` | **Critique** : accès `/admin/*` 8 h |
| Brouillon de projet | `sessionStorage` | Faible/moyenne selon contenu |

**L'autorité reste le backend.** `AuthContext.user` n'est utilisé que pour l'affichage et la redirection (`getRedirectPath`, `isOrganisation`). Les permissions sont recalculées côté serveur par `OrgAccessService`. **Aucune route backend ne lit un rôle depuis le corps de requête.** C'est un point positif à conserver.

### 10.3 Verdict par élément

| Élément | Stockage actuel | Risque | Recommandation |
|---|---|---|---|
| `access_token` | `localStorage` | **XSS → vol de session** (lecture JS, exfiltration, persistance) | Cookie `HttpOnly; Secure; SameSite=Lax` + CSRF, ou à défaut réduire la durée de vie et ajouter une CSP stricte |
| `refresh_token` | `localStorage` + base en clair | XSS → session prolongée 7 j ; fuite base → usurpation | Cookie `HttpOnly` dédié au chemin `/auth/refresh`, **hashé** en base, rotation déjà présente |
| `user` | `localStorage` | Falsification d'affichage ; **contient les codes d'invitation** | Ne conserver que `{ id, nom, email, type_utilisateur }` ; **retirer `memberships[].organisation`** de la réponse de login |
| `admin_token` | `localStorage` | XSS → compromission totale | Cookie `HttpOnly` séparé, MFA, journalisation, rate limiting |
| `sessionStorage` wizard | `sessionStorage` | Faible | Inchangé |
| Préférences UI | `localStorage` | Nul | Inchangé |

## 11. Analyse des risques JWT, XSS et CSRF

### 11.1 Constats classés

| # | Constat | Preuve | Exploitabilité | Impact | Sévérité |
|---|---|---|---|---|---|
| **F1** | **Identifiants super-admin de repli codés en dur** : `SUPER_ADMIN_EMAIL` et `SUPER_ADMIN_PASSWORD` ont des valeurs par défaut dans le code ; comparaison en clair, sans hash | `auth.service.ts`, `loginSuperAdmin` | Connexion directe si les variables ne sont pas définies | Compromission totale de `/admin/*` (utilisateurs, organisations, logs) | **Critique** |
| **F2** | **`POST /auth/admin/login` sans aucun rate limiting** | `auth.controller.ts` (aucun `@Throttle`) | Brute force illimité du mot de passe super-admin | Aggrave F1 | **Élevé** |
| **F3** | **XSS stocké dans les rapports HTML** : interpolation directe de `project.nom`, `obj.content`, `hyp.content`, `source_label`, `answers[].answer` sans échappement ; ouverture via `blob:` (même origine) | `backend/src/reports/reports.service.ts:130-235` ; `frontend/src/services/api.ts:466-474` | Contenu contrôlé par un membre de l'org (nom de projet) ou récupéré du Web (titre/label de source) | Vol de `localStorage` (jetons, codes d'invitation) lors de l'ouverture du rapport | **Élevé** |
| **F4** | **Déconnexion non révoquée côté serveur** : aucun appel à `/auth/logout` ; seul le stockage local est vidé | `frontend/src/components/layout/Layout.tsx:120` ; `AuthContext.tsx:35-43` ; `api.ts:63` | Sur un poste partagé, le refresh token reste utilisable 7 j | Session zombie | **Élevé** |
| **F5** | **JWT non confronté à la base** : suppression/suspension sans effet avant 24 h | `backend/src/auth/jwt.strategy.ts` (`validate` = payload seul) | Un utilisateur suspendu continue d'appeler l'API | Contournement d'une mesure administrative | **Élevé** |
| **F6** | **Refresh sans contrôle de statut** : `refreshToken()` ne lit pas `user.statut` | `auth.service.ts`, `refreshToken()` | Un compte suspendu renouvelle indéfiniment | Aggrave F5 | **Élevé** |
| **F7** | **Refresh tokens en clair** dans `RefreshToken.token` | `schema.prisma:416-423` | Lecture de base / dump → usurpation de toutes les sessions actives | **Élevé** | **Élevé** |
| **F8** | **Codes d'invitation exposés aux lecteurs** : `login` et `me` renvoient `memberships[].organisation` complet, donc `join_code_equipe` | `auth.service.ts` (`include: { organisation: true }`) ; `schema.prisma:118-119` ; `AuthContext.tsx:30` | Un `LECTEUR` lit le code équipe, crée un second compte et obtient les droits d'écriture | **Élévation de privilèges** | **Élevé** |
| **F9** | **Jetons dans `localStorage`** | `api.ts:29,43,46,50-51` ; `AuthContext.tsx:28-30` | Toute XSS (F3, dépendance compromise, extension) exfiltre les jetons | Vol de session | **Élevé** |
| **F10** | **Uploads publics** : `uploads/` monté en statique sans authentification | `backend/src/main.ts:10` | Toute personne connaissant l'URL lit un PDF/avatar | Fuite de documents collectés | **Moyen** |
| **F11** | **Clé API des sources exposée** : `api_key` dans `Source.metadata`, renvoyée par les lectures de plan à tout membre, y compris `LECTEUR` | `collection-plans.service.ts:44`, `:187`, `:195` | Un lecteur récupère les clés d'API tierces du projet | Fuite de secrets, coûts | **Moyen** |
| **F12** | **Aucun en-tête de sécurité** (`helmet` absent), **aucune CSP** | `backend/package.json`, `main.ts` | Facilite toute XSS ; pas de défense en profondeur | **Moyen** |
| **F13** | **Aucun CORS configuré** | `main.ts` | En dev, le proxy Vite masque le problème. En production multi-origine, l'API est inutilisable | **Moyen** (fonctionnel + sécurité) |
| **F14** | **Algorithmes JWT non restreints** (`algorithms` absent) | `jwt.strategy.ts` | Pas d'attaque `alg:none` avec `passport-jwt` + secret string, mais surface inutile | **Faible** |
| **F15** | **Validation inactive sur les routes auth** (`@Body() body: any`) | `auth.controller.ts` | Champs arbitraires acceptés (pas d'effet d'écriture constaté) | **Faible** |
| **F16** | **Comparaison du mot de passe super-admin non constant-time** | `auth.service.ts` (`!==`) | Timing attack théorique | **Faible** |
| **F17** | **Aucun test d'intégration auth/HTTP** | `src/auth` = 2 suites unitaires | Les régressions 401/403/refresh ne sont pas détectées | **Moyen** |

### 11.2 XSS — état des lieux

| Vecteur | État | Preuve |
|---|---|---|
| `dangerouslySetInnerHTML` | **0 occurrence** | recherche exhaustive `frontend/src` |
| `innerHTML` | **0 occurrence** | idem |
| Injection HTML dans les rapports | **Présente** (F3) | `reports.service.ts` |
| Liens externes | Corrects : `rel="noopener noreferrer"` sur les liens `target="_blank"` | `ProjectRawItemsPage.tsx:160`, `ProjectProcessedItemsPage.tsx:331`, `ProjectQualificationsPage.tsx:851`, `CollectionPlanDetailPage.tsx:998`, `ProjectInsightDashboardPage.tsx:893` |
| `window.open` | `noopener,noreferrer` | `api.ts:473` |
| Contenus collectés affichés | Via React (échappement automatique) | pages React |
| Sanitisation serveur | **Absente** pour les rapports | `reports.service.ts` |
| CSP | **Absente** | aucun middleware |

**Conclusion XSS :** la surface React est saine (pas de HTML brut). Le seul point d'injection réel est le générateur de rapports, et il est aggravé par le stockage des jetons en `localStorage` : un rapport empoisonné peut lire les jetons. **C'est la chaîne d'attaque la plus concrète du projet.**

### 11.3 CSRF

Aucun cookie n'est utilisé : `document.cookie`, `withCredentials`, `SameSite`, `httpOnly` = **0 occurrence**. Le CSRF est donc **sans objet aujourd'hui**. Il devient un sujet **obligatoire** dès la migration vers des cookies (§12), avec `SameSite=Lax` a minima, vérification `Origin`/`Referer` sur les mutations, et un jeton anti-CSRF si `SameSite=None` est nécessaire.

### 11.4 Fuites dans les erreurs

- Login : message générique, statut révélé seulement après authentification — **bon**.
- `ForbiddenException` métier : messages explicites (« Accès en lecture seule — modification non autorisée pour votre rôle »). Information utile à l'attaquant mais faible.
- `formatApiError` (`api.ts:4-19`) n'expose pas de stack.
- `ValidationPipe` global : erreurs 400 détaillées par champ — acceptable.

### 11.5 Secrets dans le code

| Élément | État |
|---|---|
| `JWT_SECRET` | Jamais en dur ; chargé depuis l'environnement, validé au démarrage |
| `SUPER_ADMIN_PASSWORD` | **Valeur de repli en dur** (F1) |
| `MISTRAL_API_KEY` / `GROQ_API_KEY` | Uniquement dans `.env.dev.example` (placeholders) ; `.env` et `.env.dev` ignorés par Git |
| Clés API des sources | En base, non chiffrées, renvoyées à l'API (F11) |
| Secrets frontend | Aucun |

## 12. Comparaison `localStorage` vs cookies `HttpOnly`

### Option A — JWT dans `localStorage` (état actuel)

**Avantages**
- Intégration triviale avec Axios (`api.ts:24-31`), aucune configuration CORS `credentials`.
- Aucune protection CSRF nécessaire.
- Fonctionne tel quel en dev derrière le proxy Vite.

**Inconvénients**
- **Lisible par tout JavaScript** : toute XSS (F3) exfiltre l'access token et le refresh token.
- **Persistant après fermeture** du navigateur (pas de notion de session).
- Aucun attribut de portée : le jeton est accessible à toutes les pages, y compris un rapport HTML ouvert en `blob:`.
- Pas de révocation possible sans appel serveur (F4).

### Option B — JWT dans cookie `HttpOnly`

**Avantages**
- Inaccessible au JavaScript : une XSS ne peut plus lire le jeton (elle peut encore agir dans la page, mais pas exfiltrer la session).
- `Secure`, `SameSite`, `Path` limitent la portée ; `Path=/auth/refresh` isole le refresh.
- Permet une vraie session navigateur (`Max-Age` court) et une révocation par simple suppression du cookie.

**Inconvénients / coûts**
- **CSRF devient obligatoire** : `SameSite=Lax` + vérification `Origin`/`Referer` sur toutes les mutations, jeton anti-CSRF si `SameSite=None`.
- **CORS avec credentials** : `enableCors({ origin, credentials: true })` + `withCredentials` côté Axios. Aujourd'hui **aucune** configuration CORS n'existe (F13) : c'est un chantier réel.
- En dev, Vite proxy same-origin : le cookie fonctionne sans CORS, mais la production doit être vérifiée.
- `Secure` impose HTTPS.
- Les rapports ouverts en `blob:` ne partagent pas les cookies si l'origine diffère — à tester.
- Impact sur `AdminPage` (`admin_token` séparé) et sur les appels directs `axios.post('/api/auth/refresh')`.

### Recommandation adaptée à VeilleAI (sans décider à votre place)

La configuration réelle — **application same-origin en dev via proxy, pas de CORS, pas de HTTPS constaté, un seul domaine** — rend la migration **techniquement simple mais pas gratuite**. Recommandation :

1. **Court terme (sans refonte)** : supprimer l'exposition F8/F11, échapper les rapports (F3), appeler `/auth/logout` (F4), ajouter un rate limit sur `admin/login` (F2) et supprimer les identifiants de repli (F1). Ces cinq actions ne changent pas l'architecture.
2. **Ensuite** : migrer l'**access token** vers un cookie `HttpOnly; Secure; SameSite=Lax` et conserver le refresh dans un cookie `Path=/auth/refresh`, avec protection CSRF. Le frontend n'a plus besoin de lire le jeton ; l'intercepteur devient inutile.
3. **Ne pas** migrer partiellement (access en cookie, refresh en `localStorage`) : le refresh resterait exfiltrable et prolongerait la session.

---

## 13. Recommandations classées par priorité

### P0 — à traiter avant toute exposition publique

1. **Supprimer les identifiants super-admin par défaut** (F1) : exiger les variables d'environnement au démarrage, comme `JWT_SECRET` ; stocker un hash bcrypt plutôt qu'un mot de passe en clair.
2. **Rate limiter et journaliser `POST /auth/admin/login`** (F2), avec verrouillage progressif.
3. **Échapper toutes les interpolations HTML des rapports** (F3) — échappement systématique de `& < > " '` — ou générer le rapport côté client avec React.
4. **Faire appeler `POST /auth/logout` par le frontend** (F4) avant de vider le stockage.
5. **Retirer `memberships[].organisation` (codes d'invitation) des réponses `login` et `me`** (F8).
6. **Retirer `api_key` des réponses de lecture de plan** (F11) et ne jamais le renvoyer au frontend.

### P1 — durcissement de session

7. **Vérifier le statut et l'existence de l'utilisateur** dans `JwtStrategy.validate` (cache court) et dans `refreshToken()` (F5, F6).
8. **Hasher les refresh tokens** en base (SHA-256) (F7).
9. **Protéger `/uploads`** par un contrôle d'accès authentifié (F10) — la roadmap T-3.5 le prévoit déjà.
10. **Ajouter `helmet` + CSP** (F12).
11. **Fixer `algorithms: ['HS256']`** (F14).
12. **Réduire la durée de l'access token** (15–60 min) une fois le refresh fiabilisé.

### P2 — architecture cible

13. Migration cookies `HttpOnly` + CSRF + CORS credentials (§12).
14. Tests HTTP de sécurité des sessions (T-2.6) : 401 sans jeton, 401 après logout, 401 après suspension, 403 inter-tenant.
15. UI de révocation multi-appareils (T-2.7).
16. MFA pour le super-admin.
17. RLS PostgreSQL (T-9.1) en défense en profondeur.

### P3 — hygiène

18. DTO typés sur les routes auth (F15).
19. Comparaison constant-time pour le super-admin (F16).
20. Corriger l'incohérence documentaire `pdf-parse` (T-3.1 annoncé `✅`, dépendance absente).

## 14. Questions et décisions à prendre par OpenCode

1. **Topologie de production** : frontend et API sont-ils servis sur la **même origine** ? La réponse conditionne le choix cookie/CORS et l'urgence de F13. *Actuellement `NON VÉRIFIÉ`.*
2. **Le super-admin est-il réellement utilisé en production ?** Si oui, F1 est un incident à traiter immédiatement. Si non, la route devrait être désactivée hors environnement d'administration.
3. **Les codes d'invitation doivent-ils être visibles par un `LECTEUR` ?** Si non, F8 est une correction de logique métier, pas seulement de payload.
4. **Les clés API des sources sont-elles encore nécessaire côté client ?** Si non, F11 se corrige par un `select` Prisma explicite.
5. **Quel niveau de preuve attendu pour T-0.5 ?** Tests supertest avec base réelle ou mocks ? Aucun test HTTP de session n'existe aujourd'hui.
6. **Faut-il conserver `localStorage` à court terme ?** Si oui, une CSP stricte devient la seule mitigation partielle (elle ne protège pas d'une XSS stockée de même origine).
7. **Le rapport HTML doit-il rester ouvert en `blob:` ?** Une URL serveur authentifiée avec `Content-Disposition` et CSP serait plus sûre.
8. **La migration T-5.10 est-elle appliquée dans tous les environnements ?** La doc dit « local uniquement » ; `NON VÉRIFIÉ` ici (aucun accès base).

---

## 15. Historique des actions de cette session

| # | Action | Nature | Résultat |
|---|---|---|---|
| 1 | `git status --porcelain`, `git diff --stat`, `git log` | lecture | 28 fichiers suivis modifiés, ~48 non suivis, 0 staged |
| 2 | Lecture de `backend/src/auth/*` (service, controller, strategy, module, guards, utils, DTO, spec) | lecture | Architecture auth reconstituée |
| 3 | Lecture de `frontend/src/services/api.ts`, `AuthContext.tsx`, `LoginPage.tsx`, `ProfilePage.tsx`, `AdminPage.tsx`, `Layout.tsx` | lecture | Parcours complet + stockage |
| 4 | Recherche exhaustive `localStorage` / `sessionStorage` / `document.cookie` | lecture | 31 occurrences, 6 fichiers |
| 5 | Recherche `dangerouslySetInnerHTML` / `innerHTML` / `target="_blank"` | lecture | 0 HTML brut ; liens externes corrects |
| 6 | Recherche `enableCors` / `helmet` / `cookieParser` / `withCredentials` / `SameSite` / `httpOnly` | lecture | 0 occurrence |
| 7 | Lecture `main.ts`, `app.module.ts`, `admin.controller.ts`, `org-access.service.ts`, `schema.prisma` (auth) | lecture | Guards, throttling, CORS, modèles |
| 8 | Lecture `reports.service.ts`, `collection-plans.service.ts` | lecture | XSS stocké F3, clé API F11 |
| 9 | Contrôle des fichiers `.env` versionnés (clés uniquement, valeurs masquées) | lecture | Aucun secret versionné |
| 10 | `npx jest src/auth --runInBand` | **exécution** | 2 suites / 16 tests PASS |
| 11 | Rédaction du présent document | écriture | `docs/2026-12-11-PASSATION_FREEBUFF_OPENCODE.md` |

**Aucune** modification de code, configuration, base, dépendance ou fichier existant. **Aucun** commit, push, migration, accès VPS/production, test offensif ou extraction de jeton réel.

---

## 16. Tableau final

| Sujet | État actuel | Risque | Action recommandée | Priorité |
|---|---|---|---|---|
| Super-admin (identifiants) | Repli codé en dur, route non throttlée | Compromission totale | Variables obligatoires + bcrypt + rate limit | **P0** |
| Déconnexion | Locale seulement | Session zombie 7 j | Appeler `/auth/logout` | **P0** |
| Échappement des rapports | Absent | XSS stocké → vol de jetons | Échapper ou rendre côté client | **P0** |
| Codes d'invitation | Renvoyés à tous les membres | Élévation de privilèges | Retirer `organisation` des réponses | **P0** |
| Clé API des sources | Renvoyée aux lecteurs | Fuite de secrets | `select` explicite | **P0** |
| Access token | `localStorage`, 24 h | XSS, pas de révocation | Cookie `HttpOnly` (cible) | **P1** |
| Refresh token | `localStorage` + base en clair, 7 j | Vol + fuite base | Cookie `HttpOnly` + hash | **P1** |
| Statut du compte | Non vérifié (JWT et refresh) | Suspension contournée | Vérifier en base/cache | **P1** |
| `uploads/` | Statique public | Fuite de documents | Accès authentifié | **P1** |
| En-têtes / CSP | Absents | Facilite XSS | `helmet` + CSP | **P1** |
| CORS | Non configuré | Inutilisable hors same-origin | Décider selon la topologie prod | **P1** |
| CSRF | Sans objet (pas de cookie) | Deviendra obligatoire | Concevoir avec la migration cookie | **P1** |
| Tests de session | Absents (2 suites unitaires) | Régressions invisibles | Supertest 401/403/refresh | **P1** |
| RLS PostgreSQL | Absent | Isolation applicative seule | Défense en profondeur | **P2** |
| MFA super-admin | Absent | Mot de passe unique | Ajouter MFA | **P2** |
| DTO auth | `@Body() any` | Surface inutile | DTO typés | **P3** |
| Doc `pdf-parse` | Annoncée `✅`, absente | Fausse impression de couverture | Corriger la roadmap | **P3** |
| P7 sur lot neuf | Non validé | — | Autorisation d'écriture + collecte | **P1** |

> **Ce document n'affirme aucun test qu'il n'a pas exécuté.** Les seuls résultats frais sont les 16 tests `src/auth`. Toute reprise doit commencer par rejouer la suite complète et vérifier les constats F1–F17 sur le code courant, car le worktree est non commité et peut évoluer.
