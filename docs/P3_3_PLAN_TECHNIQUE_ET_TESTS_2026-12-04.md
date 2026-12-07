# P3.3 — Moteur de qualification : plan technique, règles de décision et 9 tests

> **Date** : 2026-12-04
> **Statut** : **plan proposé — aucune autorisation d'exécution, aucun code écrit, aucune migration, aucune écriture en base.**
> **Portée** : P3.3 uniquement (moteur de qualification). P3.4 (API/UI), la collecte, l'upload, `RawItem.hash`, les endpoints, le schéma P3.1 et la production sont **hors périmètre**.
> **Documents liés** : `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` (ADR P3.1), `docs/P3_1_MIGRATION_FONCTIONNEL_TECHNIQUE.md`, `docs/P3_2_BACKFILL_PROJECT_KEYWORDS_2026-12-04.md`, `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md`.

---

## 0. Révision du 2026-12-04 — précisions du demandeur intégrées

Les décisions **D1 à D7 sont validées** par le demandeur, avec trois précisions qui modifient ce plan :

| Point | Précision validée | Intégration dans ce document |
|---|---|---|
| **A** — diagnostic `NO_REQUIRED_CONFIGURED` | Ce n'est **pas une erreur du moteur** ; c'est un diagnostic de configuration à afficher clairement. | §6.3, §8 (sévérité `CONFIG`, message non alarmant), §13 |
| **B** — idempotence D6 | Empreinte sur le **contenu documentaire stable** (pas le titre seul) ; comparaison `config_hash` + empreinte ; verrou transactionnel ; nouvelle ligne **uniquement** si configuration ou document change ; test 8 couvre aussi la concurrence. | §9.3, §10.2, §10.3, test 8 (sous-cas e) |
| **C** — score D7 | Seuil **0,35 = diagnostic/classement uniquement**, jamais déclencheur de `KEEP`/`EXCLUDE` ; une dimension non configurée est **neutralisée** (poids redistribué), jamais notée 0 artificiellement. | §7, §8, §16 |

**Conséquence** : la variante `SCORE_GATE` (D1-B) est **abandonnée**. `keep_policy = REQUIRED_GATE` est la seule politique. Le seuil est renommé `diagnostic_relevance` pour éviter toute ambiguïté.

---

## 1. Objectif fonctionnel

Transformer un `ProcessedItem` (document nettoyé) en une **qualification stratégique traçable** pour un projet donné :

- appartenance vérifiée au projet (aucune fuite inter-projets) ;
- croisement mots-clés `REQUIRED` / `CONTEXT` / `EXCLUDED`, périmètres géographiques, concurrents ;
- décision `KEEP` / `REVIEW` / `EXCLUDE` **conservatrice** ;
- scores détaillés + justification lisible (`reasons`) + preuves de correspondance (`matches`) ;
- historique append-only, configuration versionnée et empreinte `config_hash` reproductible.

### Principe directeur (exigence explicite)

> **Une correspondance de mot-clé n'est pas une preuve de pertinence stratégique.**

Conséquences appliquées au moteur :

1. un mot-clé `CONTEXT` (ex. « Tunisie », « tourisme ») **ne peut jamais**, à lui seul, produire `KEEP` ;
2. `KEEP` exige un **signal fort** : au moins un `REQUIRED` trouvé, **ou** un signal fort explicitement configuré (`strong_signal_competitor`, désactivé par défaut) ;
3. la géographie et le score **affinent** la décision, ils ne la remplacent pas ;
4. en cas de doute, de conflit ou de configuration incomplète → `REVIEW`, jamais `EXCLUDE` (sauf règle projet explicite).

---

## 2. Architecture cible

Séparation stricte **logique pure** / **persistance**, pour rendre les 9 tests déterministes et sans I/O.

```
backend/src/
├── common/
│   └── text-normalize.ts              # normalisation + folding, pur, partagé
└── qualification/
    ├── qualification.types.ts         # types d'entrée/sortie, codes de raison
    ├── qualification-config.ts        # défauts, validation, buildEffectiveConfig
    ├── config-canonicalizer.ts        # JSON canonique + SHA-256
    ├── keyword-matcher.ts             # REQUIRED / CONTEXT / EXCLUDED
    ├── geo-matcher.ts                 # périmètres géographiques
    ├── competitor-matcher.ts          # concurrents (nom, alias, domaine)
    ├── scoring.ts                     # scores bornés + agrégation
    ├── qualification.engine.ts        # PUR : input -> result (aucune DB)
    ├── qualification.service.ts       # persistance, historique, idempotence
    ├── qualification.module.ts        # DI Nest (aucun controller en P3.3)
    └── __tests__/                     # 9 describe (voir §11)
```

