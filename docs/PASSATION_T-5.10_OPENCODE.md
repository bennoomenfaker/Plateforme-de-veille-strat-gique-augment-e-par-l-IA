# Passation — T-5.10 : extraction par paragraphe et traçabilité

> **Date** : 2026-12-10 (volet paragraphes) — **complété le 2026-12-11**
> **Agent** : OpenCode
> **Statut** : ✅ `DONE` (local) — paragraphes/offsets/traçabilité **et**
> étiquetage multi-dimensions. Migration additive appliquée **en local
> uniquement** le 2026-12-11 après sauvegarde restaurée-vérifiée ; câblage
> `TaggingService`/`TaggingController` + offsets `Evidence` ; 12 tests
> d'intégration DB ; 37 suites / 276 tests backend PASS.
> **Périmètre respecté** : aucun SSH/VPS/prod, aucune base de production, aucun
> commit/push, aucun redémarrage de service, aucune migration `dev/reset`.
> Voir `MIGRATION_T-5.10_INFORMATION_TAGS_PREPARATION.md` pour l'application.

---

## 1. Objectif de la tâche

Définition (roadmap, P9) : transformer un article en informations élémentaires
rattachées à des paragraphes, avec :

1. une extraction **structurée par paragraphe** ;
2. des **offsets cohérents** avec le texte original ;
3. un **lien paragraphe ↔ document** ;
4. aucune citation/date/page inventée ;
5. la possibilité de **retrouver le passage justifiant un fait** ;
6. la non-régression des **documents déjà traités** ;
7. la réutilisation de l'existant, sans duplication.

La cible documentée complète (P9) inclut aussi `InformationTag`,
`ProjectTagDefinition` et des colonnes d'offsets sur `Evidence` : cette partie
exige une **migration additive**, hors autorisation actuelle.

---

## 2. État initial constaté

- L'unité d'analyse était l'**article entier** (`ProcessedItem`).
- `cleanHtml()` faisait `text.replace(/\s+/g, ' ')` : **tous les paragraphes**
  étaient fusionnés en une seule ligne, rendant toute segmentation par offsets
  impossible sans retraitement.
- La vérification de citation existait déjà (`findExactQuote`, T-5.9) mais ne
  retournait **ni position ni paragraphe**.
- `ProcessedItem.metadata` (JSON) existait et **n'était pas utilisé** par le
  traitement : aucun besoin de migration pour y stocker un index.
- `ProcessedItem.content_clean` est conservé tel quel (tronqué à 50 000
  caractères) : c'est la seule source de vérité du texte.

---

## 3. Ce qui a été implémenté

### 3.1 Nettoyage HTML préservant les blocs

Fichier : `backend/src/processing/processing.service.ts`

- `<br>` → `\n` ; fermeture de `p, div, li, h1…h6, section, article,
  blockquote, tr, table, ul, ol` → frontière de paragraphe ;
- compactage **ligne par ligne** (espaces seulement), sans supprimer de contenu ;
- repli sans cheerio conservant les frontières (`<br>`, `</p>`, etc.).

Effet : `content_clean` contient désormais des `\n\n` entre blocs, ce qui rend la
segmentation utile. Les documents **déjà** en base ne sont pas modifiés : leur
index est recalculé à la volée (cf. §3.3).

### 3.2 Vérification de citation avec offsets

Fichier : `backend/src/common/quote-range.ts`

- `normalizeForQuoteMatch()` (déplacée ici, ré-exportée pour compatibilité) ;
- `findQuoteRange(content, quote)` → `{ start, end, found }` ou `null` ;
- **même règle** que `findExactQuote` : citation présente mot pour mot, longueur
  15–600 caractères, au moins 3 tokens, contiguïté vérifiée après normalisation
  des apostrophes/guillemets/espaces ;
- les remplacements d'apostrophes sont 1→1 : les offsets restent valides dans le
  texte d'origine.

`backend/src/ai-enrichment/quote-verification.ts` réutilise désormais
`findQuoteRange` (API publique inchangée : `findExactQuote`).

### 3.3 Index de paragraphes

Fichier : `backend/src/common/paragraph-index.ts`

- `segmentParagraphs(text)` : blocs séparés par ligne vide (sinon retour à la
  ligne), sous-découpage déterministe des blocs > 4 000 caractères en préférant
  une fin de phrase, plafond 1 000 paragraphes ;
