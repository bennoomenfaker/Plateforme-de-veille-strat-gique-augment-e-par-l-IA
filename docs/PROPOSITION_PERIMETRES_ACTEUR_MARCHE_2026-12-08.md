# Proposition — Périmètres obligatoires, acteur et marché

> **Date** : 2026-12-08 (révision 2 après arbitrage utilisateur)
> **Statut** : **spécification fonctionnelle de référence de niveau 2**
> (évolutions fonctionnelles), **non prioritaire**. Elle ne remplace ni ne
> déplace T-0.6, T-0.3 ou T-0.9. Aucun code applicatif, aucun schéma, aucune
> migration, aucune donnée, aucun commit ni push n'a été produit. L'implémentation
> reste subordonnée à une décision explicite de lancement.
> **Objet** : corriger l'arbitrage des périmètres de VeilleAI en distinguant le
> **territoire surveillé**, la **localisation de l'acteur** et les **marchés
> d'activité de l'acteur**, afin d'éviter les faux négatifs du moteur de
> qualification.
> **Documents liés** : `PASSATION_AGENT_IA_VEILLEAI.md`,
> `AUDIT_PERIMETRES_DYNAMIQUES_ET_ACCES_GITHUB.md`,
> `FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md`,
> `ETAT_AVANCEMENT_VEILLEAI.md`, `ROADMAP_GLOBALE_VEILLEAI.md`,
> `DECISIONS_ARCHITECTURE_VEILLEAI.md`.
> **Décision antérieure révisée** : `AUDIT_PERIMETRES_DYNAMIQUES_ET_ACCES_GITHUB.md`
> §3.3 recommandait `geo_policy = OPTIONAL` et `NOT_APPLICABLE`. La présente
> proposition retient `perimeter_policy = REQUIRED` (complétude) et
> `geo_signal = POSITIVE_ONLY` (la géographie ne bloque pas un `KEEP`).

---

## 0. Décisions validées le 2026-12-08

| # | Décision | Portée |
|---|---|---|
| 1 | `perimeter_policy = REQUIRED` | ≥ 1 territoire surveillé **et** ≥ 1 secteur actifs pour rendre le projet éligible à la qualification |
| 2 | `geo_signal = POSITIVE_ONLY` | L'absence de mention géographique n'empêche jamais un `KEEP` |
| 3 | Projet incomplet | Créable et collectable ; qualification = `CONFIG_INCOMPLETE`, **aucune décision persistée** |
| 4 | `KEEP = sectorSignal AND (marketSignal OR actorMarketIntersect)` | Un concurrent à marchés **inconnus** ne produit jamais `KEEP` seul |
| 5 | `country_code` ≠ `operating_market_codes` ≠ territoires surveillés | Trois données distinctes ; la localisation n'exclut jamais |
| 6 | Migration additive §9 | **Préparation et tests locaux uniquement**, tâche séparée ; pas de prod, pas de commit/push |
| 7 | Ordre | `T-5.7 → CRUD config → T-5.12a → T-5.11 → T-5.12b` |
| 8 | `UNRESTRICTED` = `kind String` extensible | Vocabulaire serveur contrôlé + `CUSTOM` ; `type` conservé temporairement |

### 0.1 Placement dans la roadmap

Ce document est une **spécification de référence**, pas une priorité. L'ordre de
référence du projet reste :

1. **T-0.6** — sauvegarde/restauration (opérations de production restantes) ;
2. **T-0.3** — migrations de production (`NO-GO` tant que P1–P9 ne sont pas levés) ;
3. **T-0.9** — persistance des fichiers uploadés ;
4. **T-5.7** — qualification API/UI (prochain chantier applicatif) ;
5. CRUD de configuration ;
6. **T-5.12a** — correction de la logique géographique ;
7. **T-5.11** — intégration au pipeline ;
8. **T-5.12b** — extension de schéma (migration additive, locale).