**Décision D5** (à valider) : enregistrer `QualificationModule` dans `app.module.ts` **sans controller** (aucun endpoint nouveau), afin que P3.4 n'ajoute qu'un contrôleur. Alternative : ne rien enregistrer et laisser P3.4 le faire.

### Fichiers interdits de modification en P3.3

`backend/prisma/schema.prisma`, `backend/prisma/migrations/**`, `backend/src/upload/**`, `backend/src/collection-engine/**`, `backend/src/processing/**` (hors futur appel explicite), `backend/src/**/.*controller.ts`, `frontend/**`, `.github/**`, `.env`.

---

## 3. Contrat du moteur pur

```ts
// Entrée : aucune dépendance Prisma, aucun accès réseau/fichier.
interface QualificationInput {
  projectId: string;
  document: {
    processedItemId: string;
    title: string | null;
    contentClean: string | null;
    contentExcerpt: string | null;
    language: string | null;      // 'fr' | 'und' | null
    sourceType: string | null;
    sourceName: string | null;
    sourceUrl: string | null;
    articleUrl: string | null;
  };
  config: EffectiveQualificationConfig; // construite et normalisée avant appel
}

interface QualificationResult {
  decision: 'KEEP' | 'REVIEW' | 'EXCLUDE';
  wouldExclude: boolean;            // true si EXCLUDE aurait été décidé avec auto_exclude=true
  geoDecision: 'DIRECT' | 'INDIRECT' | 'OUT_OF_SCOPE' | 'UNKNOWN';
  relevanceScore: number;           // [0,1], 3 décimales
  keywordScore: number;
  geoScore: number;
  competitorScore: number;
  foundRequired: string[];          // phrases originales, triées, dédupliquées
  foundContext: string[];
  foundExcluded: string[];
  foundPerimeters: string[];        // noms de périmètres normalisés
  foundCompetitors: string[];       // noms canoniques
  matches: QualificationMatches;    // preuves détaillées (Json)
  reasons: QualificationReason[];   // ordonnés par priorité fixe
  signals: {
    requiredSatisfied: boolean;
    strongSignal: boolean;
    blockingConflict: boolean;
    excludedPresent: boolean;
    languageCompatible: boolean;
  };
}
```

`QualificationResult` est **déterministe** : mêmes entrées ⇒ mêmes tableaux, même ordre, mêmes scores (aucun `Date.now()`, aucun aléatoire, aucun ordre dépendant de la DB).

---

## 4. Source de configuration (une seule vérité)

Le moteur lit **exclusivement** :

| Donnée | Table | Filtre |
|---|---|---|
| mots-clés | `ProjectKeyword` | `project_id = X AND is_active = true` |
| périmètres | `ProjectPerimeter` | `project_id = X AND is_active = true` |
| concurrents | `Competitor` | `project_id = X AND is_active = true` |
| politique | `Project.qualification_config` + `qualification_config_version` | projet X |

- **`Project.keywords` n'est jamais lu par le moteur** : il reste la source historique, déjà backfillée en P3.2. Aucune double lecture, aucune divergence possible.
- Les tables P3.3 restent **en lecture seule** ; P3.3 n'écrit ni `ProjectKeyword`, ni `ProjectPerimeter`, ni `Competitor`, ni `Project`.

### Configuration par défaut (si `qualification_config` est `null`)

Valeurs **conservatrices**, cohérentes avec ADR-P3.1-004/005 :

```jsonc
{
  "schema_version": 1,
  "auto_exclude": false,              // EXCLUDE désactivé (aucune perte de volume)
  "gate_collection": false,           // stocké, NON appliqué en P3.3
  "keep_policy": "REQUIRED_GATE",     // seule politique retenue (D1-A)
  "strong_signal_competitor": false,  // un concurrent seul ne suffit pas par défaut
  "allow_indirect_geo_keep": false,
  "accent_insensitive": true,         // matching uniquement, données inchangées
  "weights": { "keyword": 0.5, "geo": 0.2, "competitor": 0.3 },
  "thresholds": { "diagnostic_relevance": 0.35 }  // classement/diagnostic uniquement
}
```

Validation : types, bornes `[0,1]`, somme des poids > 0 (sinon normalisée), valeurs inconnues conservées dans le snapshot mais ignorées par le moteur.

---

## 5. Normalisation et correspondance

### 5.1 Normalisation (base)

Reprise **exacte** de la règle existante `normalizeForMatch` (`ai-enrichment.service.ts`), placée dans `common/text-normalize.ts` :

1. `’ ‘` → `'` ; 2. `“ ”` → `"` ; 3. espaces compactés ; 4. `trim` ; 5. minuscules.

Aucun retrait de diacritiques à ce niveau : `normalized_phrase` stocké reste `hôtellerie`, `algérie` (conforme P3.2).

### 5.2 Folding des accents (au moment du matching uniquement)