- index : `{ version, sourceCharCount, sourceHash, paragraphs[] }` où chaque
  paragraphe porte `index`, `charStart`, `charEnd`, `pageNumber` ;
- `isParagraphIndex()` / `readParagraphIndex()` : validation défensive (version,
  hash 64 hex, entiers, bornes, non-chevauchement, ordre) ;
- `getDocumentParagraphs(content, metadata)` : utilise l'index stocké **seulement**
  si longueur + hash correspondent ; sinon recalcul (`computed`, `stale`) ;
- `locateQuoteInParagraphs(content, quote, paragraphs)` : vérifie d'abord la
  citation (`findQuoteRange`), puis renvoie
  `{ paragraphIndex, charStart, charEnd, pageNumber, spansParagraphs }` ; une
  citation inventée/reformulée renvoie `null`.

Persistance : `ProcessedItem.metadata.paragraphs`, calculé sur le contenu
**réellement stocké** (`slice(0, 50000)`), donc offsets toujours cohérents avec
`content_clean`.

### 3.4 Service et API

Fichier : `backend/src/processing/processing.service.ts`

- `getParagraphs(id)` : index + texte de chaque paragraphe, signale
  `computed`/`stale` ;
- `locateQuote(id, quote)` : citation exacte → paragraphe, sinon
  `verified=false` et `quote=null` ; citation < 15 caractères → `400`.

Fichier : `backend/src/processing/processing.controller.ts`

- `GET /processed-items/:id/paragraphs`
- `GET /processed-items/:id/paragraphs/locate?quote=…`

Les deux routes résolvent d'abord le projet du document et appellent
`OrgAccessService.assertProjectRead` : **aucun accès inter-projets**.

### 3.5 Traçabilité dans l'enrichissement

Fichier : `backend/src/ai-enrichment/ai-enrichment.service.ts`

- l'index est obtenu via `getDocumentParagraphs(content, item.metadata)` (recalcul
  à la volée si absent) ;
- chaque citation vérifiée est enrichie de son `paragraph` (offsets + index) ;
- ces citations sont persistées dans
  `EnrichedItem.raw_response.factual.citations[].paragraph` — **aucune migration**.

---

## 4. Modèle de données (sans migration)

```jsonc
// ProcessedItem.metadata
{
  "paragraphs": {
    "version": 1,
    "sourceCharCount": 1234,
    "sourceHash": "sha256-64-hex",
    "paragraphs": [
      { "index": 0, "charStart": 0, "charEnd": 87, "pageNumber": null }
    ]
  }
}
```

```jsonc
// EnrichedItem.raw_response.factual.citations[i]
{
  "factId": "F1",
  "quote": "fragment exact du document",
  "paragraph": {
    "paragraphIndex": 0,
    "charStart": 12,
    "charEnd": 39,
    "pageNumber": null,
    "spansParagraphs": false
  }
}
```

**Schéma Prisma inchangé**, aucun dossier `prisma/migrations` modifié.

---

## 5. Compatibilité avec l'existant

- Documents déjà traités : index absent → **recalcul à la volée**, aucune
  réécriture, aucune migration, aucune perte.
- Index périmé (contenu modifié) : détecté par `sourceCharCount` + `sourceHash`,
  recalculé et signalé (`computed=true`, `stale=true`).
- `findExactQuote` conserve son contrat (tests T-5.9 verts).
- Aucune donnée historique n'est écrasée : `raw_response` est versionné comme
  avant (`EnrichedItemVersion`).

---

## 6. Tests exécutés (résultats réels)

| Commande | Résultat |
|---|---|
| `npx jest --runInBand src/common/__tests__/paragraph-index.spec.ts src/processing/__tests__/processing-paragraphs.spec.ts` | **30/30 PASS** (20 + 10) |
| `npx jest --runInBand src/processing src/ai-enrichment src/qualification` | **24 suites / 144 tests PASS** |
| `npx jest --runInBand src/processing/__tests__/processing-qualification.integration.spec.ts` | **5/5 PASS** (base locale `veille_db`) |
| `npx jest --runInBand` | **34 suites / 217 tests PASS** |
| `npx tsc --noEmit` (backend) | **0 erreur** |
| `npm run build` (backend, `nest build`) | **OK** |
| `npx tsc --noEmit` (frontend) | **0 erreur** |
| `npm run build` (frontend, `vite build`) | **OK** (alerte taille de chunk préexistante) |

Couverture des nouveaux tests :