La préparation locale de T-5.7 ne vaut **aucune** autorisation pour T-0.6, T-0.3,
T-0.9, ni pour la production. Le présent sous-chantier ne démarre que sur
instruction explicite.

**Précision sur la dimension « concurrentielle »** : les concurrents sont déjà
portés par le modèle `Competitor` (nom, alias, site, `country_code`,
`operating_market_codes`) et ne font pas partie du catalogue `kind`. Ajouter une
valeur `COMPETITIVE` à `kind` créerait un doublon fonctionnel ; à décider
explicitement si un axe « concurrentiel » distinct est réellement souhaité.

---

## 1. Ce que fait réellement le moteur aujourd'hui

### 1.1 Trois défauts de conception confirmés

| Mécanisme actuel | Effet réel | Problème |
|---|---|---|
| `KEEP` exige `geoDecision === 'DIRECT'` (`qualification.engine.ts:197`) | Un document doit **citer littéralement** un nom de périmètre géo | Un concurrent français actif en Tunisie, dont l'article ne dit pas « Tunisie », finit en `REVIEW` → **faux négatif** |
| `!requiredConfigured → REVIEW` (`:192`) | Sans mot-clé `REQUIRED` (table sans CRUD), aucun `KEEP` possible | `KEEP` structurellement inatteignable |
| `KNOWN_COUNTRY_TERMS` (24 pays) | Ne change **aucune décision** : `OUT_OF_SCOPE` n'apparaît dans aucune branche ; il ne sert qu'au libellé `GEO_OUT_OF_SCOPE` et au score | Le seul pays non listé produit `UNKNOWN` → `REVIEW` ; un pays listé produit une raison **trompeuse** |

### 1.2 Ce qui manque conceptuellement

Le moteur ne distingue pas :

- le **territoire surveillé** (donnée du projet) ;
- la **localisation de l'acteur** (attribut du concurrent) ;
- la **zone d'activité de l'acteur** (attribut du concurrent).

Aujourd'hui, tout pays mentionné est traité comme un indice de portée géographique
du **document**. C'est exactement l'amalgame qui produit les faux négatifs décrits.

### 1.3 Alias, `parent_id`, niveaux

- `aliases`, `iso_code`, `level`, `normalized_value` sont **lus** par le moteur
  (`geo-matcher.ts:64-70`, `qualification-config.ts:178-202`).
- **Personne ne les écrit** : `createPerimeter` n'écrit que
  `name/type/value/project_id/objective_id/axis_id` ; pas de `PATCH`/`PUT`.
- `parent_id` est accepté par le DTO puis **ignoré** — et **absent du schéma**.
  La hiérarchie « Maghreb ⊃ Tunisie » est donc impossible aujourd'hui, même en base.
- `duplicateProject` ne recopie que `name/type/value` → perte d'alias.

### 1.4 Collecte

`buildContextKeywords` injecte **tous** les périmètres (nom + valeur) et le filtre
est un **OU** (`keyword.filter.ts`). La géographie **élargit** donc la collecte ;
elle n'exclut rien. C'est sain, mais cela génère du bruit qu'aucune qualification
ne filtre aujourd'hui.

---

## 2. Modèle conceptuel cible

| Notion | Où elle vit | Rôle dans la décision |
|---|---|---|
| **Territoire surveillé** | `ProjectPerimeter` (`kind = GEOGRAPHIC`, `role = WATCHED_MARKET`) | Signal **positif** ; condition de **complétude** (≥ 1) |
| **Secteur** | `ProjectPerimeter` (`kind = SECTORAL`) | Signal **positif** ; condition de **complétude** (≥ 1) |
| **Localisation de l'acteur** | `Competitor.country_code` | **Jamais un filtre d'exclusion** ; information de contexte |
| **Marchés d'activité de l'acteur** | `Competitor.operating_market_codes` | Permet `KEEP` via un acteur configuré, sans mention du territoire |
| **Exclusion explicite** | `ProjectPerimeter` (`role = EXCLUSION`) | Seul mécanisme pouvant produire `OUT_OF_SCOPE` |