`accent_insensitive: true` (défaut proposé) applique un **fold supplémentaire, en mémoire** : `NFD` + suppression des marques combinantes (`\p{M}`). Ainsi `hotellerie` ↔ `hôtellerie`, `Algerie` ↔ `Algérie`.

- Cela **ne modifie aucune donnée** stockée, ni le backfill, ni `normalized_phrase`.
- Décision explicite **D2** à valider (recommandé : `true`).
- Un test de parité (§11, test 9c) garantit que la normalisation de base reste identique à la référence.

### 5.3 Modes de correspondance (`KeywordMatchMode`)

| Mode | Sémantique exacte | Usage |
|---|---|---|
| `WORD` (défaut) | séquence de tokens contiguë, frontières de mots Unicode ; regex échappée | cas général, y compris phrases multi-mots |
| `CONTAINS` | sous-chaîne sur le texte normalisé/foldé | sigles, fragments ; risque de faux positifs documenté |
| `EXACT` | le champ entier normalisé est égal à la phrase | champs courts, noms de concurrents ; rare |

Champs analysés : `title` + `contentClean` (si vide → `contentExcerpt`). Pour les concurrents uniquement, le **hostname** de `articleUrl`/`sourceUrl` est aussi comparé (jamais le chemin).

### 5.4 Langue

- `ProjectKeyword.language = 'und'` → compatible avec tout document.
- `fr` / `en` / … → compté seulement si `ProcessedItem.language` est identique.
- `ProcessedItem.language` `null`/vide → traité comme `und` (compatible `und` seulement).
- Une incompatibilité **n'exclut rien** : le mot-clé n'est pas compté et produit la raison `LANGUAGE_MISMATCH` (diagnostic).

### 5.5 Preuves (`matches`) et bornes

Pour chaque correspondance : `phrase`, `normalized`, `group`, `mode`, `field`, `offset`, `snippet` (≤ 160 caractères, fenêtre déterministe), `weight`.
Limites : **5 occurrences max par terme**, **200 preuves max** par qualification, tri stable `(group, normalized, field, offset)`. Objectif : `matches` reste un JSON borné et diff-able.

---

## 6. Règles de décision

### 6.1 Algorithme (pseudo-code normatif)

```text
excludedPresent   = |foundExcluded| > 0
requiredSatisfied = |foundRequired| > 0
strongSignal      = requiredSatisfied
                    OR (config.strong_signal_competitor AND |foundCompetitors| > 0)

# 1. Exclusion : uniquement si explicitement autorisée
if excludedPresent AND config.auto_exclude
   AND NOT requiredSatisfied
   AND geoDecision != DIRECT:
        return EXCLUDE

# 2. Conflit / exclusion désactivée -> REVIEW
if excludedPresent:                       # auto_exclude=false, ou REQUIRED+EXCLUDED, ou géo DIRECT
        return REVIEW  (blockingConflict si requiredSatisfied)

# 3. Aucun signal fort -> REVIEW
if NOT strongSignal:
        return REVIEW  (CONTEXT_ONLY si foundContext non vide, sinon NO_SIGNAL)

# NB : le seuil diagnostic_relevance n'intervient JAMAIS ici.
#      Il ne sert qu'au classement/à l'affichage, jamais à décider KEEP/EXCLUDE.

# 4. Géographie : KEEP seulement si compatible
if geoDecision == DIRECT:                 return KEEP
if geoDecision == INDIRECT AND allow_indirect_geo_keep:
                                          return KEEP
return REVIEW  (GEO_UNKNOWN / GEO_OUT_OF_SCOPE / GEO_NOT_CONFIGURED)
```

### 6.2 Table de décision (résumé)

| REQUIRED | EXCLUDED | Géo | `auto_exclude` | Décision | Raison principale |
|---|---|---|---|---|---|
| trouvé | absent | `DIRECT` | false | **KEEP** | `REQUIRED_SATISFIED` |
| trouvé | absent | `UNKNOWN` | false | **REVIEW** | `GEO_UNKNOWN` |
| trouvé | absent | `OUT_OF_SCOPE` | false | **REVIEW** | `GEO_OUT_OF_SCOPE` |
| absent | absent | `DIRECT` | false | **REVIEW** | `REQUIRED_MISSING` / `CONTEXT_ONLY` |
| absent | absent | `UNKNOWN` | false | **REVIEW** | `NO_SIGNAL` |
| absent | présent | quelconque | false | **REVIEW** | `EXCLUDED_PRESENT` + `wouldExclude=true` |
| trouvé | présent | quelconque | true | **REVIEW** | `CONFLICT_REQUIRED_EXCLUDED` |
| absent | présent | ≠ `DIRECT` | true | **EXCLUDE** | `EXCLUDED_PRESENT` |
| absent | présent | `DIRECT` | true | **REVIEW** | `GEO_DIRECT_OVERRIDES_EXCLUDE` |
| aucun `REQUIRED` configuré | — | — | — | **REVIEW** | `NO_REQUIRED_CONFIGURED` |

