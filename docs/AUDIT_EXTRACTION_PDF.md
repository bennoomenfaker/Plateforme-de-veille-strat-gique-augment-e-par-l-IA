# Audit — Décision C : extraction du texte des PDF dans VeilleAI

Date : 2026-12-13 · Branche : `main` · Node.js **v24.18.0** · npm **12.0.2**
Portée : **audit en lecture seule**. Aucune dépendance installée, aucun fichier
applicatif modifié, aucun schéma Prisma touché, aucune migration, aucune écriture
en base, aucun accès à la production ni au VPS, aucun commit de code.

Sources lues : `backend/src/collection-engine/connectors/pdf-scraper.service.ts`,
`backend/src/collection-engine/collection.manager.ts`,
`backend/src/upload/upload.service.ts`,
`backend/src/processing/processing.service.ts`,
`backend/src/processing/content-quality.ts`, `backend/prisma/schema.prisma`,
`backend/package.json`, `backend/tsconfig.json`.

Métadonnées des paquets : lues le 2026-12-13 avec `npm view` et l'API npm
(downloads de la semaine du 2026-12-06 au 2026-12-12), plus les dépôts GitHub.

---

## 1. Constat de départ : le texte des PDF n'est jamais extrait

| Élément | Fichier:ligne | Constat |
|---|---|---|
| Liens PDF | `pdf-scraper.service.ts:110-118` | `fetchPdfLinks()` crée les items avec `content: null` |
| Téléchargement | `collection.manager.ts` (boucle de stockage) | Le fichier est écrit sous `uploads/pdfs/<uuid>.pdf` ; `RawItem.content_raw = item.content` donc `null` |
| Dépôt manuel | `upload.service.ts:86-92` | `require('pdf-parse')` appelle l'**API v1** dans un `try/catch` muet ; le module n'existe pas → `contentRaw = null` |
| Dépendance | `backend/package.json` | **`pdf-parse` n'est pas déclaré** : la ligne 86 est une dépendance fantôme |
| Traitement | `processing.service.ts:144` | `hasFile: Boolean(rawItem.file_path)` |
| Classification | `content-quality.ts:157-161` | `hasFile` + corps vide → statut **`OK`** (`file_attached`), pas `SKIPPED` |
| Résultat | `ProcessedItem` | Ligne `DONE` avec `char_count = 0`, puis qualification lancée sur un texte vide |

**Conséquence** : un PDF collecté est aujourd'hui « traité avec succès » alors
que son contenu textuel est inexistant. Aucune recherche, aucun extrait, aucune
citation, aucun étiquetage ne peut porter sur un PDF. C'est la seule lacune
fonctionnelle bloquante du Chantier 1.

Origine du `require('pdf-parse')` : l'API v1 (`pdf(buffer)`) a été remplacée par
une classe en v2 (`new PDFParse({data})`). Même si le paquet était installé
aujourd'hui, cet appel échouerait silencieusement.

---

## 2. Pipeline actuel et points d'insertion

```
Source PDF (URL de page)
   └─ PdfScraperService.fetchPdfLinks()   → items {title, url, content:null, isPdf:true}
   └─ PdfScraperService.downloadPdf()     → uploads/pdfs/<uuid>.pdf (+ contrôles SSRF/taille/signature)
   └─ RawItem { content_raw: null, file_path, metadata:{isPdf:true} }
        ↓  POST /processing (Job)
   └─ ProcessingService.processOneItem()
        ├─ cleanHtml(content_raw)                 ← texte vide
        ├─ assessContentQuality({hasFile:true})   ← OK / file_attached
        ├─ segmentParagraphs()                    ← aucun paragraphe
        ├─ ProcessedItem DONE (char_count 0)
        └─ QualificationService
```

Le point d'insertion naturel se situe **entre le téléchargement et la création
du `RawItem`**, et **dans le service d'upload** pour les dépôts manuels. Le
traitement (`ProcessingService`) n'a alors plus rien à changer : il reçoit un
`content_raw` déjà rempli et applique son nettoyage, sa segmentation en
paragraphes et sa qualification comme pour un article WEB.

Contraintes structurelles relevées :

