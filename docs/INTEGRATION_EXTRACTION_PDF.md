# Étape 3 — Extraction du texte (PDF, DOCX, TXT)

Date : 2026-12-13 · Branche : `main` · Node.js **v24.18.0**
Environnement **local/dev uniquement**. Aucun accès VPS ni production.
Aucune migration Prisma. Aucun commit.

---

## 1. Dépendance et versions

| Paquet | Version | Licence | Rôle |
|---|---|---|---|
| `pdf-parse` | **2.4.5** (exacte) | Apache-2.0 | extraction du texte PDF |
| `pdfjs-dist` | 5.4.296 | Apache-2.0 | dépendance transitive de `pdf-parse` |
| `@napi-rs/canvas` | 0.1.80 | MIT | dépendance transitive (rendu, non utilisé ici) |

Vérifications faites avant installation :

- `pdf-parse@2.4.5` toujours publiée ; `engines` : `>=20.16.0 <21 || >=22.3.0`,
  donc compatible avec Node 24.18.
- Point d'entrée CommonJS fourni (`dist/pdf-parse/cjs/index.cjs`) : compatible
  avec le backend compilé en CommonJS, sans `require` ESM dynamique.
- Installation en version exacte : `npm install --save-exact pdf-parse@2.4.5`
  (127 paquets ajoutés au `package-lock.json`).
- `unpdf` n'a pas été utilisé (ESM pur, incompatible sans réécriture).

**Aucune dépendance ajoutée pour Word.** Un DOCX est une archive ZIP contenant
`word/document.xml` : la lecture est faite par `ooxml-text.ts` (ZIP + XML, sans
librairie), avec un plafond de taille décompressée pour éviter une bombe ZIP.

---

## 2. Architecture d'extraction

```
UploadService (import manuel)          CollectionManager (collecte)
        │                                      │
        └──────────► DocumentExtractorService ◄┘
                             │  (choix selon l'extension)
             ┌───────────────┼────────────────┐
             ▼               ▼                ▼
        PdfExtractorService  DOCX            TXT
        (processus fils)     (ZIP + XML)     (UTF-8/UTF-16)
             │
             ▼
        StorageService.download()  →  fichier temporaire contrôlé
             │
             ▼
        pdf-extract.child.js  (pdf-parse 2.4.5, mémoire bornée)
             │
             ▼
        pdf-text.ts : normalisation, pages, offsets, troncature
```

Fichiers créés :

| Fichier | Rôle |
|---|---|
| `backend/src/pdf-extraction/pdf-extraction.types.ts` | contrat, statuts, limites, résumé `metadata.pdf` |
| `backend/src/pdf-extraction/pdf-text.ts` | normalisation, assemblage, offsets, troncature (pur) |
| `backend/src/pdf-extraction/pdf-extract.child.ts` | processus fils, classement des erreurs pdf.js |
| `backend/src/pdf-extraction/pdf-extractor.service.ts` | lecture du stockage, borne mémoire, délai, parallélisme |
| `backend/src/pdf-extraction/ooxml-text.ts` | DOCX (ZIP + XML), fichiers texte (BOM) |
| `backend/src/pdf-extraction/document-extractor.service.ts` | point d'entrée unique par type |
| `backend/src/pdf-extraction/document-extraction.module.ts` | module global |
| `backend/scripts/generate-pdf-fixtures.js` | corpus PDF (pdfkit + Ghostscript) |
| `backend/scripts/generate-docx-fixtures.py` | corpus DOCX (ZIP minimal) |
| `backend/test/fixtures/pdf/*.pdf` | 9 fichiers de test |
| `backend/test/fixtures/docx/*.docx` | 3 fichiers de test |

Aucun service métier n'importe `pdf-parse` ni le SDK MinIO : le PDF est lu via
`StorageService`, jamais par un chemin MinIO interprété comme un fichier local.

---

## 3. Limites et isolation