### 6.3 Constat important sur les données actuelles — **D1-A validée**

Le projet de test (`78232924-…`) possède **6 mots-clés, tous `CONTEXT`** : aucun `REQUIRED`. Avec `keep_policy = REQUIRED_GATE`, **toutes ses qualifications seront `REVIEW`** avec la raison `NO_REQUIRED_CONFIGURED`.

**Ce n'est pas une erreur du moteur.** C'est un **diagnostic de configuration** :

- sévérité `CONFIG` (jamais `ERROR`) ;
- message non alarmant, ex. « Aucun mot-clé obligatoire (REQUIRED) n'est configuré pour ce projet : les documents sont analysés et conservés, mais restent en revue tant qu'aucun REQUIRED n'est défini. » ;
- le document, les scores et les preuves restent calculés et stockés normalement ;
- aucune perte de document, aucune exclusion.

La variante `SCORE_GATE` (D1-B) est **abandonnée** : elle permettrait des `KEEP` fondés sur des `CONTEXT`, contraires à l'exigence « Tunisie ne suffit pas ».

---

## 7. Scores

Tous bornés `[0,1]`, arrondis à 3 décimales **avant** stockage (stabilité des tests et du hash).

```text
keywordScore    = min(1, Σ poids(mots-clés REQUIRED+CONTEXT trouvés, actifs, langue compatible)
                        / max(1, Σ poids(tous REQUIRED+CONTEXT actifs, langue compatible)))
                  # EXCLUDED exclu du dénominateur : c'est une barrière, pas une couverture

geoScore        = 1.0 si DIRECT ; 0.6 si INDIRECT ; 0 sinon

competitorScore = min(1, nb concurrents distincts trouvés / max(1, nb concurrents actifs))

# Dimensions effectivement configurées (D7) :
#   K_configuré = ≥1 mot-clé REQUIRED ou CONTEXT actif
#   G_configuré = ≥1 périmètre GEOGRAPHIC actif
#   C_configuré = ≥1 concurrent actif
#
# Une dimension NON configurée est NEUTRALISÉE : son poids est retiré,
# puis les poids restants sont renormalisés. Elle n'est JAMAIS notée 0
# (aucune pénalité artificielle).

poids_actifs = (K_configuré ? wK : 0) + (G_configuré ? wG : 0) + (C_configuré ? wC : 0)

relevanceScore = poids_actifs > 0
    ? round( (wK'*keywordScore + wG'*geoScore + wC'*competitorScore), 3 )   # wX' = wX/poids_actifs
    : 0
```

Notes :

- **Le score est descriptif.** Il sert au classement et au diagnostic, **jamais** à déclencher `KEEP` ou `EXCLUDE` (D7). Seules les règles métier de §6 décident.
- Un `LOW_RELEVANCE` (sous `diagnostic_relevance = 0.35`) est une **information de classement**, pas un motif de rejet. Bandes indicatives : `LOW < 0.35 ≤ MEDIUM < 0.66 ≤ HIGH`, sans effet sur `decision`.
- Si les concurrencés ne sont pas configurés, `competitorScore` n'entre pas dans le calcul et la raison `COMPETITORS_NOT_CONFIGURED` est émise (sévérité `INFO`). Idem `PERIMETERS_NOT_CONFIGURED` / `KEYWORDS_NOT_CONFIGURED`. Aucun document n'est pénalisé par une dimension absente.
- Si **aucune** dimension n'est configurée : `relevanceScore = 0`, raison `NO_QUALIFICATION_CONFIGURATION` (sévérité `CONFIG`), décision `REVIEW`.
- Les occurrences multiples d'un même mot-clé ne gonflent pas le score (déduplication par `(normalized, group, language)`).
- `INDIRECT` est **réservé et non émis en P3.3** (aucune hiérarchie géographique dans le schéma). Décision **D4**.

---

## 8. Traçabilité (`reasons`)