| Contrainte | Preuve | Impact |
|---|---|---|
| `RawItem.content_raw` est `String? @db.Text` | `schema.prisma:489` | Texte long accepté, aucune page |
| `RawItem.metadata` est `Json?` | `schema.prisma:495` | Peut porter les offsets de pages **sans migration** |
| `ProcessedItem.content_clean` tronqué à **50 000** caractères | `processing.service.ts:170` | Un PDF long perd sa fin ; les offsets doivent rester calculés sur le texte stocké |
| Backend en **CommonJS** | `tsconfig.json:3` (`"module": "commonjs"`) | Une dépendance **ESM uniquement** demande un contournement |
| `uploads/pdfs` servi par `UploadService.serveFile` | `upload.controller.ts` | Le PDF original reste consultable : la traçabilité texte → fichier est possible |
| Aucun stockage vectoriel, aucun découpage en chunks | `grep -ri "chunk\|embedding\|pgvector"` → seulement `paragraph-index.ts` | Le RAG n'existe pas encore ; l'extraction doit seulement le **préparer** |

---

## 3. Tableau comparatif

Versions et licences vérifiées le 2026-12-13.

| Critère | `pdf-parse` **2.4.5** | `pdfjs-dist` **6.5.438** | `unpdf` **3.1.0** | `mupdf` **1.28.6** | `pdf2json` **4.1.1** |
|---|---|---|---|---|---|
| Licence | Apache-2.0 | Apache-2.0 | MIT | **AGPL-3.0-or-later** | Apache-2.0 |
| Éditeur / dépôt | mehmet-kozan | Mozilla | unjs | Artifex (MuPDF) | modesty |
| Dernière publication npm | 2025-10-29 | 2026-11-01 | **2026-12-12** | 2026-11-09 | 2026-11-06 |
| Dernier commit du dépôt | 2026-05-04 | 2026-12-13 | 2026-12-12 | 2026-11-09 | 2026-11-06 |
| Étoiles / issues ouvertes | 229 / 30 | 54 283 / 444 | 1 289 / **0** | — | — |
| Téléchargements / semaine | 13,1 M | 67,4 M | 14,5 M | 1,5 M | — |
| Node 24 | Oui (`>=20.16 <21 \|\| >=22.3`) | Oui (`>=22.13 \|\| >=24`) | Oui (« Node.js 24+ ») | Oui | Oui (`>=22.23.2`) |
| Format du module | CJS **et** ESM | CJS + ESM | **ESM uniquement** (`.mjs`) | CJS + ESM | CJS |
| Dépendances imposées | `pdfjs-dist@5.4.296` + `@napi-rs/canvas@0.1.80` (**21,3 Mo** dépaqueté) | aucune | `pdfjs-dist` (pair, optionnel), `@napi-rs/canvas` (optionnel) — **2,5 Mo** | binaire natif WebAssembly | aucune |
| Extraction page par page | Oui : `getText()` → `pages[{num, text}]` | Oui : `getPage(i).getTextContent()` | Oui : `extractText()` → `text: string[]` (un élément par page) | Oui : `page.toStructuredText()` | Non : un seul flux, pages reconstituées à la main |
| Numéros de page restitués | Oui, `num` explicite | Oui, via l'index | Oui, via l'index du tableau | Oui | Non |
| PDF malformés | `InvalidPDFException`, `PasswordException`, `FormatError` typées ; `stopAtErrors` (défaut `false` = récupération partielle) | Erreurs typées, très granulaire | Erreurs PDF.js relayées | Robuste (C, tolérant) | L'auteur de `pdf-parse` le décrit comme instable (fuites mémoire, erreurs non interceptables) |
| Gros fichiers / mémoire | Worker interne PDF.js ; le tableau binaire est **transféré** au worker | Contrôle total (flux, `range`, libération page par page) | Même moteur, API légère | Très économe (C/WASM) | Stream, mais fuites signalées |
| Isolation / délai dur | Aucun délai interne → à encadrer (processus fils) | Aucun délai interne → `loadingTask.destroy()` | Aucun délai interne | Aucun délai interne | Aucun |
| Chemin OCR | `getScreenshot()` rend les pages en PNG | rendu canvas possible | `renderPageAsImage()` + `inspectPages()` (détection des pages scannées) | rendu natif, OCR via `mutool` externe | Non |
| Intégration dans ce backend CommonJS | **Directe** (`require`) | Directe | **Contournement requis** | Directe | Directe |

