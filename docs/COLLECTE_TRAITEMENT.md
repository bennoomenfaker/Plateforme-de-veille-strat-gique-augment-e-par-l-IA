# Collecte et traitement — VeilleAI (synthèse à jour)

> **Date** : 2026-12-26 · **Portée** : phases 1 (collecte) et 2 (traitement), fermées
> fonctionnellement au commit `ef9c107` (Lot 4). Ce document fusionne et remplace
> `EVOLUTION_FILTRAGE_AVANCE_COLLECTION_2026-12-25.md` et `INTEGRATION_EXTRACTION_PDF.md`.

## 1. Collecte — connecteurs

| Connecteur | Mécanisme |
|---|---|
| **RSS** | `rss-parser` (timeout 15 s) ; téléchargement borné en taille (`MAX_DOWNLOAD_BYTES`, agents SSRF-sûrs, redirections revalidées) aussi sur le chemin sans validateur ; requêtes conditionnelles ETag / Last-Modified avec court-circuit `304` ; nettoyage HTML ; scraping de l'article si contenu trop court ; `hash = SHA-256(title + link)`. Un flux en panne lève une erreur explicite (jamais une liste vide silencieuse) ; Atom et flux mal formé couverts par tests. |
| **Web** | Axios + détection des liens d'articles ; découverte sitemap (lien déclaré, `robots.txt`, `/sitemap.xml`, descente d'index) sous les protections SSRF/robots existantes ; max 20 articles, délai 500 ms ; `hash = SHA-256(title + url)`. Une seule requête par article fournit texte + métadonnées éditoriales déclarées (`canonical`, auteur, éditeur, langue, description, type) via `extractRichMetadata`. Le mode de rendu (`AUTO` / `HTTP_ONLY` / `BROWSER`) est configurable par source en paramètres avancés. |
| **PDF** | liens `.pdf` extraits, téléchargés dans le stockage, texte extrait avant création du `RawItem`. |
| **API REST** | Méthode whitelistée (**GET / HEAD / POST**, toute autre valeur retombe sur GET) ; headers personnalisés filtrés (noms RFC 7230, valeurs sans CRLF, headers de transport refusés : `Host`, `Content-Length`, `Transfer-Encoding`, `Connection`) ; GET JSON ; détection du tableau utile (`payload`, `.items`, `.data`) ; pagination configurable **PAGE / OFFSET / CURSOR** (exposée en UI avancée, conservée par le service) avec reprise depuis le curseur/page persisté. XML non supporté (limite explicite). |

**Sync incrémentale (Lot 2, `58896f8`)** : les validateurs (ETag, Last-Modified) et curseurs
de pagination sont persistés par source dans `CollectionPlanSource.metadata.sync_state` et
exposés dans `CollectionJob.logs.sources` (statut `DONE` / `NOT_MODIFIED` / `FAILED`, nombre
d'éléments récupérés et de doublons, dernier succès/échec, échecs consécutifs). Un échec ne
fait jamais avancer les curseurs ni les validateurs. Aucun changement de schéma.

**Contenu modifié à URL constante (CH-1A P0)** : l'empreinte titre+URL identifie l'occurrence,
mais un GUID/une URL identiques ne signifient pas « inchangé ». Le manager compare le
`content_sha256` du texte entrant à celui stocké : différent → mise à jour du `RawItem`
existant (métadonnées **fusionnées** : provenance et historique conservés, `content_updated_at`,
`previous_content_sha256`, `previous_collection_job_id`) comptée dans `updated` (distinct de
`duplicates`) ; identique → doublon réel compté sans réécriture. Compteurs exposés dans
`CollectionJob.logs` (global et par source) et dans la réponse du run.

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

Backend : build OK ; suite ciblée CH-1A 107/107 verte (9 suites : RSS, sync, Web/sitemap,
navigateur Playwright 20/20 Chromium réel + fixtures locales dont React/Vue/page vide/
échec de lancement Chromium, politeness, manager, redaction secrets, sécurité) ; suite
complète Lot 4 : 867 tests verts (19 suites / 168 tests ignorés faute de DB/MinIO).
Frontend : `tsc --noEmit` OK.
Fixtures : `backend/test/fixtures/ooxml/{sample.xlsx,sample.pptx,sample.html}`,
`backend/test/fixtures/pdf/scanned-ocr.pdf`.
