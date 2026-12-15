# Validation Lot 2 — Stockage et extraction documentaire

> **Date** : 2026-12-15
> **Verdict** : **validé en local et avec MinIO réel local** (réseau de collecte
> simulé pour le scénario PDF collecté, comme indiqué dans le test existant).
> **Production : non testée.** Aucun commit, push, déploiement, migration ou
> nouvelle dépendance.

## 1. Fichiers modifiés / créés

### Backend

- `backend/src/upload/upload.service.ts`
  - refus contrôlé de suppression d'un upload qualifié (`409`, avant toute écriture) ;
  - réponses API sans `file_path`, clé/bucket ni `metadata.pdf.filePath` ; `file_name` ;
  - route locale d'URL sans chemin interne ;
  - `serveFile` : correspondance exacte de la référence locale.
- `backend/src/upload/upload.controller.ts`
  - route `GET /uploads/projects/:projectId/storage-audit`.
- `backend/src/upload/upload.module.ts`
  - filtre MIME PDF-only retiré (contrôle dans le service) ; création du dossier
    destination Multer ; providers audit.
- `backend/src/storage/storage-reference-audit.service.ts` **nouveau**
  - audit lecture seule des références `minio://` et locales, rapport sans chemins.
- `backend/src/pdf-extraction/pdf-extraction.types.ts`
  - raison `storage_unavailable` + message utilisateur.
- `backend/src/pdf-extraction/pdf-extractor.service.ts`
  - distingue `UNAVAILABLE`/`BUCKET_MISSING` de `file_missing`.
- `backend/scripts/audit-storage-references.ts` **nouveau**
  - script de rapport JSON en lecture seule.
- Tests :
  - `backend/src/upload/__tests__/upload-multi-tenant.spec.ts`
  - `backend/src/upload/__tests__/upload-minio.integration.spec.ts`
  - `backend/src/pdf-extraction/__tests__/pdf-extractor.integration.spec.ts`
  - `backend/src/storage/__tests__/storage-reference-audit.service.spec.ts` **nouveau**
  - `backend/src/storage/__tests__/local-storage.spec.ts`
  - `backend/src/storage/__tests__/minio-storage.integration.spec.ts`

### Frontend

- `frontend/src/types/index.ts` : `file_name?`.
- `frontend/src/pages/projects/CollectionPlanDetailPage.tsx` :
  affichage `file_name` avec repli.
- `frontend/src/pages/projects/ProjectRawItemsPage.tsx` : idem.

### Documentation

- `docs/AUDIT_STOCKAGE_EXTRACTION_LOT2.md` **nouveau**
- `docs/VALIDATION_LOT2_STOCKAGE_EXTRACTION.md` **nouveau**
- `docs/ETAT_AVANCEMENT_VEILLEAI.md` mis à jour
- `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` mis à jour
- `docs/FONCTIONNEL_VEILLEAI.md` mis à jour

## 2. Preuves par nature

### 2.1 Unitaires / intégration locale (sans réseau MinIO)

Commande :

```bash
cd backend
npx jest --runInBand \
  src/upload/__tests__/upload-multi-tenant.spec.ts \
  src/upload/__tests__/upload-extraction.spec.ts \
  src/pdf-extraction/__tests__/pdf-extractor.integration.spec.ts \
  src/storage/__tests__/storage-reference-audit.service.spec.ts \
  src/storage/__tests__/local-storage.spec.ts \
  src/storage/__tests__/storage-keys.spec.ts \
  src/storage/__tests__/storage-config.spec.ts
```

Résultat réel : **7 suites, 77 tests, 77 PASS, 0 échec**.

Couvre notamment :
- suppression refusée d'un upload qualifié sans suppression partielle ;
- assainissement des réponses API et liste des uploads ;
- accès local par nom de fichier identique refusé ;
- audit : référence valide, fichier absent, stockage indisponible, référence
  invalide, incohérences taille/SHA-256/métadonnées, mauvais fournisseur/bucket,
  absence de chemins internes, read-only, 404 inter-tenant ;
- extraction PDF : texte, multipage/offsets, pages vides, scanné (`ocrRequired`),
  corrompu, mot de passe, vide, absent, limite pages/taille/caractères, timeout,
  fichier temporaire supprimé ;
- DOCX valide, vide, corrompu ; TXT FR/EN/AR ; type non pris en charge ; stockage
  indisponible distinct de fichier absent ;
- stockage local : écriture atomique, lecture, suppression, trop volumineux,
  traversée refusée, aucune URL présignée, persistance après recréation du service.

### 2.2 MinIO réel local + PostgreSQL local

Prérequis : conteneurs locaux `veille-minio` (ports 9100/9101) et `veille-db-1`
(port 5434). Tests isolés par identifiants uniques, nettoyage en fin de suite.

Commande :

```bash
cd backend
set -a; . ../.env; set +a
MINIO_TEST_ENDPOINT=127.0.0.1 MINIO_TEST_PORT=9100 \
MINIO_TEST_ACCESS_KEY="$MINIO_ROOT_USER" \
MINIO_TEST_SECRET_KEY="$MINIO_ROOT_PASSWORD" \
MINIO_TEST_BUCKET=veilleai-tests \
npx jest --runInBand \
  src/storage/__tests__/minio-storage.integration.spec.ts \
  src/upload/__tests__/upload-minio.integration.spec.ts
```