### Points vérifiés dans le code publié

- `pdf-parse@2.4.5` expose `class TextResult { pages: Array<{num, text}>; text: string; total: number; getPageText(num) }`
  et `getText({partial, first, last, pageJoiner, stopAtErrors, …})` (fichier
  `dist/pdf-parse/cjs/index.d.cts`, docs `docs/options.md`).
- `unpdf@3.1.0` expose `extractText(source, {mergePages:false, pages:[…]})`
  → `{ totalPages, text: string[] }`, plus `inspectPages()` et `renderPageAsImage()`.
- `pdf-parse@2.4.5` **n'est pas** la version « supportware » : la v3 (à venir)
  annonce un modèle de soutien financier. Installer la v2 **avec une version
  exacte** évite toute montée vers la v3.
- `@napi-rs/canvas@0.1.80` fournit un binaire précompilé
  `@napi-rs/canvas-linux-x64-gnu` : aucun compilateur requis sur cette machine.
  Ce module ne sert qu'au **rendu d'images** et à `DOMMatrix`, pas à l'extraction
  de texte.

### Écartés d'office

- **`mupdf`** : AGPL-3.0-or-later. Un service SaaS propriétaire exigerait une
  licence commerciale Artifex. Hors sujet sans décision juridique.
- **`pdf2json`** : pas de numéros de page natifs, instabilité documentée par
  l'auteur de `pdf-parse` lui-même.
- **Outils externes** (`pdftotext`, `mutool`, `ocrmypdf`) : binaires système,
  installation hors npm, non reproductible sur un déploiement Node. À garder en
  option d'exploitation, pas comme dépendance du code.

---

## 4. Recommandation argumentée

**Recommandation : `pdf-parse@2.4.5`, version exacte (sans `^`).**

Raisons, dans l'ordre de poids :

1. **Compatibilité immédiate** avec le backend compilé en CommonJS
   (`tsconfig.json:3`). `unpdf` est ESM seul : avec `"module": "commonjs"`,
   TypeScript transforme `import()` en `require()`, ce qui échoue sur un module
   `.mjs`. L'utiliser demanderait de changer la cible de compilation du backend,
   donc de toucher à tous les modules : risque disproportionné pour une seule
   extraction.
2. **Résultat déjà paginé et numéroté** (`pages[{num, text}]`). C'est exactement
   la donnée nécessaire pour la traçabilité page → PDF et pour le futur
   découpage RAG. Aucun code de pagination à écrire.
3. **Licence Apache-2.0**, compatible avec un usage commercial fermé.
4. **Moteur Mozilla PDF.js** en dessous : le comportement sur PDF malformés est
   celui de PDF.js, pas celui d'un analyseur maison.
5. **Écosystème** : 13 M de téléchargements par semaine, erreurs typées
   (`InvalidPDFException`, `PasswordException`, `AbortException`).

Limites assumées de ce choix, à traiter dans l'intégration :

- Le dépôt bouge moins vite que `unpdf` (dernier commit mai 2026, 30 issues
  ouvertes). La version est donc **épinglée** et l'extraction est isolée derrière
  une interface interne : remplacer la bibliothèque ne touche qu'un fichier.
- 21,3 Mo dépaquetés, dont `@napi-rs/canvas` (binaire natif) inutile pour du
  texte seul. Coût disque, pas coût d'exécution.
- Aucun délai interne : un PDF piégeux peut bloquer un worker PDF.js. Il faut
  donc une **exécution en processus fils avec délai dur** (§5.2).
- Aucune limite mémoire interne : `max-old-space-size` du processus fils est la
  seule borne.

**Alternatives recevables**

| Situation | Choix |
|---|---|
| Si le backend passe un jour en ESM (`"module": "nodenext"`) | `unpdf@3.1.0` (MIT, 2,5 Mo, le plus actif, `inspectPages()` pour détecter les scans) |
| Si l'on veut piloter le flux, annuler une extraction, libérer page par page | `pdfjs-dist@6.5.438` en direct (plus de code, plus de contrôle) |
| Si un OCR devient obligatoire et que la licence AGPL est acceptée | `mupdf@1.28.6` |