**Règle structurante** : *« périmètre obligatoire » = obligation de **configuration
du projet**, jamais obligation de **mention dans chaque document**.*

Conséquence : la géographie est une **condition d'éligibilité du projet** et un
**signal positif**, pas une frontière appliquée au document.

---

## 3. Règle KEEP définitive

```text
KEEP  ⇔  sectorSignal AND ( marketSignal OR actorMarketIntersect )
```

avec :

| Symbole | Définition formelle |
|---|---|
| `sectorSignal` | ≥ 1 terme (nom, alias) d'un périmètre `SECTORAL` actif trouvé dans titre/contenu |
| `marketSignal` | ≥ 1 terme (nom, alias, `iso_code`) d'un périmètre `GEOGRAPHIC` `WATCHED_MARKET` actif trouvé dans titre/contenu/URL |
| `actorMatch` | nom, alias ou domaine d'un `Competitor` actif trouvé |
| `actorMarketKnown` | `Competitor.operating_market_codes` non vide **et** au moins un code exploitable |
| `actorMarketIntersect` | `actorMatch` ∧ `actorMarketKnown` ∧ `operating_market_codes ∩ watchedMarketCodes ≠ ∅` |
| `watchedMarketCodes` | union des `iso_code` (alpha-2, normalisés majuscules) des périmètres `GEOGRAPHIC` `WATCHED_MARKET` actifs |

**Règles de sûreté :**

1. `actorMatch` **seul** ne suffit jamais : `sectorSignal` est obligatoire.
   Les `ProjectKeyword` (`REQUIRED`/`CONTEXT`) restent des signaux **diagnostiques**
   et des raisons : ils ne remplacent pas `sectorSignal` et leur absence ne bloque
   plus un `KEEP` (fin de `REQUIRED_GATE`).
2. `actorMatch` à marchés inconnus → `REVIEW` + `ACTOR_MARKET_UNKNOWN`, **jamais `KEEP`**.
3. `country_code` n'entre **jamais** dans une décision d'exclusion.
4. `EXCLUDE` n'existe que via un périmètre `EXCLUSION` explicite **et**
   `auto_exclude = true` **et** absence de signal positif fort (sinon conflit → `REVIEW`).
5. `OUT_OF_SCOPE` n'existe que via une exclusion explicite.
6. Un périmètre `GEOGRAPHIC` sans `iso_code` ne peut pas alimenter
   `actorMarketIntersect` : il ne sert qu'à `marketSignal` (limite documentée,
   l'UI suggère le code pays).
7. Aucune décision n'est écrite si la configuration est incomplète.

---

## 4. Tableau complet des décisions

Ordre d'évaluation strict (la première ligne satisfaite s'applique).

| # | Condition | Décision | Raisons |
|---|---|---|---|
| 0 | < 1 territoire surveillé actif **ou** < 1 secteur actif | **aucune décision** | `CONFIG_INCOMPLETE` (réponse API 409 en qualification directe) |
| 1 | `exclusionMatched` ∧ `auto_exclude` ∧ ¬`sectorSignal` ∧ ¬`marketSignal` ∧ ¬`actorMarketIntersect` | `EXCLUDE` | `EXCLUSION_MATCHED` |
| 2 | `exclusionMatched` ∧ `auto_exclude` ∧ (`sectorSignal` ∨ `marketSignal` ∨ `actorMarketIntersect`) | `REVIEW` | `EXCLUSION_CONFLICT` |
| 3 | `exclusionMatched` ∧ ¬`auto_exclude` | `REVIEW` | `EXCLUSION_MATCHED` + `EXCLUDE_DISABLED` |
| 4 | `sectorSignal` ∧ (`marketSignal` ∨ `actorMarketIntersect`) | `KEEP` | `SECTOR_MATCHED` + (`MARKET_DIRECT` ∨ `MARKET_VIA_ACTOR`) |
| 5 | `sectorSignal` ∧ ¬`marketSignal` ∧ `actorMatch` ∧ ¬`actorMarketKnown` | `REVIEW` | `ACTOR_MARKET_UNKNOWN` |
| 6 | `sectorSignal` ∧ ¬`marketSignal` ∧ `actorMatch` ∧ `actorMarketKnown` ∧ ¬`actorMarketIntersect` | `REVIEW` | `ACTOR_OUTSIDE_MARKETS` |
| 7 | (`marketSignal` ∨ `actorMarketIntersect`) ∧ ¬`sectorSignal` | `REVIEW` | `SECTOR_MISSING` |
| 8 | `sectorSignal` ∧ ¬`marketSignal` ∧ ¬`actorMatch` | `REVIEW` | `MARKET_UNKNOWN` |
| 9 | Aucun signal | `REVIEW` | `NO_SIGNAL` |

