# Audit — Périmètres dynamiques VeilleAI & accès GitHub

**Date** : 2026-12-08
**Mode** : lecture seule — **aucune modification de code**, **aucune modification GitHub**, **aucun commit/push**, aucun secret affiché.
**Références de code** : `backend/src/qualification/`, `backend/src/perimeters/`, `backend/src/projects/`, `backend/src/collection-engine/`, `backend/prisma/schema.prisma`, `frontend/src/pages/wizard/CreateProjectWizard.tsx`, `frontend/src/pages/projects/ProjectDetailPage.tsx`.
**Références d'exploitation** : `SYSTEM.md` (§11), `docs/ETAT_AVANCEMENT_VEILLEAI.md`, `docs/JOURNAL_T0_7_CHECKPOINT_GIT_2026-12-07.md`.

> Ce document ne remplace pas une décision : il constate l'état réel du code, distingue ce qui **existe** de ce qui **fonctionne réellement**, et propose une architecture cible. Il ne l'implémente pas.

---

## 0. Résumé exécutif

| Sujet | Verdict court |
|---|---|
| Création d'un périmètre libre (nom arbitraire, sans liste imposée) | ✅ **Vrai** — aucune liste blanche, aucun filtre géographique à la création |
| Liste statique `KNOWN_COUNTRY_TERMS` | ⚠️ **Ne limite pas les périmètres** ; n'influence **que le libellé de raison** (`OUT_OF_SCOPE` vs `UNKNOWN`), **jamais la décision** |
| Alias / ISO / niveau de périmètre | ❌ **Capacité morte** : le schéma et le moteur les lisent, **aucune API ni UI ne les écrit** |
| Projet purement sectoriel / technologique / commercial sans géographie | ⚠️ **Créable et collectable**, mais **ne peut jamais obtenir `KEEP`** en qualification |
| Projet avec un pays non répertorié (Kenya, Japon…) | ⚠️ Pas de faux `EXCLUDE`, mais **`REVIEW` systématique** tant qu'aucun alias n'est saisi — or les alias ne sont pas saisissables |
| Dépôt GitHub | ✅ **Public**, compte `bennoomenfaker`, permissions **admin**, 0 fork |
| Passage en privé | ⚠️ **Possible techniquement**, mais **casse le déploiement prod** (`/srv/veille` fait `git reset --hard origin/main`) et **coupe ChatGPT** (accès par URL publique) |

---

## 1. Méthode et fichiers examinés

Lecture intégrale des fichiers suivants (aucune exécution de code métier, aucune connexion prod) :

- `backend/src/qualification/geo-matcher.ts`, `keyword-matcher.ts`, `competitor-matcher.ts`, `scoring.ts`, `qualification.engine.ts`, `qualification-config.ts`, `qualification.service.ts`, `qualification.types.ts`, `__tests__/06-geography.spec.ts` et fixtures ;
- `backend/src/perimeters/perimeters.service.ts`, `perimeters.controller.ts`, `dto/create-perimeter.dto.ts` ;
- `backend/src/projects/projects.service.ts`, `projects.controller.ts` ;
- `backend/src/collection-engine/collection.manager.ts`, `filters/keyword.filter.ts` ;
- `backend/prisma/schema.prisma` (`ProjectPerimeter`, `HypothesisPerimeter`, `Scope`, `ProjectKeyword`, `Competitor`, enums `PerimeterType`, `PerimeterLevel`, `QualificationDecision`) ;
- `frontend/src/pages/wizard/CreateProjectWizard.tsx`, `frontend/src/pages/projects/ProjectDetailPage.tsx` ;
- `backend/src/app.module.ts` (montage de `QualificationModule`) ;
- côté GitHub : `git remote -v`, `gh auth status`, `gh api repos/…`, config MCP `~/.config/opencode/opencode.json`, `~/.config/kilo/kilo.jsonc` (**lecture des clés uniquement, valeurs jamais affichées**), `git ls-files`, `.github/workflows/ci.yml`, `SYSTEM.md`.

---

# MISSION 1 — Liberté réelle des périmètres

## 2. Constats vérifiés

### 2.1 La création est bien libre (aucune liste imposée)