---

## 5. Architecture d'intégration proposée

Aucun changement de schéma Prisma. Tout tient dans `RawItem.content_raw` (texte)
et `RawItem.metadata` (Json), plus `ProcessedItem` existant.

### 5.1 Nouveaux fichiers (proposition, non créés)

| Fichier | Rôle |
|---|---|
| `backend/src/collection-engine/pdf/pdf-extractor.service.ts` | Service Nest : validation, appel du processus fils, normalisation, résultat typé |
| `backend/src/collection-engine/pdf/pdf-extract.child.ts` | Script isolé, exécuté par `child_process.fork` : seul endroit qui importe `pdf-parse` |
| `backend/src/collection-engine/pdf/pdf-text.ts` | Fonctions pures : normalisation, offsets de pages, détection de pages vides (testables sans PDF) |
| `backend/src/collection-engine/pdf/__tests__/*.spec.ts` | Tests unitaires sur texte brut + tests d'intégration sur PDF d'exemple versionnés |

Fichiers modifiés plus tard, après autorisation :
`collection.manager.ts` (appel après `downloadPdf`), `upload.service.ts`
(remplacer le `require` v1), `processing.service.ts` (motif
`pdf_extract:<raison>`), `backend/package.json` (dépendance), `.env.example`
(limites).

### 5.2 Exécution isolée avec délai dur

```
PdfExtractorService.extract(filePath)
   ├─ 1. Contrôles avant lecture
   │     extension .pdf · signature %PDF- · taille ≤ COLLECT_MAX_PDF_BYTES (30 Mo)
   ├─ 2. fork('pdf-extract.child.js', { maxOldSpaceSize: 512, timeout: COLLECT_PDF_EXTRACT_TIMEOUT_MS })
   │     timeout par défaut : 60 s · killsignal SIGKILL · aucun héritage de stdio
   ├─ 3. Le fils renvoie un objet JSON borné (pages tronquées par page)
   └─ 4. destroy() du parser puis process.exit(0) dans le fils
```

Pourquoi un processus fils et pas un `worker_threads` : `pdf-parse` crée déjà son
propre worker PDF.js. Un `SIGKILL` sur un processus fils est la seule façon
fiable d'arrêter une extraction bloquée ; `parser.destroy()` ne garantit pas
d'interrompre une analyse en cours. Un processus fils isole aussi les fuites
mémoire de PDF.js du processus Nest.

Dans le fils :

```ts
const { PDFParse } = require('pdf-parse');
const parser = new PDFParse({ data: buffer, verbosity: 0, stopAtErrors: false });
try {
  const result = await parser.getText({
    pageJoiner: '\n\n',          // frontière de page explicite dans le texte
    lineEnforce: true,
  });
  // result.pages = [{ num, text }], result.total
} finally {
  await parser.destroy();
}
```

### 5.3 Limites (valeurs proposées, toutes surchargeables par variable d'environnement)

| Limite | Valeur | Variable |
|---|---|---|
| Taille du fichier | 30 Mo (déjà en place) | `COLLECT_MAX_PDF_BYTES` |
| Pages analysées | 500 | `COLLECT_PDF_MAX_PAGES` |
| Caractères par page | 20 000 | `COLLECT_PDF_MAX_CHARS_PER_PAGE` |
| Caractères totaux conservés | 2 000 000 | `COLLECT_PDF_MAX_CHARS` |
| Délai dur d'extraction | 60 s | `COLLECT_PDF_EXTRACT_TIMEOUT_MS` |
| Mémoire du processus fils | 512 Mo | constante |
| Extractions simultanées | 2 | `COLLECT_PDF_CONCURRENCY` |

Les pages au-delà de la limite de pages ne sont pas lues : le résultat porte
alors `truncated: true` et `pagesExtracted < totalPages`. Rien n'est supprimé.

### 5.4 Gestion des erreurs et motifs