**Raisons informatives** (jamais décisionnelles) : `ACTOR_LOCATION_OUTSIDE`
(information de contexte), `LOW_RELEVANCE`, `LANGUAGE_MISMATCH`,
`COMPETITOR_MATCH`, `PERIMETERS_NOT_CONFIGURED`, `KEYWORDS_NOT_CONFIGURED`.

**Scores** : `relevance_score`, `keyword_score`, `geo_score`,
`competitor_score` restent **séparés et diagnostiques**. Aucun ne fusionne les
dimensions ; `LOW_RELEVANCE` reste une raison `INFO` sans effet sur `KEEP`.

---

## 5. Impacts API

### 5.1 Qualification (T-5.7)

| Méthode | Route | Changement |
|---|---|---|
| `GET` | `/projects/:projectId/qualification-readiness` | **Nouveau** : `{ ready, missing: ['GEOGRAPHIC'|'SECTORAL'], geoCount, sectorCount }` |
| `GET` | `/projects/:projectId/qualifications` | Inchangé (liste, filtres, pagination) |
| `GET` | `/projects/:projectId/qualifications/summary` | Ajout des compteurs de préparation |
| `GET` | `/projects/:projectId/qualifications/:id` | Inchangé (détail + historique) |
| `GET` | `/projects/:projectId/processed-items/:itemId/qualification` | 404 si jamais qualifié ; `configIncomplete` le cas échéant |
| `POST` | `/projects/:projectId/processed-items/:itemId/qualify` | **409 `CONFIG_INCOMPLETE`** si projet incomplet |
| `POST` | `/projects/:projectId/qualifications/run` | **409 `CONFIG_INCOMPLETE`** ; `limit ≤ 100`, séquentiel, compteurs |

Toutes les routes : `JwtAuthGuard` + `OrgAccessService.assertProjectRead/Write`,
aucun `PATCH`/`DELETE` (append-only).

### 5.2 Périmètres

| Méthode | Route | Changement |
|---|---|---|
| `POST` | `/projects/:projectId/perimeters` | Accepte `kind`, `role`, `parent_id`, `aliases[]`, `iso_code`, `level`, `match_mode`, `weight` ; `normalized_value` calculé serveur |
| `PATCH` | `/perimeters/:perimeterId` | **Nouveau** : libellé, alias, `iso_code`, `level`, `parent_id`, `role`, `is_active` |
| `GET` | `/projects/:projectId/perimeters` | Retourne les champs étendus + compteurs |
| `DELETE` | `/perimeters/:perimeterId` | Inchangé |

Contraintes : validation `class-validator`, `iso_code` normalisé alpha-2,
`parent_id` du même projet (sinon 400), pas de cycle, `kind` ∈ catalogue serveur
ou `CUSTOM`.

### 5.3 Mots-clés et concurrents (CRUD de configuration)

| Méthode | Route | Rôle |
|---|---|---|
| `POST`/`PATCH`/`DELETE` | `/projects/:projectId/keywords[/:id]` | `REQUIRED` / `CONTEXT` / `EXCLUDED`, poids, langue, alias |
| `POST`/`PATCH`/`DELETE` | `/projects/:projectId/competitors[/:id]` | `country_code`, `operating_market_codes[]`, alias, type, site |