- `CreatePerimeterDto` (`backend/src/perimeters/dto/create-perimeter.dto.ts`) valide : `name` = chaîne non vide libre, `type` ∈ {`GEOGRAPHIC`, `SECTORAL`}, `value` optionnel, `parent_id`/`objective_id`/`axis_id` optionnels. **Aucune liste blanche de pays, de secteurs ou de valeurs.**
- `PerimetersService.createPerimeter` (`perimeters.service.ts:57-71`) écrit `name`, `type`, `value`, `project_id`, `objective_id`, `axis_id`. Aucun contrôle géographique.
- UI : `CreateProjectWizard.tsx:638-642` (sélecteur Géographique/Sectoriel, champ nom libre) et `ProjectDetailPage.tsx:653-663` (nom libre + valeur libre, placeholder « Afrique subsaharienne »).
- Un projet est créé **sans périmètre** (`projects.service.ts:33-62`) ; les périmètres s'ajoutent ensuite via `POST /projects/:projectId/perimeters` (`perimeters.controller.ts:20`).

**Conclusion 2.1** : « Tunisie », « Maghreb », « monde », « fintech », « Tunisair », « IA générative » sont tous **acceptés**. La liberté de création est réelle.

### 2.2 `KNOWN_COUNTRY_TERMS` : rôle réel, et preuve qu'elle ne limite rien

`geo-matcher.ts:33-58` contient **24 termes** (formes pleines normalisées) :
`algerie, arabie saoudite, belgique, canada, cote d ivoire, egypte, emirats arabes unis, espagne, etats unis, france, grece, italie, libye, luxembourg, maroc, mauritanie, pays bas, portugal, qatar, royaume uni, senegal, suisse, tunisie, turquie`.

Chaîne exacte :

1. `matchGeography` filtre d'abord les périmètres `GEOGRAPHIC` ; **si aucun n'est configuré → `configured=false`**.
2. Il cherche les termes du projet (`normalizedValue` + `aliases` + `isoCode`) dans le texte → `DIRECT`.
3. Sinon, il parcourt `KNOWN_COUNTRY_TERMS` (`:138`) uniquement pour savoir si le document parle d'un **pays connu mais non configuré** → `OUT_OF_SCOPE` ; sinon `UNKNOWN` (`:152`).

Or la décision du moteur (`qualification.engine.ts:179-201`) ne teste que :

```
requiredSatisfied / strongSignal
geoDecision === 'DIRECT'   → KEEP
geoDecision === 'INDIRECT' → KEEP si allowIndirectGeoKeep
sinon                      → REVIEW
```

`OUT_OF_SCOPE` **n'apparaît dans aucune branche de décision** : il sert seulement à produire la raison `GEO_OUT_OF_SCOPE` (`:233-241`) et, via `geoScore=0` (`scoring.ts:69`), à ajouter éventuellement `LOW_RELEVANCE` (raison informative, `:285-295`, qui ne change pas la décision).

**Preuve** : `06-geography.spec.ts:31-46` attend `OUT_OF_SCOPE` **et** `decision='REVIEW'`. Une mention « Maroc » avec un périmètre « Tunisie » ne donne donc **jamais** `EXCLUDE`.

**Conclusion 2.2** : la liste statique **ne restreint aucun périmètre**. Elle est un artefact d'explicabilité (et une source de libellés trompeurs), pas un filtre. Elle peut être supprimée sans changer une seule décision.

### 2.3 Alias, ISO, niveau : le moteur les lit, personne ne les écrit

- Schéma `ProjectPerimeter` (`schema.prisma:247-268`) : `normalized_value`, `aliases String[]`, `level PerimeterLevel?`, `iso_code`, `is_active`.
- Le moteur les consomme : `qualification-config.ts:178-202` (mapping), `geo-matcher.ts:64-70` (`candidatesFor` : `normalizedValue`, `aliases`, `isoCode`).
- **Écritures réelles** :
  - `PerimetersService.createPerimeter` n'écrit **ni** `aliases`, **ni** `iso_code`, **ni** `level`, **ni** `normalized_value` ;
  - aucune route `PATCH`/`PUT` sur un périmètre (contrôleur : `POST`, `GET`, 2 × `POST/DELETE` hypothèse, `DELETE`) ;
  - `duplicateProject` (`projects.service.ts:404-407`) ne recopie que `name`, `type`, `value` → **perte des alias même si saisis en base** ;
  - seuls les tests écrivent `normalized_value` (`__tests__/08-history-idempotency.spec.ts:108`).