| Situation | Motif enregistré | Statut du document |
|---|---|---|
| Fichier absent | `file_missing` | `ProcessedItem.FAILED` |
| Signature PDF absente | `not_a_pdf` | `FAILED` |
| Taille dépassée | `too_large` | `SKIPPED` (le fichier reste) |
| Délai dépassé | `timeout` | `FAILED` |
| PDF chiffré | `password_protected` | `SKIPPED` + `metadata.pdf.ocr_required = false` |
| PDF corrompu | `corrupt` | `FAILED` |
| Aucune couche texte (scan) | `no_text_layer` | `SKIPPED` + `metadata.pdf.ocr_required = true` |
| Extraction partielle | `partial` (pas une erreur) | `DONE`, `truncated: true` |

Formats : `ProcessedItem.error_message = 'pdf_extract:<raison>'` (255
caractères, contrainte existante) et détail complet dans
`RawItem.metadata.pdf.error`. Aucune exception non capturée ne remonte dans la
boucle de collecte : un PDF en échec ne doit pas interrompre le plan.

**Correction nécessaire de `content-quality.ts`** (à faire dans un lot séparé) :
`hasFile: true` ne doit plus suffire à déclarer un document `OK`. La règle
proposée : `hasFile` **et** `pdf_extract` réussi → `OK` ; `hasFile` **sans**
texte extrait → `SKIPPED` avec motif `pdf_no_text`. Sinon, un PDF scanné sera
qualifié comme un document vide.

### 5.5 Conservation des pages et traçabilité

Texte stocké : concaténation des pages séparées par `\n\n`, **sans marqueur
textuel**. Les marqueurs de type `[page 3]` pollueraient les extraits, les
citations et les offsets de paragraphes.

La page de chaque caractère est décrite dans `RawItem.metadata.pdf` :

```json
{
  "pdf": {
    "extractor": "pdf-parse",
    "extractor_version": "2.4.5",
    "extracted_at": "2026-12-13T15:10:00.000Z",
    "sha256": "<empreinte du fichier>",
    "file_path": "uploads/pdfs/<uuid>.pdf",
    "total_pages": 42,
    "pages_extracted": 42,
    "truncated": false,
    "duration_ms": 3120,
    "pages": [
      { "n": 1, "offset": 0, "length": 1840, "chars": 1820, "empty": false },
      { "n": 2, "offset": 1842, "length": 2103, "chars": 2095, "empty": false }
    ],
    "ocr_required": false
  }
}
```

Chaîne de traçabilité complète, sans nouvelle table :

```
ProcessedItem.metadata.paragraphs[i].offset   (déjà produit par segmentParagraphs)
   → offset dans content_clean (≤ 50 000 car.)
   → RawItem.content_raw (≤ 2 000 000 car.)
   → RawItem.metadata.pdf.pages[]   (page n)
   → RawItem.metadata.pdf.sha256 + file_path   (PDF original servi par /uploads)
   → RawItem.article_url / source_url   (provenance)
```

Point d'attention : `ProcessedItem.content_clean` est tronqué à 50 000
caractères. Pour un PDF long, la troncature coupe le texte. Deux options, à
arbitrer plus tard : (a) conserver ce plafond et documenter la perte, (b)
stocker le texte complet d'un PDF plusieurs fois découpé. L'audit recommande
(a) pour l'instant, avec `metadata.pdf.truncated_in_processed = true` afin que
la perte soit mesurable.

### 5.6 Préparation du découpage et du RAG

Rien à installer aujourd'hui : le dépôt n'a **aucun** stockage vectoriel ni
service d'embeddings. L'extraction doit seulement rendre le découpage possible
sans re-parcourir le PDF :

- bornes de pages connues (`pages[].offset/length`) → découpage **par page**
  puis par paragraphe, jamais à travers une frontière de page ;
- chaque futur chunk porte `{ raw_item_id, project_id, page, paragraph_index,
  sha256 }` : la citation remonte au PDF et à la page ;
- une page vide ou `ocr_required` est exclue du futur index, pas du stockage ;
- la taille de chunk proposée est **800 à 1 200 caractères avec 15 % de
  recouvrement**, alignée sur `paragraph-index.ts` (T-5.10) plutôt que sur des
  fenêtres fixes.

### 5.7 OCR (évolution, pas ce lot)

Deux chemins, aucun installé :

1. `pdf-parse.getScreenshot()` (ou `unpdf.renderPageAsImage()`) → image PNG →
   `tesseract.js@7.0.0` (Apache-2.0, WASM, sans binaire système). Coût : lent,
   gourmand, qualité variable.
