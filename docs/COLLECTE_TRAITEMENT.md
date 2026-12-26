# Collecte et traitement — VeilleAI (synthèse à jour)

> **Date** : 2026-12-26 · **Portée** : phases 1 (collecte) et 2 (traitement), fermées
> fonctionnellement au commit `ef9c107` (Lot 4). Ce document fusionne et remplace
> `EVOLUTION_FILTRAGE_AVANCE_COLLECTION_2026-12-25.md` et `INTEGRATION_EXTRACTION_PDF.md`.

## 1. Collecte — connecteurs

| Connecteur | Mécanisme |
|---|---|
| **RSS** | `rss-parser` (timeout 15 s) ; requêtes conditionnelles ETag / Last-Modified avec court-circuit `304` ; nettoyage HTML ; scraping de l'article si contenu trop court ; `hash = SHA-256(title + link)`. |
| **Web** | Axios + détection des liens d'articles ; découverte sitemap (lien déclaré, `robots.txt`, `/sitemap.xml`, descente d'index) sous les protections SSRF/robots existantes ; max 20 articles, délai 500 ms ; `hash = SHA-256(title + url)`. |
| **PDF** | liens `.pdf` extraits, téléchargés dans le stockage, texte extrait avant création du `RawItem`. |
| **API REST** | GET JSON ; détection du tableau utile (`payload`, `.items`, `.data`) ; pagination configurable **PAGE / OFFSET / CURSOR** avec reprise depuis le curseur/page persisté. |

**Sync incrémentale (Lot 2, `58896f8`)** : les validateurs (ETag, Last-Modified) et curseurs
de pagination sont persistés par source dans `CollectionPlanSource.metadata.sync_state` et
exposés dans `CollectionJob.logs.sources` (statut `DONE` / `NOT_MODIFIED` / `FAILED`, nombre
d'éléments récupérés et de doublons, dernier succès/échec, échecs consécutifs). Un échec ne
fait jamais avancer les curseurs ni les validateurs. Aucun changement de schéma.

## 2. Requêtes avancées, versions et simulation (Lots 1 et 3)

- Moteur AST (`advanced-query.ts`) : groupes de mots-clés, expressions exactes, AND/OR,
  exclusions, synonymes, opérateurs de site scopés dans l'AST (Lot 1, `c5ccc5e`).
- Requêtes mal formées (guillemet non fermé, parenthèses déséquilibrées, opérateur sans
  opérande) : l'AST partiel n'est pas évalué, la trace ajoute `ADVANCED_QUERY_INVALID`,
  la décision est promue à `REVIEW` ; les autres règles indépendantes continuent de s'appliquer.
- **Versioning des règles** : chaque modification de règles crée une version ; les versions
  sont listées et comparables.
- **Simulation explicable** : documents retenus / rejetés / à vérifier avec raisons et
  mots-clés déclencheurs ; comparaison avant/après entre deux simulations ; explications
  détaillées par règle (groupes, champs, règles prioritaires/contexte, exclusions
  neutralisées) — intégrés à l'UI du plan (Lot 3, `c5037f4`).
- Les connecteurs ne sont pas supposés interpréter uniformément la syntaxe Google Alerts :
  les règles sont adaptées aux capacités de chaque connecteur. Pour le type générique `API`,
  aucune requête native n'est transmise (`nativeQuerySupported: false`) : seul le
  post-filtrage VeilleAI s'applique, avec avertissement explicite.

## 3. Sources externes

Catalogue vérifié : `backend/src/collection-engine/connectors/external-sources.service.ts`.

- **Google Alerts** : pas d'API officielle. Créer l'alerte en mode « Flux RSS », puis ajouter
  l'URL générée (`https://www.google.com/alerts/feeds/<id>/<token>`) comme source RSS du plan.
- **Google Trends** : pas d'API publique ouverte — non intégré (exports CSV manuels ou
  tendances internes).
- **Google Ads API** : accès restreint (Developer Token + OAuth 2.0), hors périmètre actuel.
- APIs ouvertes branchables via le connecteur API : OpenAlex, Semantic Scholar, HAL,
  EUR-Lex (RSS), etc. — voir le catalogue dans le code pour quotas et conditions.