- UI : `grep -ri alias frontend/src` → **aucune gestion d'alias de périmètre** (seule occurrence : un commentaire « Aliases pour compatibilité » dans `services/api.ts:254`).

**Conclusion 2.3** : la personnalisation des alias — exigence centrale de votre objectif — est **inexistante en pratique**. Aujourd'hui, seul le **nom exact** (et la `value`) d'un périmètre est reconnu.

### 2.4 Le moteur dépend-il d'une liste statique de pays ou de régions ?

Non pour **matcher** un périmètre : la correspondance se fait sur les termes du projet (`geo-matcher.ts:64-70`). Oui pour **nommer** le hors-périmètre (`KNOWN_COUNTRY_TERMS`). Aucune autre liste de pays/régions n'existe dans le backend (vérifié : `grep -riE "tunisie|maroc|algerie|maghreb"` ne renvoie que `geo-matcher.ts` et des fixtures de test).

Limites structurelles réelles, elles, codées en dur :

| Élément | Effet |
|---|---|
| `enum PerimeterType { GEOGRAPHIC, SECTORAL }` (`schema.prisma:48-51`) | Deux catégories seulement ; un périmètre « technologique » doit être rangé en `SECTORAL` |
| `enum PerimeterLevel` (`:621-627`) | `COUNTRY/REGION/CITY/MARKET/CUSTOM` **jamais utilisé** (ni API, ni moteur, ni UI) |
| `ProjectPerimeter.parent_id` accepté par le DTO mais **ignoré** par `createPerimeter` | Hiérarchie (Maghreb ⊃ Tunisie) impossible à exprimer |
| Aucun concept « monde / global / pas de contrainte géo » | Un projet sans géographie ne peut pas être traité comme « global » (voir 2.6) |

### 2.5 Un projet sectoriel / technologique / commercial fonctionne-t-il ?

**Collecte : oui.** `collection.manager.ts:496-505` injecte dans les mots-clés de contexte `project.keywords`, **tous** les `project.perimeters` (nom **et** valeur, quel que soit le type) et les périmètres d'hypothèse. Le filtre d'inclusion est un **OU** (`filters/keyword.filter.ts:6-13` : `lower.some(...)`) : les périmètres **élargissent** la collecte, ils ne la restreignent pas.

**Qualification : non.** Deux verrous indépendants :

1. **`KEEP` exige `geoDecision === 'DIRECT'`** (`engine:197`). Sans périmètre `GEOGRAPHIC` correspondant → `UNKNOWN` → `REVIEW`. Un projet « fintech » ou « IA générative » sans géographie **ne peut jamais produire `KEEP`** ; `allowIndirectGeoKeep` ne sauve rien (il ne couvre que `INDIRECT`).
2. **`REQUIRED` est insaisissable** : la config lit la table `ProjectKeyword` (`qualification.service.ts:108-122`) ; or **aucune écriture `projectKeyword.*` n'existe hors tests** et **aucun contrôleur** n'expose cette table. Sans `REQUIRED`, la branche `!requiredConfigured` (`engine:192-193`) force `REVIEW`, même quand la géographie est `DIRECT`.

**Conclusion 2.5** : dans l'état actuel, un projet sectoriel/commercial **fonctionne pour créer et collecter**, mais sa qualification est **mécaniquement bloquée en `REVIEW`** (au mieux), et le moteur n'est de toute façon **exposé par aucune route** (`aucun controller` dans `qualification/`, `QualificationService` injecté nulle part hors module). C'est cohérent avec l'absence d'écriture constatée : `DocumentQualification` est vide en base locale (dernier contrôle) et aucune API ne peut l'alimenter.

### 2.6 Faux négatifs géographiques : où sont-ils réellement ?

| Mécanisme | Faux négatif ? | Détail |
|---|---|---|
| `EXCLUDE` automatique sur pays hors périmètre | **Non** | `autoExclude` par défaut `false` (`qualification-config.ts:217`) et `OUT_OF_SCOPE` ne déclenche pas `EXCLUDE` |
| Filtre de collecte | **Non** | OU, les périmètres élargissent |
| `KEEP` impossible si pays non listé | **Oui, mais sous forme de `REVIEW`, pas de perte** | Le document est conservé ; il n'est jamais classé automatiquement |
| Périmètre « Afrique » + document « Kenya » | **Oui** | « afrique » absent du texte → `UNKNOWN` → `REVIEW` (sauf alias `Kenya`, impossible à saisir — cf. 2.3) |
| Périmètre « monde » | **Oui** | Un document sans le mot « monde » → `UNKNOWN` → `REVIEW` |
| Précision (faux positifs) | Risque réel | Les noms de périmètres injectés comme mots-clés de collecte font passer un article **mentionnant seulement le pays**, hors sujet sectoriel |