2. `ocrmypdf` / `tesseract` en binaire système, hors processus Node, appelé par
   un job dédié. Meilleure qualité, mais dépendance d'exploitation.

La détection `ocr_required` (§5.4) est le prérequis dans les deux cas : elle
permet de mesurer combien de PDF sont concernés **avant** de choisir.

---

## 6. Risques et limites

| Risque | Gravité | Traitement proposé |
|---|---|---|
| Processus fils bloqué malgré le délai | Moyenne | `SIGKILL` + compteur d'échecs par source ; au-delà de 3 `timeout`, la source passe en alerte |
| Fuite mémoire PDF.js sur un PDF piégeux | Moyenne | processus fils jetable + `maxOldSpaceSize=512` ; le processus Nest n'est jamais exposé |
| PDF scannés invisibles (aucun texte) | **Élevée** | `ocr_required` + correction de `content-quality.ts` (§5.4) |
| Troncature à 50 000 caractères dans `ProcessedItem` | Moyenne | documentée et mesurée (`truncated_in_processed`) |
| Version `pdf-parse` figée, dépôt peu actif | Faible | version exacte, interface interne, remplacement en un fichier |
| `@napi-rs/canvas` binaire natif absent sur une autre plateforme | Faible | vérifié pour `linux-x64-gnu` ; n'entre pas dans le chemin texte |
| Installer `pdf-parse` sans `^` puis oublier de le mettre à jour | Faible | revue annuelle ; `npm outdated` en CI |
| `pageJoiner` par défaut (`-- page 1 of 12 --`) | Faible | explicitement neutralisé (`pageJoiner: '\n\n'`) : pas de marqueur dans le texte |
| Perte silencieuse actuelle (`try/catch` de `upload.service.ts`) | **Élevée** | remplacer par l'appel au service d'extraction, qui remonte le motif |

**Non mesuré** : aucune extraction réelle n'a été exécutée (installation
interdite). Les chiffres de mémoire et de durée (§5.3) sont des **bornes de
sécurité**, pas des mesures. Ils seront à vérifier sur 10 PDF réels après
installation, avant d'ouvrir la collecte PDF en production.

---

## 7. Dépendance recommandée

```json
"pdf-parse": "2.4.5"
```

| Champ | Valeur vérifiée |
|---|---|
| Version publiée | **2.4.5** (npm `latest`, publiée le 2025-10-29) |
| Licence | **Apache-2.0** (`LICENSE`, 11 357 octets) |
| Moteurs déclarés | `node >=20.16.0 <21 \|\| >=22.3.0` → couvre Node **24.18.0** |
| Dépendances transitives | `pdfjs-dist@5.4.296`, `@napi-rs/canvas@0.1.80` |
| Taille dépaquetée | 21 255 998 octets (~21,3 Mo) |
| Format | CJS **et** ESM → compatible `"module": "commonjs"` |
| Empreinte | à relever après installation (`npm ls pdf-parse`, `package-lock.json`) |

Commande exacte, **à exécuter seulement après autorisation** :

```bash
cd backend && npm install --save-exact pdf-parse@2.4.5
```

`--save-exact` est volontaire : il empêche une montée automatique vers la v3
(modèle de soutien financier annoncé) et vers un `pdfjs-dist` non testé.

Licence et portée : Apache-2.0 autorise l'usage commercial et la modification ;
la redistribution du binaire doit conserver la notice. Aucune clause copyleft
contaminante. `@napi-rs/canvas` est MIT.

---

## 8. Ce qui reste à décider

1. **Autorisation d'installation** de `pdf-parse@2.4.5` (aucune installation
   faite à ce jour).
2. **Autorisation de modifier `content-quality.ts`** : sans elle, un PDF scanné
   reste qualifié comme document valide.
3. **Choix sur la troncature à 50 000 caractères** de `ProcessedItem` : acceptée
   et mesurée, ou relevée pour les PDF.
4. **Confirmation des limites** du §5.3 (pages, caractères, délai, concurrence).

Aucun de ces points ne peut avancer sans votre accord explicite. L'audit
s'arrête ici.