- offsets qui restituent exactement le texte ; ordre et non-chevauchement ;
- segmentation RSS (retours simples) ; sous-découpage borné ; plafond ;
- texte vide → `null` ; index invalide/périmé ignoré puis recalculé ;
- citation exacte → bon paragraphe ; apostrophes typographiques ; citation
  inventée refusée ; citation trop courte refusée ; citation multi-paragraphes ;
- persistance `metadata.paragraphs` cohérente avec `content_clean` ;
- documents existants sans index ; `404` document inconnu ; `400` citation
  courte ; isolation via le contrôle d'accès (routes).

---

## 7. Limites connues

1. **`pageNumber = null`** : `pdf-parse` ne conserve pas la pagination dans le
   texte extrait ; aucune page n'est inventée.
2. **Étiquetage multi-dimensions non implémenté** : `InformationTag`,
   `ProjectTagDefinition` et les colonnes `Evidence.paragraph_index` /
   `char_start` / `char_end` / `page_number` exigent une **migration additive**.
   Aucun modèle JSON parallèle n'a été créé pour éviter un doublon de modèle
   métier (§3.3 de `PLAN_AMELIORATION_VEILLEAI.md`).
3. **Pas d'UI** pour parcourir les paragraphes : API uniquement, conformément au
   périmètre minimal (l'UI de qualification T-5.7 n'est pas modifiée).
4. **Index plafonné** : 1 000 paragraphes et 4 000 caractères par paragraphe ;
   au-delà, la fin du document n'est pas indexée (mais `content_clean` reste
   intégral).
5. **Segmentation heuristique** : elle ne remplace pas une segmentation
   sémantique ; elle est déterministe et vérifiable.

---

## 8. Prochaine étape recommandée

Pour terminer T-5.10, préparer **une migration additive unique** (à autoriser
explicitement avant création/application) :

1. `enum TagDimension` + `InformationTag` + `ProjectTagDefinition` (voir
   `CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` §3.4) ;
2. colonnes `Evidence.paragraph_index`, `char_start`, `char_end`, `page_number`
   (nullable, rétrocompatibles) ;
3. écriture des tags par le backend **après** validation des sorties LLM
   (« l'IA propose, le backend vérifie, l'analyste valide ») ;
4. tests d'isolation multi-projets et de non-régression sur les preuves
   existantes ;
5. mise à jour des docs et journal.

En attendant l'autorisation : ne pas créer de table, ne pas modifier le schéma,
ne pas dupliquer les tags dans un JSON parallèle.

---

## 9. Fichiers touchés

| Fichier | Nature |
|---|---|
| `backend/src/common/quote-range.ts` | nouveau — citation exacte + offsets |
| `backend/src/common/paragraph-index.ts` | nouveau — segmentation, index, localisation |
| `backend/src/common/__tests__/paragraph-index.spec.ts` | nouveau — 20 tests |
| `backend/src/ai-enrichment/quote-verification.ts` | réutilise `findQuoteRange` |
| `backend/src/ai-enrichment/ai-enrichment.service.ts` | paragraphe des citations vérifiées |
| `backend/src/processing/processing.service.ts` | nettoyage par blocs, index, lecture/localisation |
| `backend/src/processing/processing.controller.ts` | 2 routes scopées projet |
| `backend/src/processing/__tests__/processing-paragraphs.spec.ts` | nouveau — 10 tests |
| `docs/ETAT_AVANCEMENT_VEILLEAI.md` | statut, preuves, journal, prochaine tâche |
| `docs/ROADMAP_GLOBALE_VEILLEAI.md` | état T-5.10 et constat |
| `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` | §8.1 mécanisme et limites |
| `docs/DECISIONS_ARCHITECTURE_VEILLEAI.md` | ADR-018 |
| `docs/PASSATION_T-5.10_OPENCODE.md` | ce document |

Aucune modification de `backend/prisma/schema.prisma` ni de
`backend/prisma/migrations/`.

---

## 10. Commandes utiles pour reprendre

```bash
cd /home/himawari/workSpace/veille/backend
npx jest --runInBand src/common/__tests__/paragraph-index.spec.ts
npx jest --runInBand src/processing/__tests__/processing-paragraphs.spec.ts
npx jest --runInBand src/processing src/ai-enrichment src/qualification
npx jest --runInBand
npx tsc --noEmit
npm run build

cd ../frontend
npx tsc --noEmit
npm run build
```