**Conclusion 2.6** : le risque n'est pas la **suppression** de documents, c'est la **paralysie du tri automatique** : tout ce qui n'est pas explicitement nommé finit en `REVIEW`, et l'utilisateur ne peut pas corriger par des alias.

### 2.7 Autres incohérences constatées (à corriger, pas corrigées ici)

1. `parent_id` accepté puis ignoré (DTO vs service).
2. `duplicateProject` perd `aliases`/`iso_code`/`level`.
3. `PerimeterLevel` mort.
4. `Scope` (modèle) jamais utilisé — doublon historique de `ProjectPerimeter`.
5. Vocabulaire incohérent : `ProjectKeyword.group` = `REQUIRED/CONTEXT/EXCLUDED` vs `CollectionPlanKeyword.keyword_type` = `INCLUDE/PRINCIPAL/EXCLUDE` (déjà consigné en §D.6 de `PASSATION_AGENT_IA_VEILLEAI.md`).
6. `ProjectKeyword` et `Competitor` : **aucune écriture, aucun contrôleur** → les deux dimensions de qualification (mots-clés requis, concurrents) sont **inconfigurables**.

---

## 3. Architecture cible recommandée (à implémenter plus tard, sous décision)

### 3.1 Principes

1. **Le périmètre est une donnée du projet, pas une règle du moteur.** Aucun identifiant de pays, région, secteur ou entreprise dans le code.
2. **Les dictionnaires sont des enrichissements**, jamais des filtres : ils proposent des synonymes et des relations hiérarchiques, ils ne décident pas.
3. **Un périmètre non reconnu ne bloque pas** : il produit `UNKNOWN`/`REVIEW` **au pire**, et seulement si le projet a explicitement demandé une contrainte géographique bloquante.
4. **Chaque projet déclare sa politique** : « la géographie est-elle obligatoire pour `KEEP` ? », « faut-il un mot-clé requis ? », « seuil de pertinence ». Défauts explicites, surchargeables dans `Project.qualification_config`.
5. **Tout ce qui est lu doit être écrit** : si le moteur consomme `aliases`, `iso_code`, `level`, `parent_id`, l'API et l'UI doivent les produire et les modifier.

### 3.2 Modèle de données cible

```
model ProjectPerimeter {
  id              String   @id @default(uuid())
  project_id      String
  kind            PerimeterKind   // GEO | SECTOR | TECHNOLOGY | ORGANISATION | CUSTOM
  label           String          // « Maghreb », « fintech », « Tunisair »
  terms           String[]        // alias saisis par l'utilisateur (ancien `aliases`)
  parent_id       String?         // hiérarchie libre (Maghreb → Tunisie)
  external_codes  Json?           // { iso3166: "TN", nuts: "..." } — optionnel, jamais requis
  is_global       Boolean @default(false)  // « monde / pas de contrainte »
  is_exclusion    Boolean @default(false)  // périmètre d'exclusion explicite
  match_mode      MatchMode @default(CONTAINS)
  weight          Float   @default(1)
  is_active       Boolean @default(true)
}
```

- `kind` remplace l'enum à deux valeurs (ou l'étend sans casser : `GEOGRAPHIC`/`SECTORAL` restent acceptés en alias de `GEO`/`SECTOR`).
- `terms` est la **seule** source de reconnaissance, avec `label`. Les codes externes sont facultatifs.
- `is_global` : sentinelle explicite. Un projet sans périmètre géo **ou** avec un périmètre `is_global` → dimension géo **non applicable** (neutre), pas « inconnue ».

### 3.3 Moteur : politique de décision explicite

```
geoMode = project.qualification_config.geo_policy
        = REQUIRED | OPTIONAL | IGNORED   (défaut : OPTIONAL)

si geoMode = IGNORED ou aucun périmètre GEO ou is_global présent
    → geoStatus = NOT_APPLICABLE (n'empêche jamais KEEP)

si geoMode = REQUIRED
    → KEEP seulement si DIRECT (ou INDIRECT si autorisé)
    → OUT_OF_SCOPE seulement si un périmètre is_exclusion matche
    → sinon REVIEW (jamais EXCLUDE sans auto_exclude explicite)
```