Toute écriture : `assertProjectWrite` ; `normalized_*` calculés serveur ; unicité
`(project_id, normalized_name)` respectée.

### 5.4 Projets

- `GET /projects/:id` : ajout d'un bloc **calculé** `qualification_readiness`
  (aucun champ stocké, aucun changement de schéma).
- `duplicateProject` : recopie `kind`, `role`, `aliases`, `iso_code`, `level`,
  `parent_id` et les marchés des concurrents.

---

## 6. Modifications UI

| Écran | Modification |
|---|---|
| **Assistant — étape 5 « Périmètres »** | Deux sections obligatoires **Territoire surveillé** / **Secteur**, compteurs d'actifs, alias en tags, code pays, type (`kind`) ; bouton « Continuer » non bloquant mais bandeau « configuration incomplète » ; possibilité de quitter en brouillon |
| **Détail projet — onglet « veille »** | Carte « Cadrage » : checklist Géo / Secteur / mots-clés, badge **Prêt à qualifier** ou **Brouillon** (calculé) ; édition des alias et `iso_code` ; message « la localisation d'un concurrent n'est pas un critère d'exclusion » |
| **Configuration qualification** | Écran mots-clés (`REQUIRED`/`CONTEXT`/`EXCLUDED`) et concurrents (`country_code`, marchés d'activité, alias, site) |
| **Page qualification (T-5.7)** | État `CONFIG_INCOMPLETE` avec liens vers le cadrage et boutons désactivés ; sinon compteurs, filtres, tableau, panneau détail, actions unitaire/lot ; états chargement/vide/erreur |
| **Périmètres** | Sélecteur `kind` alimenté par catalogue API (+ `CUSTOM` libre), sélecteur de parent, badge rôle (marché / exclusion / neutre) |

Aucune décision n'est modifiable depuis l'UI ; seules les **configurations** le sont.

---

## 7. Schéma Prisma cible (non appliqué)

```prisma
enum PerimeterRole {
  WATCHED_MARKET
  EXCLUSION
  NEUTRAL
}

model ProjectPerimeter {
  id               String         @id @default(uuid())
  name             String?
  type             PerimeterType              // conservé (compatibilité)
  kind             String         @default("GEOGRAPHIC")
  role             PerimeterRole  @default(NEUTRAL)
  value            String?
  normalized_value String?
  aliases          String[]       @default([])
  level            PerimeterLevel?
  iso_code         String?
  is_active        Boolean        @default(true)
  parent_id        String?
  parent           ProjectPerimeter?  @relation("PerimeterHierarchy", fields: [parent_id], references: [id], onDelete: SetNull)
  children         ProjectPerimeter[] @relation("PerimeterHierarchy")
  project_id       String
  project          Project        @relation(fields: [project_id], references: [id], onDelete: Cascade)
  objective_id     String?
  axis_id          String?
  created_at       DateTime       @default(now())

  @@index([project_id, kind, is_active])
  @@index([project_id, role, is_active])
  @@index([project_id, parent_id])
}

model Competitor {
  id                     String         @id @default(uuid())
  project_id             String
  project                Project        @relation(fields: [project_id], references: [id], onDelete: Cascade)
  name                   String
  normalized_name        String
  aliases                String[]       @default([])
  type                   CompetitorType @default(DIRECT)
  website                String?
  country_code           String?        // localisation de l'acteur (ISO alpha-2)
  operating_market_codes String[]       @default([]) // marchés d'activité (ISO alpha-2)
  is_active              Boolean        @default(true)
  created_at             DateTime       @default(now())
  updated_at             DateTime       @updatedAt

  @@unique([project_id, normalized_name])
  @@index([project_id, type, is_active])
  @@index([project_id, is_active])
}
```

**Notes :**

- `kind` est une **chaîne** validée côté serveur (`GEOGRAPHIC`, `SECTORAL`,
  `TECHNOLOGICAL`, `ORGANIZATIONAL`, `MARKET`, `REGULATORY`, `SCIENTIFIC`,
  `CUSTOM`) ; ajouter une dimension ne demande **aucune** migration.
- `type` reste en lecture pour la compatibilité ; dépréciation ultérieure.
- `role` est un enum **fermé** volontairement (3 valeurs stables).
- `parent_id` crée la hiérarchie aujourd'hui impossible.
- Aucune colonne de statut projet : « brouillon / prêt » est **calculé**.
- `Project.qualification_config` reste un JSON : `perimeter_policy`,
  `geo_signal`, `keep_basis`, `auto_exclude`, `weights`, `thresholds`.

---

## 8. Plan de migration additive

**Nom proposé** : `20261208xxxxxx_perimeters_actor_markets` (une seule migration).

| Étape | Contenu |
|---|---|
| M1 | `CREATE TYPE "PerimeterRole" AS ENUM ('WATCHED_MARKET','EXCLUSION','NEUTRAL')` |
| M2 | `ALTER TABLE "ProjectPerimeter" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'GEOGRAPHIC'`, `"role" "PerimeterRole" NOT NULL DEFAULT 'NEUTRAL'`, `"parent_id" TEXT` |
| M3 | Backfill : `kind = type::text` ; `role = 'WATCHED_MARKET'` pour `type='GEOGRAPHIC'`, `'NEUTRAL'` pour `SECTORAL` |
| M4 | `ALTER TABLE "Competitor" ADD COLUMN "country_code" TEXT`, `"operating_market_codes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]` |
| M5 | FK auto-référente `parent_id → ProjectPerimeter(id) ON DELETE SET NULL` |
| M6 | Index : `(project_id, kind, is_active)`, `(project_id, role, is_active)`, `(project_id, parent_id)`, `(project_id, is_active)` sur `Competitor` |

**Procédure de test (base jetable uniquement) :**

1. Créer `veille_migration_test_<timestamp>`.
2. Appliquer les 16 migrations existantes, vérifier `_prisma_migrations`.
3. Insérer un jeu représentatif (périmètres géo/sectoriels, concurrents).
4. Appliquer la nouvelle migration ; contrôler : colonnes, backfill
   (`kind = type`, `role` cohérent), index, FK, 0 ligne perdue.
5. Test négatif : échec injecté → fichier annulé (atomicité par fichier, cf. T-0.10).
6. Rejouer deux fois (idempotence refusée proprement par Prisma).
7. Supprimer la base jetable après validation ; conserver le rapport.

**Interdits** : production, `migrate deploy` hors base jetable, déploiement,
commit, push. Aucune migration n'est créée avant validation du présent plan.

---

## 9. Plan de tâches et critères d'acceptation

### T-5.7 — API + UI de qualification (local, sans migration)

**Périmètre** : readiness, routes de lecture, `qualify`, `run`, page UI.

- [ ] `GET /qualification-readiness` renvoie `missing` correct pour 0/1/2 dimensions.
- [ ] `POST qualify` sur projet incomplet → **409**, **aucune ligne** écrite.
- [ ] `POST qualify` sur projet complet → 1 ligne, puis `created:false` au 2e appel.
- [ ] Config modifiée → nouvelle ligne, `supersedes_id` correct.
- [ ] Liste/summary cohérents (compteurs = comptage), filtres et pagination OK.
- [ ] Isolation : item d'un autre projet → 404 ; autre organisation → 403.
- [ ] UI : état incomplet, chargement, vide, erreur, détail, actions.
- [ ] `tsc` 0 (backend + frontend), `build` OK, `jest src/qualification` vert.
- [ ] Aucune migration, aucun `PATCH`/`DELETE`, append-only conservé.

### CRUD configuration — mots-clés et concurrents (sans migration)

- [ ] CRUD complet `ProjectKeyword` (`REQUIRED`/`CONTEXT`/`EXCLUDED`) + validation.
- [ ] CRUD `Competitor` avec `country_code`, `operating_market_codes`, alias.
- [ ] Écran de configuration accessible depuis le projet.
- [ ] Isolation et rôles testés ; `normalized_*` calculés serveur.
- [ ] Modifier un mot-clé change le `config_hash` (preuve via re-qualification).

### T-5.12a — Décision v2 sans migration

- [ ] `KNOWN_COUNTRY_TERMS` retiré du chemin de décision.
- [ ] `OUT_OF_SCOPE` uniquement sur exclusion explicite ; sinon `UNKNOWN`.
- [ ] `geo_signal = POSITIVE_ONLY` appliqué (aucun `KEEP` bloqué par la géo).
- [ ] L'absence de `ProjectKeyword` `REQUIRED` ne force plus `REVIEW` : la règle
      `KEEP` de §3 est la seule base de décision.
- [ ] Nouvelles raisons `MARKET_*`, `ACTOR_*`, `SECTOR_MISSING`,
      `EXCLUSION_*`, `CONFIG_INCOMPLETE`.
- [ ] `actorMarketIntersect` **inactif** (champ absent) : un concurrent seul →
      `REVIEW` + `ACTOR_MARKET_UNKNOWN`, jamais `KEEP`.
- [ ] Tests **1, 4, 6→13, 15→18** de §10 verts (ceux qui ne dépendent pas encore
      de `operating_market_codes`) ; 28 tests existants adaptés sans régression
      de décision injustifiée. Les tests 2, 3, 5 et 14 passent en T-5.12b.

### T-5.11 — Branchement pipeline (sans migration)

- [ ] `QualificationService` injecté après `ProcessedItem` (trigger `COLLECTION`).
- [ ] Projet incomplet : **saute**, compteur dédié, aucune ligne écrite.
- [ ] Projet complet : une ligne réelle par document, idempotence respectée.
- [ ] Aucune écriture sur `RawItem`/`ProcessedItem`/`EnrichedItem`.
- [ ] Preuve SQL du nombre de lignes avant/après ; logs sans secret.

### T-5.12b — Acteur, marché et dimensions extensibles (migration locale)

- [ ] Migration §8 appliquée **en local uniquement**, testée sur base jetable.
- [ ] `kind`/`role`/`parent_id` écrits et lus ; alias et `iso_code` éditables.
- [ ] `country_code` et `operating_market_codes` écrits et utilisés.
- [ ] `actorMarketIntersect` actif : test 3 → `KEEP` ; test 5 → `REVIEW`.
- [ ] `duplicateProject` conserve les champs étendus.
- [ ] Aucun `country_code` n'entraîne d'exclusion ; preuve par test.
- [ ] Documentation de migration et rapport de test sur base jetable.

---

## 10. Tests métier (révisés)

| # | Configuration | Document | Attendu |
|---|---|---|---|
| 1 | Géo TN + secteur agro | doc mentionne « Tunisie » + terme sectoriel | `KEEP` (`SECTOR_MATCHED` + `MARKET_DIRECT`) |
| 2 | Géo TN+AL+FR + secteur agro | concurrent algérien, `operating_market_codes=[DZ]` | `KEEP` (`MARKET_VIA_ACTOR`) |
| 3 | **Géo TN seule** + secteur agro | **concurrent FR, `operating_market_codes=[TN]`, « Tunisie » absent** | **`KEEP` (`MARKET_VIA_ACTOR`)** — test clé |
| 4 | Géo TN + secteur agro | concurrent FR cité, `operating_market_codes=[]`, « Tunisie » absent | **`REVIEW` + `ACTOR_MARKET_UNKNOWN`** |
| 5 | Géo TN + secteur agro | concurrent FR, marchés `[FR]`, « Tunisie » absent | `REVIEW` + `ACTOR_OUTSIDE_MARKETS`, **jamais `EXCLUDE`** |
| 6 | Géo TN + secteur agro | entreprise australienne non configurée, hors secteur | `REVIEW` + `NO_SIGNAL`, **aucune** raison `OUT_OF_SCOPE` |
| 7 | Géo TN + secteur agro | entreprise australienne exportant vers la Tunisie | `KEEP` + `MARKET_DIRECT` |
| 8 | Géo absente **ou** secteur absent | document quelconque | `CONFIG_INCOMPLETE`, **0 ligne** |
| 9 | Géo TN seule + secteur agro | « Tunisie » + aucun terme sectoriel | `REVIEW` + `SECTOR_MISSING` |
| 10 | Exclusion Maroc, `auto_exclude=false` + secteur/marché | document marocain | `REVIEW` + `EXCLUSION_MATCHED` + `EXCLUDE_DISABLED` |
| 11 | Exclusion Maroc, `auto_exclude=true`, aucun signal positif | document marocain | `EXCLUDE` + `EXCLUSION_MATCHED` |
| 12 | Exclusion Maroc, `auto_exclude=true`, signal sectoriel | document marocain + secteur | `REVIEW` + `EXCLUSION_CONFLICT` |
| 13 | Alias `TN`, `Tunisia`, accents | texte correspondant | `marketSignal` vrai, alias trouvés |
| 14 | Hiérarchie Maghreb ⊃ Tunisie | « Tunis » | match Tunisie + remontée Maghreb |
| 15 | Retrait de `KNOWN_COUNTRY_TERMS` | corpus de non-régression | **décisions identiques**, seules les raisons changent |
| 16 | Deux appels identiques | — | `created:false`, 1 seule ligne |
| 17 | Config modifiée | — | nouvelle ligne, `supersedes_id` correct |
| 18 | Dimension `TECHNOLOGICAL` seule | document tech | `REVIEW` (`SECTOR_MISSING`/`MARKET_UNKNOWN`) ; raison informative, **aucune exclusion**, jamais de `KEEP` par cette seule dimension |

**Tests API/UI complémentaires** : isolation 403/404, `limit` plafonné à 100,
pagination au-delà de la fin, absence de JWT, 409 `CONFIG_INCOMPLETE`,
readiness 0/1/2 dimensions.

**Cohérence règle ↔ tests** : les tests 3, 4 et 5 couvrent exactement les trois
états d'un acteur (marché intersecté, inconnu, disjoint). Les tests 10–12 couvrent
les trois états d'une exclusion. Les tests 8–9 couvrent les deux conditions de
complétude. Aucun test n'attend `KEEP` sans `sectorSignal`.

---

## 11. Hypothèses et limites à confirmer

1. `operating_market_codes` et `iso_code` utilisent **ISO 3166-1 alpha-2**
   (majuscules). Un territoire sans `iso_code` ne peut pas alimenter
   `actorMarketIntersect`.
2. Les territoires « Union européenne », « Maghreb » ou « monde » ne sont pas des
   codes pays : ils fonctionnent via `marketSignal` (mention littérale/alias) et
   la hiérarchie `parent_id`, pas via l'intersection d'acteur.
3. Le score géo reste diagnostique ; il n'est pas renormalisé en cas d'absence de
   mention (à étudier après T-5.12b).
4. `Competitor.country_code` n'est qu'une information de contexte : aucun test ne
   doit attendre une exclusion fondée sur elle.
5. Aucun dictionnaire externe n'est introduit dans cette phase ; les alias sont
   saisis par l'utilisateur.

---

## 12. Ce qui reste interdit à cette étape

- Modifier le code applicatif, le schéma Prisma ou créer la migration.
- Exécuter une migration, `prisma db push` ou `prisma migrate deploy`.
- Accéder à la production (SSH, base, `docker`), déployer ou redémarrer.
- Commiter, pousser, ou modifier les documents officiels de suivi.
- Supprimer ou réécrire un constat d'audit antérieur.

---

*Document de proposition — révision 2. Aucun code, schéma, donnée ni document
officiel modifié ; aucun commit, aucun push, aucun accès production.*