Résultat réel : **2 suites, 18 tests, 18 PASS, 0 échec**.

Couvre notamment :
- bucket créé privé, accès anonyme refusé (`401/403`) ;
- upload/lecture SHA-256/métadonnées/URL présignée valide puis expirée ;
- persistance après recréation du service MinIO et URL présignée après recréation ;
- suppression autorisée et absence ensuite ;
- MinIO indisponible (port fermé, connexion refusée) : health `false`, upload en
  `StorageError('UNAVAILABLE')`, download en erreur ;
- upload manuel → MinIO → `RawItem` → extraction factice ;
- restitution octet pour octet, URL présignée utilisable ;
- isolation autre organisation : lecture, téléchargement, URL et suppression en `404` ;
  objet conservé ;
- upload qualifié (`ProcessedItem` + `DocumentQualification` en base réelle) :
  suppression refusée `409`, fichier, `RawItem`, `ProcessedItem` et qualification
  conservés ;
- audit réel du projet : rapport `read_only`, référence valide `ok`, aucune fuite
  `minio://`/`organizations/`.

### 2.3 Parcours complet collecte + upload (MinIO réel, DB réelle, réseau de collecte simulé)

Commande :

```bash
cd backend
set -a; . ../.env; set +a
MINIO_TEST_ENDPOINT=127.0.0.1 MINIO_TEST_PORT=9100 \
MINIO_TEST_ACCESS_KEY="$MINIO_ROOT_USER" \
MINIO_TEST_SECRET_KEY="$MINIO_ROOT_PASSWORD" \
MINIO_TEST_BUCKET=veilleai-tests \
npx jest --runInBand src/pdf-extraction/__tests__/pipeline-pdf.integration.spec.ts
```

Résultat réel : **1 suite, 4 tests, 4 PASS, 0 échec**.

- Scénario A : PDF collecté (dépôt de la fixture dans MinIO, téléchargement réseau
  simulé) → `DocumentExtractorService` → texte → `RawItem` → traitement → qualification.
- Scénario B : upload manuel → MinIO → texte → `RawItem`.
- PDF scanné : importé sans texte, `ocrRequired`, aucun texte inventé.
- Traitement/qualification : seuls les textes exploitables passent.

### 2.4 Rapport d'audit B2 (lecture seule, base locale)

```bash
cd backend
npx dotenv -e .env.dev -- bash -c \
  'DATABASE_URL=${DATABASE_URL//@db:5432/@127.0.0.1:5434} \
   npx ts-node --transpile-only scripts/audit-storage-references.ts'
```

Résultat : exit 0, `read_only=true`, 25 `RawItem` scannés, 0 référence de stockage,
0 anomalie. Aucun fichier modifié ni supprimé.

### 2.5 Compilation

- `npx tsc --noEmit -p tsconfig.json` : **0 erreur**.
- `npm run build` (`nest build`) : **OK**, nécessaire au processus fils d'extraction PDF.
- `frontend` : `npx tsc -b --noEmit` : **0 erreur** (après correction des accès optionnels).

### 2.6 Production

**Non testée** (interdiction d'accès production). Aucun déploiement, aucun push.

## 3. Matrice B1–B6

| Exigence | Statut | Preuve principale |
|---|---|---|
| B1 refus suppression qualifiée, conservation historique | ✅ local + DB/MinIO réels | Unit `upload-multi-tenant`, intégration `upload-minio` |
| B2 audit références, rapport, aucune suppression, pas de chemins API | ✅ | Service + script + tests unitaires/intégration ; rapport local |
| B3 StorageService local/MinIO, URL, persistance, isolation, panne | ✅ local + MinIO réel | Suites storage/upload ; panne réseau simulée par port fermé |
| B4 deux parcours, même extracteur, conservation original/hash/texte/pages/offsets/source | ✅ MinIO réel + DB (réseau collecte simulé) | `pipeline-pdf.integration`, `upload-extraction` |
| B5 cas limites PDF/DOCX/TXT, taille, timeout, absent, MinIO KO | ✅ | Extraction + storage tests |
| B6 isolation, accès croisés, clés/références invalides, bucket privé | ✅ | Unit + intégration MinIO/DB |
| Migrations Prisma | aucune nécessaire | Schéma inchangé |

## 4. Limites et réserves

1. **Production non testée** ; le volume persistant des uploads en production
   (`T-0.9`) reste hors périmètre.
2. **OCR absent** : PDF scanné signalé, pas de texte extrait.
3. **PDF chiffré** : signalé `password_protected`, pas de déchiffrement.
4. **Références locales sous MinIO** : signalées `provider_mismatch` par l'audit ;
   aucune migration automatique.
5. **Endpoint d'audit** : service et contrôle d'accès testés ; la route HTTP complète
   avec JWT réel n'a pas été rejouée en navigateur/HTTP dans ce lot.
6. **Collecte PDF** : téléchargement réseau simulé dans le test de pipeline (déjà
   documenté) ; les règles réseau/SSRF sont testées séparément.
7. **Rapport local** : 0 référence dans la base de développement ; la détection de
   références réelles est prouvée par les tests unitaires et MinIO.

Arrêt après le Lot 2, en attente de validation avant le Lot 3.