- Supprimer `KNOWN_COUNTRY_TERMS` du chemin de décision. Si un libellé « pays hors périmètre » reste souhaité, il devient une **raison informative** calculée à part, sans effet.
- `OUT_OF_SCOPE` doit signifier « un périmètre d'**exclusion** explicite a matché », pas « un pays d'une liste interne apparaît ».
- `LOW_RELEVANCE` reste une raison, jamais un changement de décision silencieux.

### 3.4 Dictionnaires génériques (enrichissement uniquement)

- Emplacement : `backend/src/qualification/dictionaries/geo/*.json` (versionnés, avec source et date), chargés paresseusement.
- Contenu : synonymes multilingues (FR/EN/AR), codes ISO, relations `pays → région → continent`.
- Usage :
  1. **proposition** d'alias dans l'UI (« Tunisie » → suggérer `TN`, `Tunisia`, `تونس`) ;
  2. **expansion** d'un alias saisi vers ses variantes ;
  3. **remontée** d'une mention pays vers un périmètre région/continent **si et seulement si** l'utilisateur a défini cette hiérarchie (`parent_id`).
- Interdit : qu'un dictionnaire décide seul qu'un document est hors périmètre.

### 3.5 API à exposer

| Route | Rôle |
|---|---|
| `POST /projects/:id/perimeters` | créer (`kind`, `label`, `terms[]`, `parent_id`, `is_global`, `is_exclusion`, `match_mode`, `weight`) |
| `PATCH /perimeters/:id` | modifier libellé/alias/hiérarchie/poids/actif |
| `DELETE /perimeters/:id` | supprimer (déjà présent) |
| `POST /projects/:id/keywords` · `PATCH /keywords/:id` | mots-clés requis/contextuels/exclus (débloque `KEEP`) |
| `POST /projects/:id/competitors` · `PATCH` | concurrents (débloque la dimension concurrentielle) |
| `GET /projects/:id/qualification` | dernier état + raisons (après T-5.7) |

Contraintes : autorisation projet existante (`checkProjectAccess`), validation `class-validator`, normalisation serveur (`normalized_value` calculé, jamais fourni par le client).

### 3.6 UI

- Écran « Périmètres » : ajout libre, **alias multiples** (tags), hiérarchie (sélecteur de parent), case « monde / aucune contrainte géo », case « exclusion ».
- Aperçu immédiat : « ce périmètre reconnaîtra : *Tunisie, Tunisia, TN, تونس* ».
- Séparation claire géo / secteur / technologie / organisation — sans imposer de valeurs.

### 3.7 Migration et compatibilité

1. Ajouter les colonnes (`kind`, `terms`, `is_global`, …) et **rétro-remplir** : `terms = aliases`, `kind = GEO/SECTOR` selon `type`.
2. Garder `type`/`aliases` en lecture pendant une version (double écriture), puis déprécier.
3. Aucune migration prod sans passer par la procédure T-0.10 (ADR-011, `NO-GO` actuel).
4. Tests de non-régression sur les 100 tests existants + nouveaux cas §4.

---

## 4. Tests nécessaires (cas concrets, périmètres inconnus du dictionnaire)

À écrire dans `backend/src/qualification/__tests__/` (le moteur est pur, donc testable sans base) :