| Paramètre | Variable | Défaut |
|---|---|---|
| Taille maximale lue | `PDF_EXTRACT_MAX_BYTES` | 30 Mo |
| Pages analysées | `PDF_EXTRACT_MAX_PAGES` | 500 |
| Caractères par page | `PDF_EXTRACT_MAX_CHARS_PER_PAGE` | 20 000 |
| Caractères au total | `PDF_EXTRACT_MAX_CHARS` | 2 000 000 |
| Délai maximal | `PDF_EXTRACT_TIMEOUT_MS` | 60 000 ms |
| Mémoire du fils | `PDF_EXTRACT_MEMORY_MB` | 512 Mo |
| Extractions simultanées | `PDF_EXTRACT_CONCURRENCY` | 2 |

Garde-fous effectifs :

- l'analyse PDF tourne dans un **processus fils** (`fork`, `silent`) ;
- au-delà du délai, le fils est **tué** (`SIGKILL`) et le résultat est `timeout` ;
- la mémoire du fils est plafonnée (`--max-old-space-size`) ;
- le fichier temporaire est écrit en `0600` et **toujours** supprimé ;
- la signature `%PDF-` est vérifiée avant l'analyse, le `Content-Type` déclaré
  n'est jamais cru ;
- les fichiers vides, corrompus, protégés ou trop gros produisent un statut
  explicite, jamais une exception non maîtrisée.

---

## 4. Résultat structuré

`PdfExtractionResult` contient : statut, motif, texte, nombre de pages,
pages extraites, pages vides, caractères, troncature, `ocrRequired`, offsets,
SHA-256, durée, version de l'extracteur, limites appliquées.

Statuts :

| Statut | Motif | Sens |
|---|---|---|
| `DONE` | — | texte exploitable (`truncated` possible) |
| `SKIPPED` | `no_text_layer` | scan sans couche texte → OCR requis |
| `SKIPPED` | `password_protected` | PDF chiffré |
| `SKIPPED` | `too_large`, `too_many_pages` | limites dépassées |
| `FAILED` | `corrupt`, `empty_file`, `not_a_pdf` | fichier inutilisable |
| `FAILED` | `file_missing`, `timeout`, `extraction_failed` | échec technique |

---

## 5. Traçabilité des pages et des offsets

Le texte de référence est stocké **tel quel** dans `RawItem.content_raw`.
Chaque page est enregistrée dans `RawItem.metadata.pdf.pages[]` :

```json
{ "n": 2, "start": 262, "end": 524, "chars": 262, "empty": false }
```

- `start`/`end` sont des index absolus dans `content_raw`, fin **exclusive** ;
- `content_raw.slice(start, end)` renvoie exactement le texte de la page ;
- un test dédié (`rangesMatchText`) vérifie cette propriété sur chaque corpus ;
- le séparateur entre pages (`\n\n`) est inclus dans le calcul ;
- une page vide a `start === end` et `chars: 0` ; son numéro réel est conservé.

La normalisation d'extraction est **idempotente** : le nettoyage du pipeline
(`ProcessingService.cleanPlainText`) ne déplace pas ces offsets.

**Limite assumée** : au-delà de 50 000 caractères, `ProcessedItem.content_clean`
est tronqué. Les offsets de pages restent valables sur `content_raw` (complet),
mais aucun index ne reporte encore ces offsets sur `content_clean`. C'est le
chantier suivant pour une preuve « citation → page » sur le document traité.

---

## 6. Intégration — import manuel

`POST /uploads/pdf` (alias `POST /uploads/document`) accepte **PDF, DOCX, TXT,
MD, CSV**. Le nom de route `pdf` est conservé pour ne pas casser le frontend.

Parcours réel :

1. droits vérifiés (propriétaire ou membre `ACTIF`) ;
2. type déduit de l'extension, signature vérifiée (PDF `%PDF-`, DOCX `PK`) ;
3. refus d'un fichier vide ou trop gros (limite Multer 50 Mo + stockage) ;
4. SHA-256, contrôle de doublon par projet ;
5. stockage via `StorageService` (MinIO ou local) ;
6. **extraction** via `DocumentExtractorService` ;
7. création de `RawItem` avec `content_raw` et `metadata.pdf` ;
8. en cas d'échec d'extraction : la ligne est créée, le fichier **conservé**,
   `content_raw = null`, statut enregistré.

Réponse :