## 4. Extraction documentaire (Lot 4, `ef9c107`)

Point d'entrée unique : `DocumentExtractorService`
(`backend/src/pdf-extraction/document-extractor.service.ts`), utilisé par l'upload manuel
et par `CollectionManager`.

| Format | Méthode |
|---|---|
| PDF | `pdf-parse` 2.4.5 en processus fils borné (mémoire, délai, concurrence) ; signature `%PDF-` vérifiée ; pages et offsets absolus dans `content_raw`, tracés dans `metadata.pdf.pages[]`. |
| DOCX | ZIP + XML (`word/document.xml`), plafond de taille décompressée (anti bombe ZIP). |
| XLSX | `sharedStrings` + `inlineStr`, feuilles dans l'ordre du classeur. |
| PPTX | ordre de présentation via les relations, paragraphes `a:p`. |
| HTML / HTM | contenu principal (`main`/`article`/`body`) via Cheerio, suppression `script/style/nav/header/footer/form`. |
| TXT / MD / CSV | lecture texte (BOM géré). |

Limites PDF configurables : `PDF_EXTRACT_MAX_BYTES` (30 Mo), `PDF_EXTRACT_MAX_PAGES` (500),
`PDF_EXTRACT_MAX_CHARS_PER_PAGE` (20 000), `PDF_EXTRACT_MAX_CHARS` (2 000 000),
`PDF_EXTRACT_TIMEOUT_MS` (60 000), `PDF_EXTRACT_MEMORY_MB` (512),
`PDF_EXTRACT_CONCURRENCY` (2). Statuts explicites : `DONE`, `SKIPPED`
(`no_text_layer`, `password_protected`, `too_large`, `too_many_pages`), `FAILED`
(`corrupt`, `empty_file`, `not_a_pdf`, `file_missing`, `timeout`, `extraction_failed`).
En cas d'échec, la ligne `RawItem` est créée, le fichier conservé, `content_raw = null`.

**OCR réel (Lot 4)** : les pages PDF sans couche texte sont rendues par `pdftoppm` puis lues
par `tesseract` (`backend/src/pdf-extraction/ocr.service.ts`) ; le texte OCR est réinjecté
avec offsets recalculés (extracteur `pdf-parse+ocr`). Bornes : `PDF_OCR_MAX_PAGES` (20),
`PDF_OCR_TIMEOUT_MS` (120 000), `PDF_OCR_DPI`, `PDF_OCR_LANGS` (`fra+eng` par défaut),
`PDF_OCR_ENABLED=false` pour désactiver. **Production** : installer `tesseract-ocr` et
`poppler-utils` dans l'image backend ; sans ces binaires, repli propre (`SKIPPED`,
motif explicite), jamais d'exception non maîtrisée.

## 5. Upload manuel

`POST /uploads/pdf` (alias `POST /uploads/document`) accepte **PDF, DOCX, TXT, MD, CSV,
XLSX, PPTX, HTML, HTM** : droits vérifiés, signature vérifiée (`%PDF-`, `PK` pour OOXML),
SHA-256 et contrôle de doublon par projet, stockage via `StorageService` (MinIO ou local),
extraction, création du `RawItem`. Le nom de route `pdf` est conservé pour compatibilité.

## 6. Traitement aval

Nettoyage HTML (Cheerio), détection de langue, extraits et statistiques
(`ProcessingService`) ; déduplication avec conservation de la provenance par source ;
qualification `KEEP` / `REVIEW` / `EXCLUDE` et classification stratégique du corpus
(voir `CORPUS_QUALIFIE_CLASSIFICATION.md` et `VALIDATION_HUMAINE_REVIEW.md`).

## 7. Vérifications (Lot 4)

Backend : build OK ; 54 tests ciblés verts (dont OCR réel) ; suite complète 867 tests verts
(19 suites / 168 tests ignorés faute de DB/MinIO). Frontend : `tsc --noEmit` et build OK.
Fixtures : `backend/test/fixtures/ooxml/{sample.xlsx,sample.pptx,sample.html}`,
`backend/test/fixtures/pdf/scanned-ocr.pdf`.