Codes stables, ordonnés par priorité fixe (jamais par ordre d'insertion) :

| Code | Signification | Sévérité | Bloquant pour KEEP |
|---|---|---|---|
| `REQUIRED_SATISFIED` | ≥ 1 `REQUIRED` trouvé | `DECISION` | non |
| `REQUIRED_MISSING` | aucun `REQUIRED` trouvé | `DECISION` | oui |
| `NO_REQUIRED_CONFIGURED` | projet sans `REQUIRED` actif — **diagnostic de configuration, pas une erreur** | `CONFIG` | oui |
| `CONTEXT_ONLY` | seuls des `CONTEXT` trouvés | `DECISION` | oui |
| `EXCLUDED_PRESENT` | ≥ 1 `EXCLUDED` trouvé | `DECISION` | oui |
| `CONFLICT_REQUIRED_EXCLUDED` | `REQUIRED` **et** `EXCLUDED` présents | `DECISION` | oui |
| `EXCLUDE_DISABLED` | `wouldExclude` alors que `auto_exclude=false` | `INFO` | oui |
| `GEO_DIRECT` / `GEO_UNKNOWN` / `GEO_OUT_OF_SCOPE` / `GEO_NOT_CONFIGURED` | état géographique | `DECISION` / `CONFIG` | selon |
| `GEO_DIRECT_OVERRIDES_EXCLUDE` | géo directe, exclusion refusée | `INFO` | non |
| `COMPETITOR_MATCH` | ≥ 1 concurrent trouvé | `INFO` | non |
| `COMPETITORS_NOT_CONFIGURED` | aucun concurrent actif — dimension neutralisée | `INFO` | non |
| `PERIMETERS_NOT_CONFIGURED` | aucun périmètre géographique actif — dimension neutralisée | `INFO` | non |
| `KEYWORDS_NOT_CONFIGURED` | aucun mot-clé actif — dimension neutralisée | `CONFIG` | oui |
| `NO_QUALIFICATION_CONFIGURATION` | aucune dimension configurée | `CONFIG` | oui |
| `LANGUAGE_MISMATCH` | mot-clé ignoré pour langue | `INFO` | non |
| `LOW_RELEVANCE` | score sous `diagnostic_relevance` — **classement seulement** | `INFO` | **non** |
| `NO_SIGNAL` | aucun mot-clé, aucun concurrent | `DECISION` | oui |

Sévérités : `INFO` (information), `CONFIG` (configuration à compléter, jamais une erreur moteur), `DECISION` (justifie la décision).
`reasons` est un tableau `{ code, severity, message, evidence? }`. Pour `NO_REQUIRED_CONFIGURED` : « Aucun mot-clé obligatoire (REQUIRED) n'est configuré pour ce projet : les documents sont analysés et conservés, mais restent en revue tant qu'aucun REQUIRED n'est défini. »

---

## 9. Snapshot de configuration et `config_hash`

### 9.1 Construction

`buildEffectiveConfig(project, keywords, perimeters, competitors)` produit un objet **complet** :

- `schema_version`, `config_version` (`qualification_config_version`), politique et seuils effectifs (défauts appliqués) ;
- listes **actives uniquement**, chacune triée de façon stable :
  - mots-clés : `(group, normalized_phrase, language)` ;
  - périmètres : `(type, normalized_value ?? normalized(name))` ;
  - concurrents : `normalized_name` ;
- `aliases` triés + dédupliqués ;
- `ids` inclus dans le **snapshot** (audit), **exclus du payload de hash** (voir 9.2).

### 9.2 Hash canonique

- `hash_payload` = sous-ensemble **sémantique** du snapshot : aucune `id`, aucun `created_at`, aucun `updated_at`, aucun libellé humain non décisionnel.
- Canonicalisation : clés d'objet triées récursivement ; tableaux d'ensembles triés ; nombres à précision fixe (6 décimales) ; `JSON.stringify` sans espace ; encodage UTF-8.
- `config_hash = sha256_hex(hash_payload)`.

Le `hash_payload` inclut `engine_version` (entier, incrémenté à chaque changement de règle du moteur) : une évolution d'algorithme invalide les qualifications calculées avec l'ancienne version, sans réécrire l'historique.

**Pourquoi exclure les `id`** : recréer un mot-clé strictement identique ne change pas la sémantique de la configuration ; le hash doit rester stable. Décision **D3** (validée : exclusion).

### 9.3 Empreinte du document (D6)

Aucune colonne dédiée dans le schéma figé : l'empreinte est stockée dans `matches.meta.document_fingerprint`.

Elle porte sur le **contenu documentaire stable**, jamais sur le titre seul :

```text
fingerprint_payload = canonical_json({
  title:        normalize(title),
  content:      normalize(contentClean ?? contentExcerpt),   # cœur de l'empreinte
  language:     language ?? "und",
  published_at: ISO-8601 UTC | null,
  article_url:  URL canonique (schéma+hôte en minuscules, query et fragment retirés),
  source_type:  sourceType ?? null,
  source_name:  sourceName ?? null
})
document_fingerprint = sha256_hex(fingerprint_payload)
```

- Champs **exclus** : `processedItemId`, `processed_at`, `word_count`, `char_count`, `raw_item_id` (instables ou non sémantiques).
- Toute modification du **contenu**, de la langue, de la date de publication, de l'URL canonique ou de la source ⇒ nouvelle empreinte ⇒ nouvelle qualification.
- Un simple changement de titre **modifie aussi** l'empreinte (le titre fait partie du document), mais le contenu reste la composante principale : une empreinte réduite au titre est explicitement rejetée.

Ainsi, un document **modifié** après coup est correctement requalifié même à configuration identique. Décision **D6** (validée sous condition).

---

## 10. Persistance, historique, idempotence

### 10.1 API du service

```ts
qualifyDocument(projectId, processedItemId, trigger: 'MANUAL'|'RECONFIGURATION'): Promise<{
  created: boolean; qualificationId: string; result: QualificationResult;
}>
```

### 10.2 Séquence

1. **Appartenance** : `processedItem.findFirst({ where: { id, project_id: projectId } })`. Introuvable → `NotFoundException` (aucune écriture). C'est la barrière applicative ; la FK composite `(project_id, processed_item_id)` reste la barrière DB.
2. Charger la configuration (3 requêtes, préchargées par projet en mode lot).
3. Construire snapshot + hash + fingerprint.
4. Exécuter le moteur pur.
5. **Transaction** :
   - **première instruction** : `pg_advisory_xact_lock(hashtext('qualification:'+project_id+':'+processed_item_id))` (anti-course, aucune modification de schéma) ;
   - le verrou est tenu jusqu'au commit : une seconde transaction concurrente **attend**, puis relit l'état à jour ;
   - lire la dernière qualification `ORDER BY evaluated_at DESC, id DESC LIMIT 1` **après** acquisition du verrou (double vérification) ;
   - **no-op** si `latest.config_hash === hash` **et** `latest.matches.meta.document_fingerprint === fingerprint` → retourner `created:false` ;
   - sinon `create` avec `supersedes_id = latest?.id`, `trigger`, `config_version`, `config_hash`, `config_snapshot`, `matches`, `reasons`, scores, `found_*`, `decision`, `geo_decision`.
6. Aucun `update`, aucun `delete` sur `DocumentQualification` (append-only).
7. Une nouvelle ligne n'est créée **que si** la configuration (`config_hash`) **ou** le document (`document_fingerprint`) a changé.

### 10.3 Garanties

| Garantie | Mécanisme |
|---|---|
| Pas de qualification croisée entre projets | `where { id, project_id }` + FK composite |
| Idempotence | `config_hash` + `document_fingerprint` → no-op |
| Concurrence | verrou consultatif pris **avant** la lecture, tenu jusqu'au commit ; le second passage voit la ligne et fait no-op |
| Historique conservé | insert-only, `supersedes_id` en chaîne |
| Configuration reproductible | snapshot immuable + hash déterministe |
| Pas de doublon de course | verrou consultatif transactionnel |
| Aucun impact collecte/upload | module non branché sur ces flux en P3.3 |

### 10.4 Lot / CLI (dry-run uniquement en P3.3)

`backend/scripts/qualify-documents.js` :

- `--dry-run` (défaut) : calcule et imprime la distribution `KEEP/REVIEW/EXCLUDE`, les raisons et les scores, **sans écrire** ;
- `--apply` : **hors P3.3**, nécessitera une autorisation explicite distincte, une sauvegarde et un rapport (étape « P3.3-bis »).
- Aucune exécution sur les 25 `ProcessedItem` réels sans cette autorisation.

---

## 11. Les 9 tests

Convention : tests `1–7` et `9` **purement unitaires** (zéro I/O, zéro DB). Test `8` = intégration dans une **transaction Prisma annulée** (bilan net : 0 ligne), pour vérifier l'historique réel sans laisser de trace.

| # | Nom | Ce qui est prouvé | Assertions clés |
|---|---|---|---|
| 1 | **Isolation inter-projets (négatif)** | Un document du projet A ne peut pas être qualifié sous le projet B | `qualifyDocument(B, itemA)` lève `NotFoundException` ; **0 ligne** créée ; le moteur n'est jamais appelé ; (intégration) l'insertion directe avec `(project_id=B, processed_item_id de A)` viole la FK composite |
| 2 | **REQUIRED + géo DIRECT → KEEP** | Chemin nominal complet | `decision=KEEP`, `foundRequired` non vide, `keywordScore>0`, `geoDecision=DIRECT`, `reasons` contient `REQUIRED_SATISFIED`+`GEO_DIRECT`, pas de `wouldExclude` |
| 3 | **« Tunisie » seul → REVIEW** | La mise en garde métier | document contenant uniquement `Tunisie`/`tourisme` (tous `CONTEXT`), géo `DIRECT` ⇒ `decision=REVIEW`, `foundRequired=[]`, `CONTEXT_ONLY`, **jamais** `KEEP` |
| 4 | **EXCLUDED + `auto_exclude=false` → REVIEW** | Exclusion désactivée par défaut | `decision=REVIEW`, `wouldExclude=true`, `foundExcluded` renseigné, raison `EXCLUDED_PRESENT`+`EXCLUDE_DISABLED`, aucun `EXCLUDE` |
| 5 | **Frontière EXCLUDE** | Seul chemin d'exclusion + conflit | (a) `auto_exclude=true`, EXCLUDED présent, aucun REQUIRED, géo `OUT_OF_SCOPE` ⇒ `EXCLUDE` ; (b) idem + REQUIRED présent ⇒ `REVIEW`/`CONFLICT_REQUIRED_EXCLUDED` ; (c) idem + géo `DIRECT` ⇒ `REVIEW` |
| 6 | **Géographie** | Périmètres, alias/ISO, hors périmètre, inconnu | (a) alias/ISO ⇒ `DIRECT`, `foundPerimeters` normalisé ; (b) pays hors périmètre ⇒ `OUT_OF_SCOPE`, `geoScore=0`, REQUIRED présent ⇒ `REVIEW` ; (c) aucune mention ⇒ `UNKNOWN` ; (d) aucun périmètre configuré ⇒ `GEO_NOT_CONFIGURED` |
| 7 | **Concurrents + scores bornés + dimensions non configurées** | Concurrent trouvé vs concurrent d'un autre projet ; D7 | concurrent du projet B **jamais** compté pour A (même nom) ; `competitorScore>0` seulement pour le bon projet ; **sans concurrent configuré**, la dimension est neutralisée (poids renormalisés, aucune pénalité, raison `COMPETITORS_NOT_CONFIGURED`) ; tous scores ∈ `[0,1]` et à 3 décimales ; `matches` trié et déterministe sur 2 exécutions |
| 8 | **Historique append-only / supersedes / idempotence / concurrence** | Persistance réelle (D6) | (a) 1re qualification ⇒ 1 ligne ; (b) re-run même config+document ⇒ `created=false`, **toujours 1 ligne** ; (c) config modifiée ⇒ 2e ligne avec `supersedes_id=ligne1.id`, **ligne 1 inchangée**, hash/snapshot différents ; (d) **contenu modifié** (empreinte différente), config identique ⇒ nouvelle ligne ; (e) **deux qualifications simultanées** (`Promise.all`) ⇒ exactement **une** création, l'autre `created=false`, aucune ligne dupliquée ; (f) transaction annulée ⇒ 0 ligne persistée ; (g) `processed_at`/`word_count` modifiés sans changement de contenu ⇒ **no-op** (empreinte stable) |
| 9 | **`config_hash` canonique + parité de normalisation** | Reproductibilité et non-régression | (a) deux configs sémantiquement identiques (ordre des clés/alias/listes différent) ⇒ **même hash** ; (b) un changement sémantique (poids, seuil, alias) ⇒ hash différent ; (c) parité avec la copie de référence de `normalizeForMatch` sur un corpus (apostrophes courbes, espaces multiples, casse, accents) ; (d) `accent_insensitive=true` : `hotellerie` ↔ `hôtellerie` **sans** modifier `normalized_phrase` |

Couverture complémentaire attendue (dans les mêmes `describe`) : `WORD` vs `CONTAINS` vs `EXACT`, phrase multi-mots, regex échappée (`c++`, `a.b`), `aliases` vides, mot-clé vide ignoré (jamais inséré par P3.2, mais robustesse), document `contentClean=null` → `contentExcerpt`.

**Total : 9 blocs `describe`**, exécutables par `npx jest src/qualification --runInBand`.

---

## 12. Hors périmètre P3.3 (chantiers séparés)

- P3.4 : endpoints `POST /qualification/...`, UI de revue, filtres par décision.
- Branchement du moteur dans la collecte (`COLLECTION`) ou l'upload.
- Application de `gate_collection` (blocage de collecte).
- Backfill des qualifications réelles (`--apply`).
- Correction transactionnelle de `upload.service.ts` (`RESTRICT`).
- Enrichissement des données `ProjectPerimeter` (alias, `iso_code`, `level`) : **constat**, pas correction.
- Ajout de `REQUIRED` métier au projet de test : décision produit, pas technique.
- Refactor de `ai-enrichment.service.ts` pour consommer `common/text-normalize.ts` (parité testée d'abord).
- Commit/push, CI, production.

---

## 13. Risques et constats

| Risque / constat | Impact | Mitigation proposée |
|---|---|---|
| Projet de test sans `REQUIRED` → tout `REVIEW` | volume de `KEEP` nul | diagnostic `NO_REQUIRED_CONFIGURED` en sévérité `CONFIG` (D1-A), jamais présenté comme une erreur |
| Périmètres actuels sans `iso_code`/`aliases`/`level` (`Algérie`, `France`, `Tunisie` en clair) | « DZ », « TN », « Algeria » non détectés | matching littéral seulement ; compléter les données = chantier distinct |
| `INDIRECT` sans hiérarchie géographique | sémantique non définissable | réservé, non émis (D4) |
| Accents | faux négatifs `hotellerie` | fold au matching (D2), données intactes |
| Course sur deux qualifications simultanées | chaîne `supersedes` incorrecte | verrou consultatif transactionnel |
| `matches` volumineux | JSON lourd | bornes 5 occurrences/terme, 200 preuves, snippet 160 car. |
| `RESTRICT` + suppression de PDF | qualification bloque la suppression | test 8 en transaction annulée ; correction upload = chantier séparé |
| Confusion `Project.keywords` / `ProjectKeyword` | divergence de règles | le moteur lit **uniquement** `ProjectKeyword` |
| `gate_collection` présent dans le snapshot | attente d'effet | explicitement inactif en P3.3, documenté |

---

## 14. Décisions validées (2026-12-04)

| # | Décision | Statut (2026-12-04) |
|---|---|---|
| **D1** | Politique si aucun `REQUIRED` configuré | **Validée** — `REQUIRED_GATE` strict, tout `REVIEW`, diagnostic `NO_REQUIRED_CONFIGURED` de sévérité `CONFIG` (pas une erreur) |
| **D2** | `accent_insensitive` au matching | **Validée** — `true` par défaut, folding uniquement en mémoire, données intactes |
| **D3** | `config_hash` exclut les `id` volatils | **Validée** — hash sémantique uniquement |
| **D4** | `geo_decision = INDIRECT` | **Validée** — réservé, non émis en P3.3 |
| **D5** | Enregistrement du module Nest | **Validée** — oui, sans controller |
| **D6** | Idempotence = `hash` + `document_fingerprint` | **Validée sous condition** — empreinte sur le contenu documentaire stable ; verrou transactionnel ; test de concurrence obligatoire |
| **D7** | Poids `0.5 / 0.2 / 0.3`, seuil `0.35` | **Validée sous réserve** — le seuil est **diagnostic/classement uniquement** (jamais déclencheur) ; dimension non configurée **neutralisée**, jamais notée 0 |

---

## 15. Suivi

### Fait
- [x] P3.1 schéma appliqué et vérifié.
- [x] P3.2 backfill exécuté et vérifié (6 `CONTEXT/BACKFILL`).
- [x] Audit du schéma et des ADR P3.1 relus pour cadrer P3.3.
- [x] Plan technique, règles de décision, contrat de hash et 9 tests rédigés (ce document).
- [x] **D1–D7 validées par le demandeur** ; précisions A (diagnostic), B (empreinte/concurrence), C (seuil et dimensions non configurées) intégrées dans ce document.

### En cours
- [ ] **Attente de l'autorisation explicite d'implémentation P3.3.** Le plan est validé, l'exécution ne l'est pas encore.

### À faire (après autorisation explicite)
- [ ] Implémenter `common/text-normalize.ts` + module `qualification/` (moteur pur).
- [ ] Écrire les 9 tests (dont concurrence et dimensions non configurées) ; viser 9/9 verts, `tsc --noEmit` OK.
- [ ] CLI `--dry-run` et rapport de distribution sur le projet de test (sans écriture).
- [ ] Mettre à jour la documentation P3.3 avec les résultats réels.

### Bloqué volontairement
- [ ] P3.3 : en attente d'autorisation explicite.
- [ ] P3.4, backfill des qualifications, collecte/upload, CI, commit/push, production : hors périmètre.

---

## 16. Critères d'acceptation de P3.3

1. 9/9 tests verts, dont les négatifs inter-projets (tests 1, 7) et le test « `Tunisie` seul ≠ KEEP » (test 3).
2. Aucune modification de `schema.prisma`, des migrations, de `RawItem.hash`, de la collecte, de l'upload, des endpoints ou du frontend.
3. Moteur pur sans I/O ; service seul à écrire dans `DocumentQualification`, en append-only.
4. `config_hash` stable sur configurations sémantiquement identiques, différent sur changement sémantique ; `engine_version` inclus.
5. Idempotence prouvée : second passage même configuration **et même document** ⇒ `created=false`, aucune ligne supplémentaire ; contenu modifié ⇒ nouvelle ligne.
6. **Concurrence prouvée** : deux qualifications simultanées ⇒ une seule ligne créée, l'autre en no-op.
7. **Le seuil `diagnostic_relevance` n'influence aucune décision** : `KEEP`/`EXCLUDE` restent régis par §6 uniquement.
8. **Dimensions non configurées neutralisées** : aucun score concurrentiel/géographique artificiel à 0, poids renormalisés, raison `*_NOT_CONFIGURED`.
9. `NO_REQUIRED_CONFIGURED` émis en sévérité `CONFIG`, message non alarmant, document conservé et scores calculés.
10. `prisma validate` inchangé ; `tsc --noEmit` backend OK.
11. `git diff --stat` limité aux fichiers listés en §2 (+ `app.module.ts` si D5 = oui, + docs).
12. Rapport de fin : distribution `KEEP/REVIEW/EXCLUDE`, raisons, limites constatées, aucune écriture métier non autorisée.