```json
{
  "raw_item_id": "…",
  "file_type": "pdf",
  "has_text": true,
  "extraction": {
    "status": "DONE", "reason": null, "pages": 3, "characters": 786,
    "truncated": false, "ocr_required": false,
    "message": "Texte extrait."
  }
}
```

Le fichier temporaire de Multer est supprimé dans tous les cas.

---

## 7. Intégration — collecte automatique

`CollectionManager` : après `PdfScraperService.downloadPdf()`, le PDF stocké
est extrait **avant** la création de `RawItem`.

- les contrôles existants (SSRF, robots.txt, limite par hôte, signature) sont
  inchangés ;
- aucune ouverture de Chromium n'est ajoutée pour un PDF ;
- en cas de doublon en base, l'objet stocké est maintenant supprimé
  (`removeStoredQuietly`), y compris pour MinIO ;
- un PDF illisible reste enregistré, avec `metadata.pdf.status = FAILED`.

---

## 8. Statuts et règles de qualité

`content-quality.ts` ne considère plus un fichier joint comme un contenu.
Nouveaux statuts : `NO_TEXT_LAYER`, `PDF_LIMIT`, `EXTRACTION_MISSING`.

| Situation | Statut qualité | Traitement |
|---|---|---|
| PDF extrait avec texte | `OK` | qualifié |
| Scan sans couche texte | `NO_TEXT_LAYER` | `SKIPPED`, aucune qualification |
| Protégé par mot de passe | `PDF_LIMIT` | `SKIPPED` |
| Corrompu | `EXTRACTION_FAILED` | `SKIPPED` |
| Fichier absent | `EXTRACTION_FAILED` (`file_missing`) | `SKIPPED` |
| Trop volumineux / trop de pages | `PDF_LIMIT` | `SKIPPED` |
| Extraction partielle | `OK` (`truncated: true`) | qualifié |
| Extraction vide malgré `DONE` | `NO_TEXT_LAYER` | `SKIPPED` |
| Fichier sans extraction (ancien) | `EXTRACTION_MISSING` | `SKIPPED` |

Les trois états restent distincts :

- **stockage** : `RawItem.metadata.storage` (`provider`, `key`, `sha256`) ;
- **extraction** : `RawItem.metadata.pdf` (`status`, `reason`, `pages`) ;
- **traitement** : `ProcessedItem.processing_status` (`DONE`/`SKIPPED`/`FAILED`)
  et `error_message = content_quality:<statut>` ;
- **qualification** : `DocumentQualification` (`trigger: COLLECTION`).

`metadata.truncated_in_processed` et `metadata.source_char_count` sont écrits
lorsque le texte dépasse 50 000 caractères. Aucune qualification ne démarre sur
un contenu vide : c'est vérifié par test unitaire et par test d'intégration.

---

## 9. Tests réellement exécutés

Corpus : 9 PDF (simple, multipage, pages vides, texte long, sans texte,
corrompu, chiffré, vide, 10 pages) et 3 DOCX (simple, vide, sans
`document.xml`), tous régénérables par script.

| Commande | Résultat |
|---|---|
| `npx nest build` | succès |
| `npx tsc --noEmit` (backend) | succès |
| `npx jest --runInBand` avec MinIO + base locale | **69 suites, 561 tests, 0 échec, 0 ignoré** |
| `npx jest src/pdf-extraction` | 4 suites, 38 tests |
| `npx tsc --noEmit` (frontend) | succès |

Couverture des cas exigés :

| Cas | Test |
|---|---|
| texte, pages, offsets, SHA-256 | `pdf-text.spec.ts`, `pdf-extractor.integration.spec.ts` |
| pages vides | `empty-pages.pdf` → `emptyPages: [2, 3]` |
| scan sans texte | `no-text.pdf` → `SKIPPED` + `ocrRequired` |
| corrompu | `corrupt.pdf` → `FAILED corrupt` |
| mot de passe | `encrypted.pdf` → `SKIPPED password_protected` |
| fichier vide | `empty.pdf` → `FAILED empty_file` |
| taille | `PDF_EXTRACT_MAX_BYTES=100` → `SKIPPED too_large` |
| pages | `PDF_EXTRACT_MAX_PAGES=3` → `SKIPPED too_many_pages` |
| troncature | `PDF_EXTRACT_MAX_CHARS=200` → `DONE truncated` |
| délai | `PDF_EXTRACT_TIMEOUT_MS=1` → `FAILED timeout` |
| nettoyage temporaires | aucun `veille-pdf-*` résiduel |
| DOCX / TXT | `simple.docx`, `note.txt` → `DONE` |
| bombe ZIP | `maxInflatedBytes: 10` → `OoxmlError` |

