# PASSATION T-5.12 — vérification indépendante par OpenCode

> **Date** : 2026-12-09
> **Tâche** : T-5.12 — externaliser les 24 pays de `geo-matcher.ts` en configuration projet.
> **Statut revendiqué** : `DONE (local)`.
> **Vérification OpenCode** : **effectuée le 2026-12-10 — CONFORME** (voir §8).
> **Portée** : local uniquement. Aucun commit, push, SSH, migration ni accès production.

---

## 1. Contexte de la tâche

**Objectif.** Rendre la détection « pays hors périmètre » dépendante de la
configuration de **chaque projet**, sans imposer une liste globale ni une logique
propre à la Tunisie.

**Problème initial.** `backend/src/qualification/geo-matcher.ts` contenait une
constante `KNOWN_COUNTRY_TERMS` de 24 termes (algérie, maroc, france…). Elle ne
servait qu'à distinguer `OUT_OF_SCOPE` de `UNKNOWN` quand aucun périmètre
configuré n'était reconnu. Deux projets ne pouvaient donc pas avoir des
référentiels différents.

**Rôle de `ProjectPerimeter` (inchangé).** `ProjectPerimeter` décrit les
périmètres **suivis** par le projet (`GEOGRAPHIC`/`SECTORAL`, nom, alias, ISO,
niveau). Il reste la source du *matching* géographique direct
(`DIRECT` → `geoScore = 1`). Le nouveau référentiel ne le remplace pas : il
décrit seulement les pays **connus mais non suivis**, pour qualifier
`OUT_OF_SCOPE` au lieu de `UNKNOWN`.

**Choix retenu.** Stocker le référentiel dans le JSON existant
`Project.qualification_config.geo_reference_terms` (snake_case, camelCase
`geoReferenceTerms` également accepté) plutôt que dans un nouveau modèle ou via
`ProjectPerimeter`. Aucune migration Prisma.

---

## 2. Modifications réalisées (état réel du code)

### 2.1 `backend/src/qualification/geo-reference.ts` (nouveau fichier)

Contenu :

