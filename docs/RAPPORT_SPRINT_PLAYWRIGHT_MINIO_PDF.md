# Rapport de sprint — Playwright, MinIO, extraction PDF

Date : 2026-12-13 · Branche : `main` · Dernier commit : `c7b357c`

| Étape | État |
|---|---|
| 1. Playwright (sites SPA) | **livrée**, validée par l'utilisateur |
| 2. MinIO et stockage centralisé | **livrée**, validée par l'utilisateur |
| 3. Extraction du texte PDF/DOCX/TXT | **livrée** (ce rapport) |
| OCR, embeddings, RAG | **non commencés** |

Détail de l'étape 3 : `docs/INTEGRATION_EXTRACTION_PDF.md`.
Détail de l'étape 2 : `docs/INTEGRATION_MINIO.md`.
Détail de l'étape 1 : `docs/INTEGRATION_PLAYWRIGHT.md`.

---

## 1. Dépendance et version exacte

| Paquet | Version | Licence |
|---|---|---|
| `playwright` | 1.61.0 (exacte) | Apache-2.0 |
| `minio` | 8.0.7 (exacte) | Apache-2.0 |
| `pdf-parse` | **2.4.5** (exacte) | Apache-2.0 |
| `pdfjs-dist` (transitive) | 5.4.296 | Apache-2.0 |
| `@napi-rs/canvas` (transitive) | 0.1.80 | MIT |
| Serveur MinIO | RELEASE.2025-09-07T16-13-09Z | AGPL-3.0 (service) |

`pdf-parse@2.4.5` accepte Node 24.18 (`engines`) et fournit un point d'entrée
CommonJS. **Aucune dépendance ajoutée pour Word** : le DOCX est lu par un
lecteur ZIP + XML interne.

---

## 2. Architecture d'extraction

```
UploadService ─┐
CollectionManager ─┴─► DocumentExtractorService ─┬─► PdfExtractorService (processus fils)
                                                 ├─► DOCX (ZIP + XML)
                                                 └─► TXT (UTF-8 / UTF-16)
        │
        ▼
StorageService.download() → fichier temporaire 0600 → pdf-parse → pdf-text.ts
        │
        ▼
RawItem.content_raw + metadata.pdf { status, pages[], offsets, sha256, … }
```

- Le PDF est lu **via `StorageService`** : aucun chemin MinIO traité comme un
  fichier local, aucun SDK S3 dans l'extracteur.
- Une seule logique d'extraction pour l'import manuel et la collecte.
- Un fichier temporaire par extraction, supprimé dans tous les cas.

---

## 3. Fichiers créés et modifiés

### Créés (étape 3)

- `backend/src/pdf-extraction/` : `pdf-extraction.types.ts`, `pdf-text.ts`,
  `pdf-extract.child.ts`, `pdf-extractor.service.ts`, `ooxml-text.ts`,
  `document-extractor.service.ts`, `document-extraction.module.ts`
- Tests : `pdf-text.spec.ts`, `ooxml-text.spec.ts`,
  `pdf-extractor.integration.spec.ts`, `pipeline-pdf.integration.spec.ts`,
  `upload-extraction.spec.ts`, `collection-pdf-extraction.spec.ts`,
  `processing-pdf.spec.ts`, `fake-extractor.ts`
- `backend/scripts/generate-pdf-fixtures.js`,
  `backend/scripts/generate-docx-fixtures.py`
- `backend/test/fixtures/pdf/*.pdf` (9), `backend/test/fixtures/docx/*.docx` (3)
- `docs/INTEGRATION_EXTRACTION_PDF.md`

### Modifiés (étape 3)

- `backend/src/upload/upload.service.ts` : types PDF/DOCX/TXT, extraction après
  stockage, réponse détaillée, fichier conservé en cas d'échec.
- `backend/src/upload/upload.controller.ts` : routes `pdf` et `document`,
  limite Multer 50 Mo.
- `backend/src/collection-engine/collection.manager.ts` : extraction du PDF
  collecté, suppression de l'objet si la base échoue.
- `backend/src/processing/content-quality.ts` : `NO_TEXT_LAYER`, `PDF_LIMIT`,
  `EXTRACTION_MISSING` ; un fichier joint n'est plus un contenu.
- `backend/src/processing/processing.service.ts` : `cleanPlainText`,
  `truncated_in_processed`, `source_char_count`.