| # | Périmètre projet | Document | Attendu |
|---|---|---|---|
| T1 | `GEOGRAPHIC` « Kenya » (absent de toute liste) | titre « Nairobi startup funding » | `DIRECT`, `foundPerimeters=['kenya']`, `KEEP` si mot-clé requis satisfait |
| T2 | « Afrique de l'Est » + alias `Nairobi`, `Kenya` | « Kenya… » | `DIRECT` via alias |
| T3 | « Afrique de l'Est » **sans** alias | « Kenya… » | `UNKNOWN` → `REVIEW`, **jamais** `EXCLUDE` (document conservé) |
| T4 | `is_global = true` (« monde ») | document sans pays | `NOT_APPLICABLE`, `KEEP` autorisé |
| T5 | aucun périmètre géo + `geo_policy=OPTIONAL` | document sectoriel | `KEEP` autorisé (régression actuelle : `REVIEW`) |
| T6 | `SECTORAL` « fintech » + `REQUIRED` « paiement » | « paiement mobile » | `KEEP` (sans géographie) |
| T7 | `SECTORAL` « Tunisair » + alias « Tunisair Express » | « Tunisair Express… » | match secteur, score > 0 |
| T8 | « Tunisie » + exclusion « Maroc » | « Maroc… » | `OUT_OF_SCOPE` (issu de l'exclusion, pas d'une liste) |
| T9 | « Tunisie » (aucune exclusion) | « Maroc… » | `UNKNOWN`/`REVIEW` ; **aucune** raison `GEO_OUT_OF_SCOPE` |
| T10 | « Maghreb » parent de « Tunisie » | « Tunis… » | `DIRECT` sur `Tunisie`, remontée `Maghreb` |
| T11 | « IA générative » + alias EN « generative AI » | « generative AI… » | `DIRECT` secteur |
| T12 | « Land'Or » (marque) + alias | « Land'Or… » | match sans dictionnaire externe |
| T13 | Périmètre avec caractères spéciaux (`Côte d'Ivoire`, `R&D`) | texte correspondant | normalisation accents/apostrophes OK |
| T14 | Aucun périmètre, aucun mot-clé | document quelconque | `REVIEW` + `NO_QUALIFICATION_CONFIGURATION` |
| T15 | Non-régression | retirer `KNOWN_COUNTRY_TERMS` | **toutes** les décisions identiques (preuve que la liste ne décide rien) |

Tests d'API (e2e) : création d'un périmètre avec alias → relecture → alias présents ; `PATCH` alias → moteur les utilise ; duplication de projet → alias conservés ; tentative de périmètre sur un projet d'autrui → 403.

---

# MISSION 2 — Sécurité et accès GitHub

## 5. Constats vérifiés (aucun identifiant affiché)

### 5.1 Remote et visibilité

| Élément | Constat |
|---|---|
| Remote `origin` | `https://github.com/bennoomenfaker/Plateforme-de-veille-strat-gique-augment-e-par-l-IA.git` (fetch et push) |
| Visibilité API | `private: false`, `visibility: public` |
| Branche par défaut | `main` |
| Dépôt | créé 2026-06-01, `pushed_at` 2026-12-07, 1 336 Ko, **0 fork**, 1 star, **aucune licence** |
| Accès anonyme | `HTTP 200` sur `api.github.com/repos/...` → lisible sans authentification |
| Recherche GitHub | le dépôt apparaît dans la recherche publique (1 résultat) |

### 5.2 Authentification Git locale

| Mécanisme | Constat |
|---|---|
| `gh` CLI | **présent** (2.103.3), connecté au compte `bennoomenfaker` via **keyring** |
| Scopes du token `gh` | `gist`, `read:org`, `repo`, `workflow` — `repo` couvre lecture/écriture des dépôts **privés** |
| Helper Git | `credential.https://github.com.helper = !/home/himawari/.local/bin/gh auth git-credential` (global) |
| `~/.git-credentials` | **absent** |
| Clés SSH | `~/.ssh/id_rsa` + `.pub` présentes, `~/.ssh/config` présent — **non utilisées** par `origin` (HTTPS) |
| Variables `GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_PAT` | **absentes** de l'environnement |
| Lecture distante | `git ls-remote origin` → `refs/heads/main = 28acd21` (fonctionne) |

### 5.3 Permissions réelles sur le dépôt

`gh api repos/... --jq .permissions` → `{"admin":true,"maintain":true,"pull":true,"push":true,"triage":true}`.

Donc : lecture ✅, écriture du contenu ✅, création de branches ✅, création de PR ✅, **changement de visibilité ✅** (droit `admin`). Le compte voit **24 dépôts privés** via `gh` et **22** via le MCP GitHub (écart normal : index de recherche vs listing complet).

### 5.4 MCP GitHub — état par client