---

## 10. Validation de bout en bout

`pipeline-pdf.integration.spec.ts` (base locale + MinIO local + processus fils) :

| Étape | Scénario A (collecte) | Scénario B (import) |
|---|---|---|
| Fichier original dans MinIO | oui (`minio://…`) | oui |
| Texte extrait | `content_raw` présent | `content_raw` présent |
| Pages numérotées | 3 pages, offsets exacts | 1 page |
| Erreur explicite | — | scan → `SKIPPED` + OCR |
| Qualification | 2 décisions pour 2 textes | incluse |
| Aucune qualification sur texte vide | vérifié | vérifié |

**Ce qui est simulé** : le téléchargement réseau du scénario A. Le fichier de
fixture est déposé dans MinIO, puis la chaîne réelle reprend. Les règles réseau
(SSRF, robots.txt, redirections) sont couvertes par les specs de l'étape 1 et
n'ont pas été modifiées.

Ce qui est **réellement observé** : MinIO, PostgreSQL, le processus fils,
l'extraction, les lignes `RawItem`/`ProcessedItem`/`DocumentQualification`.

---

## 11. Interface utilisateur

Onglet « Importer un document » du détail de plan de collecte :

- accepte PDF, DOCX, TXT, MD, CSV (glisser-déposer et sélecteur) ;
- message **vert** : « Document importe, texte extrait (N page(s), N caracteres) » ;
- message **orange** : aucune couche texte (OCR nécessaire) ou extraction non
  exploitable, avec le motif renvoyé par l'API ;
- message **rouge** : erreur d'import (droits, type, taille, doublon de nom).

Il n'existe pas encore d'écran dédié à l'extraction : la page de détail d'un
document n'affiche ni la liste des pages ni le statut OCR sous forme de bloc.

---

## 12. Ce qui est implémenté, intégré, testé

| Élément | Implémenté | Intégré | Testé | Visible UI | Utilisé dans le pipeline |
|---|---|---|---|---|---|
| Extraction PDF | oui | oui | oui | oui (statut) | oui |
| Extraction DOCX | oui | oui | oui | oui (statut) | oui |
| Extraction TXT | oui | oui | oui | oui (statut) | oui |
| Pages et offsets | oui | oui | oui | non | stocké |
| Statuts de qualité | oui | oui | oui | non | oui |
| OCR | non (détection seule) | oui | oui | non | non |

Aucun test n'a été exécuté sur un document client réel : le corpus est fabriqué.

---

## 13. Limites restantes

1. **DOCX et TXT n'ont pas de pages** : une seule page logique (`n: 1`).
2. **Mapping offsets `content_raw` → `content_clean` absent** au-delà de
   50 000 caractères (voir §5).
3. **Aucun OCR** : un scan reste `SKIPPED` jusqu'au chantier OCR.
4. **Pas de re-extraction par API** : les documents antérieurs sans
   `metadata.pdf` restent `SKIPPED` (`EXTRACTION_MISSING`).
5. **Formats non pris en charge** : XLSX, PPTX, ODT, RTF, images.
6. **PDF chiffré** : aucun mot de passe n'est demandé à l'utilisateur.
7. **Pas de mesure de temps sur de gros volumes** : 500 pages n'ont pas été
   mesurées en conditions réelles.
8. **Pas de table dédiée** : tout est dans `metadata` JSON, sans index SQL sur
   les statuts d'extraction.

---

## 14. État Git

Aucun commit, aucun push. Fichiers touchés : voir §2 pour les créations, plus
`upload.service.ts`, `upload.controller.ts`, `collection.manager.ts`,
`content-quality.ts`, `processing.service.ts`, `app.module.ts`,
`package.json`, `package-lock.json`, `.env.example`, tests, et
`frontend/src/pages/projects/CollectionPlanDetailPage.tsx`.