- `MAX_GEO_REFERENCE_TERMS = 200` ;
- `DEFAULT_GEO_REFERENCE_TERMS` : les 24 termes historiques, **verbatim**
  (dont `'cote d ivoire'` avec une espace là où l'apostrophe a été retirée) ;
- `parseGeoReferenceTerms(input: unknown): string[]` :
  - `input` non-tableau (absent, `null`, chaîne…) → copie du défaut ;
  - entrées non-`string` ignorées ; entrées vides après `trim` ignorées ;
  - dédoublonnage par clé `normalizeForMatch(trimmed)` (casse/espaces repliés,
    **pas** de folding d'accents à ce stade) ;
  - plafond 200 atteint dans l'ordre d'entrée, puis `sort()` lexical ;
  - tableau vide ou entièrement invalide → **défaut générique** (on ne désactive
    jamais silencieusement `OUT_OF_SCOPE`) ;
- `canonicalGeoReferenceTerms(terms: string[]): string[]` : pour le hash —
  `foldDiacritics(normalizeForMatch(term))`, dédoublonné, trié.

### 2.2 `backend/src/qualification/geo-matcher.ts` (modifié)

- `KNOWN_COUNTRY_TERMS` **supprimée** ;
- nouvelle signature :

  ```ts
  export function matchGeography(
    perimeters: EffectivePerimeter[],
    fields: TextField[],
    accentInsensitive: boolean,
    referenceTerms: string[],
  ): GeoMatchResult
  ```

- la boucle `OUT_OF_SCOPE` parcourt `referenceTerms` et applique
  `fold(term, accentInsensitive)` (normalisation + folding optionnel), au lieu
  d'utiliser la constante ;
- la recherche des périmètres (`candidatesFor`, `DIRECT`) est **inchangée**.

### 2.3 `backend/src/qualification/qualification-config.ts` (modifié)

- imports de `parseGeoReferenceTerms` et `canonicalGeoReferenceTerms` ;
- `ENGINE_VERSION = 2` et `CONFIG_SCHEMA_VERSION = 2` (commentaire daté T-5.12) ;
- `buildEffectiveConfig` ajoute :

  ```ts
  geoReferenceTerms: parseGeoReferenceTerms(
    raw.geo_reference_terms ?? raw.geoReferenceTerms,
  ),
  ```

- `buildConfigSnapshot` ajoute `geo_reference_terms: config.geoReferenceTerms`
  (valeurs telles que configurées, pour l'audit) ;
- `buildConfigHashPayload` ajoute
  `geo_reference_terms: canonicalGeoReferenceTerms(config.geoReferenceTerms)`
  (forme canonique seulement).

### 2.4 `backend/src/qualification/qualification.types.ts` (modifié)

- `EffectiveQualificationConfig` gagne `geoReferenceTerms: string[]`, documenté
  comme référentiel « hors périmètre » propre au projet.

### 2.5 `backend/src/qualification/qualification.engine.ts` (modifié)

- `qualifyDocument` transmet `config.geoReferenceTerms` à `matchGeography`
  (4ᵉ argument). Aucun autre chemin d'appel à `matchGeography` n'existe dans
  `backend/src` (vérifié par recherche).

### 2.6 Tests modifiés

`backend/src/qualification/__tests__/06-geography.spec.ts` :

- **(e)** référentiel projet `['Japon']` : un document sur le Japon donne
  `OUT_OF_SCOPE` avec `evidence.term = 'japon'` ; un document sur le Maroc donne
  `UNKNOWN` (preuve que le défaut générique est remplacé, pas complété) ;
- **(f)** `geo_reference_terms: []` → repli sur le défaut : « Maroc » donne
  `OUT_OF_SCOPE` ;
- **(g)** `['Côte d’Ivoire']` reconnaît `"La Côte d'Ivoire"` (accents +
  apostrophe typographique) et donne `OUT_OF_SCOPE`.

`backend/src/qualification/__tests__/09-config-hash-normalize.spec.ts` :

- **(e)** `['Japon']` et `['Chine']` produisent des hash différents ;
  `['japon']` et `['Japon']` produisent le **même** hash canonique.

Les tests (a)–(d) existants de `06` et (a)–(d) de `09` n'ont pas été modifiés.

---

## 3. Décisions techniques

1. **Aucune migration.** `qualification_config` est un champ JSON déjà présent
   sur `Project` ; le référentiel y est ajouté sans toucher au schéma.
2. **Pas de second modèle géographique.** `ProjectPerimeter` reste la seule
   source des périmètres suivis ; le référentiel ne sert qu'au libellé
   `GEO_OUT_OF_SCOPE`, jamais au score ni à la décision directe.
3. **Fallback.** Absent / mauvais type / vide → `DEFAULT_GEO_REFERENCE_TERMS`
   (comportement historique préservé). Un projet ne peut pas désactiver
   silencieusement la détection ; s'il le faut un jour, ce sera un flag explicite
   distinct de T-5.12.
4. **Hash.** Le hash (`sha256Canonical`) inclut désormais la forme canonique du
   référentiel. Casse et accents ne changent donc pas le hash ; un terme
   réellement différent le change.
5. **Versions.** `ENGINE_VERSION`/`CONFIG_SCHEMA_VERSION` passent de 1 à 2 car
   la règle de détection et le schéma de configuration changent. Conséquence :
   `config_hash` différent pour **tous** les projets (le champ est désormais
   toujours présent, défaut inclus). `DocumentQualification` étant append-only,
   l'historique est conservé ; une nouvelle qualification crée une nouvelle
   version via la clé d'idempotence (`config_hash` + empreinte document).

---

## 4. Tests et preuves (commandes réellement exécutées)

Depuis `backend/` :

| Commande | Résultat observé |
|---|---|
| `npx jest --runInBand src/qualification` | **12 suites, 54 tests — PASS** |
| `npx jest --runInBand` | **31 suites, 178 tests — PASS** |
| `npx tsc --noEmit` | **0 erreur** |
| `npm run build` (`nest build`) | **exit 0, OK** |

Frontend : aucun fichier frontend n'a été modifié par T-5.12 ; son typecheck
n'a pas été rejoué pour cette tâche.

Les 178 tests ci-dessus correspondent bien à la sortie de la suite complète
backend au moment de la rédaction. OpenCode doit les rejouer pour confirmation
indépendante.

---

## 5. Limites et points à vérifier par OpenCode

- **Aucun endpoint ni écran** n'écrit `geo_reference_terms` : comme les autres
  champs de `qualification_config` (poids, seuils, flags), la configuration se
  fait aujourd'hui dans le JSON du projet (base/seed). Ce n'est pas traité dans
  T-5.12.
- **Clé de dédoublonnage vs hash** : `parseGeoReferenceTerms` dédoublonne avec
  `normalizeForMatch` (sans folding d'accents) alors que le hash canonise avec
  `foldDiacritics`. Deux variantes accentuées peuvent donc coexister dans le
  snapshot tout en étant fusionnées dans le hash canonique. Comportement jugé
  acceptable mais à confirmer.
- **Défaut historique** : `'cote d ivoire'` utilise une espace à la place de
  l'apostrophe. Un terme saisi `"Côte d'Ivoire"` (apostrophe) n'est pas
  équivalent au défaut au moment du matching. Cas préexistant, non corrigé pour
  ne pas modifier la liste par défaut sans décision.
- **Désactivation impossible** : un tableau vide retombe sur le défaut ; il n'y
  a pas de moyen de dire « aucun pays hors périmètre ». Choix explicite.
- **Effet de bord attendu** : bump de version → tous les `config_hash` changent,
  donc les décisions locales seront recalculées à la prochaine qualification
  (nouvelle version, pas d'écrasement). À vérifier sur une base locale si
  souhaité.

### Points de contrôle demandés à OpenCode

1. Vérifier la normalisation des accents et apostrophes (tests `06` (g), `09` (e)).
2. Vérifier le fallback : absent, `null`, type invalide, tableau vide.
3. Vérifier l'isolation : deux projets avec des `geo_reference_terms` différents
   ne doivent jamais partager de configuration (aucun cache global ; la config
   est reconstruite par projet).
4. Vérifier la cohérence `config_hash` / `config_snapshot` : snapshot = valeurs
   configurées, hash = forme canonique triée.
5. Vérifier **tous** les appels à `matchGeography` (un seul attendu, dans
   `qualification.engine.ts`).
6. Rejouer les tests et le build listés en §4.
7. Confirmer l'absence de migration et de modification de `prisma/schema.prisma`.
8. Vérifier la cohérence documentaire : `ETAT_AVANCEMENT_VEILLEAI.md`,
   `ROADMAP_GLOBALE_VEILLEAI.md`, `DECISIONS_ARCHITECTURE_VEILLEAI.md` (ADR-017),
   `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`.

---

## 6. Passation vers la prochaine tâche

Prochaine tâche recommandée : **T-5.10 — extraction par paragraphe et étiquetage
multi-dimensions**.

Elle ne doit commencer **qu'après** vérification indépendante et validation de
T-5.12 par OpenCode. T-5.10 n'a pas été entamée.

---

## 7. Documentation du projet

Fichiers de suivi mis à jour pour T-5.12 :

- `docs/ETAT_AVANCEMENT_VEILLEAI.md` — statut `T-5.12` `DONE (local)` + journal ;
- `docs/ROADMAP_GLOBALE_VEILLEAI.md` — `T-5.12` `✅ local` ;
- `docs/DECISIONS_ARCHITECTURE_VEILLEAI.md` — ADR-017 ;
- `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` — dette « hardcode
  géographique » marquée corrigée ;
- `docs/PASSATION_T-5.12_OPENCODE.md` — ce document.

La vérification indépendante par OpenCode **n'est pas** déclarée effectuée.

---

## 8. Vérification indépendante OpenCode — 2026-12-10

**Résultat : CONFORME.** Contrôles effectués sur le code, les tests et la doc
réels (aucune réécriture fonctionnelle) :

| Point demandé | Constat |
|---|---|
| Définition T-5.12 (roadmap) | Externaliser les 24 pays en config projet : **fait** (`geo_reference_terms`). |
| Plus de liste figée dans le matcher | `KNOWN_COUNTRY_TERMS` absente ; `matchGeography` reçoit `referenceTerms` en 4ᵉ argument. |
| Un seul appel à `matchGeography` | Vérifié : uniquement `qualification.engine.ts:151`. |
| Config par projet, sans N+1/cache global | `loadProjectConfig(projectId)` lit `project` + `projectKeyword`/`projectPerimeter`/`competitor` filtrés par `project_id` ; `buildEffectiveConfig` est pur. |
| Aucun pays codé en dur ailleurs | `grep` backend/frontend : seul `DEFAULT_GEO_REFERENCE_TERMS` (défaut générique, sans logique Tunisie) subsiste. |
| `ProjectPerimeter` seule source des périmètres | Oui ; le référentiel ne sert qu'à `OUT_OF_SCOPE` vs `UNKNOWN`. |
| Snapshot vs hash | Snapshot = valeurs configurées ; hash = forme canonique (`foldDiacritics` + tri). |
| Isolation inter-projets | **Test ajouté** `06-geography` (h) : même document, référentiels A=`['Japon']` / B=`['Maroc']` → décisions opposées, aucune fuite. |
| Compatibilité données existantes | Champ JSON existant, aucune migration ; défaut si absent/vide ; `config_hash` bumpé → nouvelles versions append-only. |
| Schéma Prisma | `git diff backend/prisma/schema.prisma` : **vide**. |
| Tests | `src/qualification` : **12 suites / 54 tests PASS** ; `06`+`09` rejoués : **13/13 PASS**. |
| Documentation | Roadmap, état d'avancement, ADR-017 et ce document à jour. |

**Limites confirmées (non bloquantes)** : pas d'écran d'édition du référentiel ;
défaut historique `'cote d ivoire'` (espace au lieu d'apostrophe) conservé ;
dédoublonnage du snapshot sans folding d'accents (le hash canonicalise).

**Conclusion** : T-5.12 reste `DONE (local)` et est **validée** ; T-5.10 peut
démarrer.