| Client | Configuration | Authentification | Verdict |
|---|---|---|---|
| **OpenCode** | `~/.config/opencode/opencode.json` → `mcp.github` = **remote** `api.githubcopilot.com`, en-tête `Authorization` | **jeton en clair dans le fichier**, fichier en mode `664` | ✅ fonctionne — test réel : `get_me` → `bennoomenfaker`, accès aux dépôts privés confirmé (22) |
| **Kilo Code** | `~/.config/kilo/kilo.jsonc` → `mcp.githubcopilot` remote `api.githubcopilot.com`, `enabled: true` ; provider `github` avec `apiKey` (modèle, pas MCP) | dépend de la session Copilot de Kilo ; fichier en mode `664` | ⚠️ **non vérifié en exécution** (ne peut l'être que depuis Kilo) |
| **ChatGPT** | aucune configuration locale visible | connexion GitHub côté ChatGPT, indépendante | ⚠️ **non vérifiable ici** ; aujourd'hui l'accès repose au minimum sur l'URL **publique** |

**Point de sécurité** : les deux fichiers de config contiennent des secrets en clair (`Authorization` OpenCode, `apiKey` GitHub/Kilo) et sont lisibles par le groupe et les autres utilisateurs (`664`). Ce n'est pas un défaut du dépôt, mais une exposition locale réelle.

### 5.5 Exposition actuelle du dépôt public

- **274 fichiers suivis**. `backend/.env` et `.env` sont **ignorés** (`.gitignore:14-15`) et **jamais apparus dans l'historique** (`git log --all -- .env` → vide).
- Seuls fichiers `.env*` suivis : `backend/.env.dev.example` (**placeholders**) et `frontend/.env.development` (`VITE_API_PROXY_TARGET` uniquement).
- Audit de motifs de secrets sur les 274 fichiers suivis (`sk-…`, `ghp_…`, `AIza…`, clés privées PEM, `xox…`) : **aucun résultat**.
- CI (`.github/workflows/ci.yml`) : `permissions: contents: read`, **aucun `secrets.*`**, pas de déploiement, pas de `git clone`.
- Attention locale (hors Git) : `backend/.env` est `664`, le `.env` racine est `777` — à corriger indépendamment du dépôt.

### 5.6 Conséquences vérifiées d'un passage en privé

| Conséquence | Preuve / raison | Impact |
|---|---|---|
| **Déploiement prod cassé** | `SYSTEM.md:283` : le VPS est mis à jour par `git reset --hard origin/main` dans `/srv/veille` | ⛔ **Bloquant** : un `fetch` anonyme sur un dépôt privé échoue. Il faut une **deploy key** ou un PAT sur le VPS (non vérifiable sans SSH) |
| MCP OpenCode | même compte, droit `admin` | ✅ continue de fonctionner |
| `gh` CLI + helper | scope `repo` | ✅ continue de fonctionner |
| Kilo (Copilot MCP) | même compte (à confirmer par test) | ✅ attendu, ⚠️ à vérifier |
| ChatGPT | accès actuel par URL publique | ⛔ perd l'accès sauf connecteur GitHub autorisé |
| CI GitHub Actions | dépôt privé ⇒ minutes décomptées du quota du compte (les dépôts publics sont gratuits) | ⚠️ coût/quotidien à surveiller |
| Forks existants | **0 fork** | ✅ aucun fork public ne subsiste |
| Historique | passe privé avec le dépôt | ✅ les anciens commits ne sont plus publics |
| Indexation / recherche de code | retirée pour les non-membres | ✅ gain de confidentialité |
| Badges/liens `raw.githubusercontent` | aucun trouvé dans les docs | ✅ pas de casse documentaire |

### 5.7 Risques de sécurité constatés (dépôt)

| Sévérité | Risque | Détail |
|---|---|---|
| **Élevée** | Secrets locaux lisibles (`664`) | jetons MCP en clair dans deux fichiers de config partagés en lecture |
| **Élevée** | Déploiement dépendant d'un clone anonyme | passage en privé = panne de mise à jour prod sans deploy key |
| Moyenne | Dépôt public sans licence | réutilisation non encadrée (choix, pas faille) |
| Moyenne | `.env` racine en `777` | altération locale triviale (hors Git) |
| Faible | Failles applicatives déjà connues | NEW-1 `/uploads` public, NEW-2 refresh tokens en clair, NEW-3 upload sans limite (T-0.8) — indépendantes de GitHub |

---

## 6. Permissions manquantes et actions à réaliser vous-même

1. **Décider** de la visibilité (aucune modification n'a été faite). Si privé : prévoir la deploy key **avant**.
2. Sur le VPS (action manuelle, hors de cette mission) : créer une **deploy key en lecture seule** (ou un PAT *fine-grained* `Contents: read` limité à ce dépôt) et l'associer au clone `/srv/veille` ; tester `git fetch` **avant** de basculer.
3. Restreindre les permissions locales : `chmod 600 ~/.config/opencode/opencode.json ~/.config/kilo/kilo.jsonc` (commande à exécuter par vous).
4. Envisager la **rotation** des jetons MCP exposés en clair (aucun jeton n'a été créé ni modifié ici).
5. Vérifier l'accès **Kilo** par un test réel (lister ce dépôt depuis la session Kilo).
6. Vérifier/renouveler le connecteur **ChatGPT** si vous voulez garder l'accès après passage en privé.
7. Si privé : surveiller le **quota Actions** (2 travaux : backend + frontend à chaque push) et la facturation éventuelle.
8. Corriger `chmod 664` → `600` sur `backend/.env` et `777` → `600` sur `.env` racine.
9. Ne pas oublier : `75d13ce` reste **local, non poussé** — un passage en privé ne le publie pas.

---

## 7. Conclusions

### A. VeilleAI respecte-t-elle réellement la liberté de création des périmètres ?

**Oui pour la création et la collecte, non pour la qualification — donc partiellement.**

- Un utilisateur peut créer n'importe quel périmètre (nom libre, valeur libre, deux catégories), sans liste imposée ni restriction à la Tunisie. La collecte utilise ces périmètres comme termes de recherche (filtre en **OU**), sans exclusion automatique.
- Mais le moteur de qualification **ne peut pas produire `KEEP`** sans un périmètre `GEOGRAPHIC` reconnu **et** un mot-clé `REQUIRED` — or les mots-clés requis **et les alias ne sont ni créables ni modifiables par l'API ou l'UI**. La liste statique de 24 pays ne limite rien (elle ne change même pas la décision), mais l'absence d'alias transforme chaque périmètre non littéral en `REVIEW` permanent.
- Un projet sectoriel, technologique, commercial ou « monde » est donc **fonctionnel pour collecter**, mais **jamais automatiquement qualifié**.

**Verdict** : liberté de *déclaration* ✅ ; liberté de *reconnaissance* ❌. L'architecture du §3 (alias éditables, `is_global`, politique `geo_policy`, dictionnaires d'enrichissement, CRUD mots-clés/concurrents) est nécessaire pour que la promesse fonctionnelle soit réelle.

### B. Pouvez-vous rendre le dépôt privé tout en conservant l'accès nécessaire (GitHub MCP, OpenCode, Kilo) ?

**Oui pour OpenCode et `gh` (même compte, droit `admin`, scope `repo`), sous trois conditions ; non sans préparation pour le reste.**

- ✅ **OpenCode** (GitHub MCP `api.githubcopilot.com`) et **`gh` CLI** continueront de fonctionner : même compte, accès aux dépôts privés déjà démontré (22 dépôts).
- ⚠️ **Kilo Code** : configuration Copilot MCP présente mais **non testée en exécution** ; à valider par un appel réel avant de basculer.
- ⛔ **Déploiement prod** : `/srv/veille` se met à jour via `git reset --hard origin/main` ; sans deploy key/PAT sur le VPS, le passage en privé **casse les mises à jour**. C'est le prérequis n° 1.
- ⛔ **ChatGPT** : l'accès actuel repose sur le dépôt public ; il faudra un connecteur GitHub autorisé, sinon l'accès est perdu.
- ⚠️ **CI** : les minutes Actions d'un dépôt privé sont décomptées du quota du compte.
- ✅ Aucun fork public (0), aucun secret dans les fichiers suivis, aucune dépendance à des liens `raw.githubusercontent`.

**Verdict** : passage en privé **recommandé** (réduction d'exposition, aucun fork, pas de secret suivi), mais **à condition** de (1) configurer l'accès Git du VPS, (2) valider Kilo, (3) décider du sort de ChatGPT, (4) surveiller le quota CI.

---

## 8. Limites de cet audit

Non vérifiable sans actions interdites dans cette mission :

- configuration Git et clés du **VPS** (`/srv/veille`) — nécessite SSH ;
- authentification réelle de **Kilo** et de **ChatGPT** — nécessite leurs sessions ;
- licence/plan GitHub exact (`plan` non exposé par l'API pour ce compte) ;
- comportement du moteur sur les données de production (aucune connexion, `DocumentQualification` vide) ;
- qualité des 469 `EnrichedItem` de prod.

Aucune commande destructive, aucun `sudo`, aucun commit, aucun push, aucune modification GitHub, aucun fichier de code touché.