- `backend/src/app.module.ts` : `DocumentExtractionModule`.
- `frontend/src/pages/projects/CollectionPlanDetailPage.tsx` : import
  multi-format, message vert/orange/rouge selon l'extraction.
- `backend/package.json`, `package-lock.json`, `.env.example`.

---

## 4. Intégration de l'import manuel

`POST /uploads/pdf` (alias `POST /uploads/document`) : PDF, DOCX, TXT, MD, CSV.

1. droits → 2. type et signature → 3. taille et vacuité → 4. SHA-256 et
doublon → 5. stockage → 6. **extraction** → 7. `RawItem` → 8. réponse.

Un échec d'extraction ne supprime jamais le fichier : `content_raw = null`,
`metadata.pdf.status` explicite, fichier conservé pour un retraitement.

---

## 5. Intégration de la collecte automatique

`CollectionManager` extrait le PDF juste après le téléchargement contrôlé et
avant l'insertion. Les règles de collecte (SSRF, robots.txt, redirections,
signature) ne sont pas modifiées, et Chromium n'est pas ouvert pour un PDF.

---

## 6. Statuts et règles de qualité

| Situation | Statut qualité | Traitement |
|---|---|---|
| texte exploitable | `OK` | qualifié |
| scan sans couche texte | `NO_TEXT_LAYER` | `SKIPPED` |
| mot de passe, taille, pages | `PDF_LIMIT` | `SKIPPED` |
| corrompu, absent | `EXTRACTION_FAILED` | `SKIPPED` |
| extraction vide | `NO_TEXT_LAYER` | `SKIPPED` |
| fichier sans extraction (ancien) | `EXTRACTION_MISSING` | `SKIPPED` |

États distincts : stockage (`metadata.storage`), extraction (`metadata.pdf`),
traitement (`processing_status`), qualification (`DocumentQualification`).

---

## 7. Traçabilité des pages et offsets

`RawItem.metadata.pdf.pages[] = { n, start, end, chars, empty }`.

`content_raw.slice(start, end)` renvoie exactement la page annoncée ; un
vérificateur (`rangesMatchText`) contrôle cette propriété sur chaque corpus.
Le séparateur `\n\n` entre pages est compté dans les offsets. Limite connue :
`content_clean` est tronqué à 50 000 caractères sans table de correspondance
vers `content_raw`.

---

## 8. Tests réellement exécutés

| Commande | Résultat |
|---|---|
| `npx nest build` | succès |
| `npx tsc --noEmit` (backend) | succès |
| `npx jest --runInBand` avec MinIO + base locale | **69 suites, 561 tests, 0 échec, 0 ignoré** |
| `npx jest --runInBand` sans MinIO | 65 suites, 541 tests, 16 ignorés |
| `npx tsc --noEmit` (frontend) | succès |

Corpus : 9 PDF (simple, multipage, pages vides, long, sans texte, corrompu,
chiffré, vide, 10 pages) et 3 DOCX. Cas couverts : offsets, SHA-256, troncature,
délai, nettoyage des temporaires, limites de taille et de pages, bombe ZIP.

---

## 9. Validation de bout en bout

`pipeline-pdf.integration.spec.ts` — base locale, MinIO local, processus fils :

| Vérification | Scénario A (collecte) | Scénario B (import) |
|---|---|---|
| original dans MinIO | oui | oui |
| texte extrait | oui | oui |
| pages et offsets | 3 pages exactes | 1 page |
| erreur explicite | — | scan → `SKIPPED` |
| qualification | 2 décisions / 2 textes | incluse |
| aucune qualification sur texte vide | vérifié | vérifié |

Le téléchargement réseau du scénario A est **simulé** (fixture déposée dans
MinIO). Tout le reste est réel. Aucun document client réel n'a été testé.

---

## 10. Limites restantes

1. OCR absent : un scan reste `SKIPPED` (`ocr_required = true`).
2. Correspondance d'offsets `content_raw` → `content_clean` non fournie.
3. DOCX/TXT : une seule page logique.
4. Pas de re-extraction par API pour les documents antérieurs.
5. Formats non pris en charge : XLSX, PPTX, ODT, RTF, images.
6. Aucune mesure de performance au-delà de 10 pages.
7. Pas d'index SQL sur les statuts d'extraction.

---

## 11. État Git

Aucun commit, aucun push. Les modifications de l'étape 3 restent locales.
`backend/.env` et `backend/.env.dev` n'ont pas été modifiés ; `JWT_SECRET`
n'a pas été lu ni modifié.
