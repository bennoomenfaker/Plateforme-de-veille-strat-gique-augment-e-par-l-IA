# Intégration MinIO — stockage centralisé des documents

Date : 2026-12-13 · Branche : `main` · Node.js **v24.18.0**
Étape 2 du sprint. Environnement **local/dev uniquement**. Aucun accès VPS ni
production. Aucun commit de données, aucune migration Prisma.

---

## 1. Architecture finale

```
UploadService (upload manuel)          CollectionManager (collecte)
        │                                      │
        │                            PdfScraperService (téléchargement contrôlé)
        └──────────────┬───────────────────────┘
                       ▼
              StorageService  (contrat commun, jeton d'injection NestJS)
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
LocalStorageService            MinioStorageService
(fichiers, défaut)             (objet S3, MinIO)
        │                             │
   uploads/pdfs/…              organizations/{org}/projects/{proj}/
                               documents/{doc}/original.pdf
                       ▼
        RawItem.file_path = « minio://bucket/clé » ou chemin local
        RawItem.metadata.storage = { provider, bucket, key, sha256, size }
```

Règles tenues :

- **Aucun service métier n'importe le SDK MinIO.** Seul
  `MinioStorageService` connaît `minio`.
- **Un seul extracteur de référence** : `parseStorageReference()` décide si une
  ligne pointe vers le stockage objet ou vers un fichier local historique.
- **Le chemin objet n'est jamais une autorisation.** Chaque lecture, chaque URL
  présignée et chaque suppression vérifient les droits du projet côté NestJS.
- **Bucket privé.** Aucune politique publique n'est posée ; un accès anonyme
  est refusé par MinIO (mesuré : HTTP 403).

### Fournisseur par défaut : `local`

`STORAGE_PROVIDER=local` conserve exactement le comportement historique
(`uploads/pdfs/…`). L'application fonctionne donc sans MinIO, et les documents
déjà enregistrés restent lisibles. Le passage à MinIO est un changement de
variable d'environnement, pas une réécriture.

---

## 2. Dépendances et versions

| Paquet | Version | Licence | Rôle |
|---|---|---|---|
| `minio` | **8.0.7** (exacte) | Apache-2.0 | client S3/MinIO officiel |

Installation : `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --save-exact minio@8.0.7`

Serveur : **MinIO RELEASE.2025-09-07T16-13-09Z**, image déjà présente
localement (`minio/minio:latest`, retaguée pour figer la version).

`minio` est préféré à `@aws-sdk/client-s3` (≈ 90 Mo de dépendances) : client
unique, sans chaîne AWS complète, compatible S3. Remplacer MinIO par un autre
stockage S3 ne demande que de changer `MinioStorageService`.

---

## 3. Fichiers créés et modifiés

### Créés

| Fichier | Rôle |
|---|---|
| `backend/src/storage/storage.types.ts` | contrat, erreurs typées, clés, références, signatures |
| `backend/src/storage/storage.service.ts` | classe abstraite `StorageService` (jeton d'injection) |
| `backend/src/storage/storage.config.ts` | configuration par environnement, sans secret en dur |
| `backend/src/storage/local-storage.service.ts` | fournisseur système de fichiers |
| `backend/src/storage/minio-storage.service.ts` | fournisseur MinIO (bucket privé) |
| `backend/src/storage/storage.module.ts` | module global, sélection du fournisseur |
| `backend/src/storage/__tests__/storage-keys.spec.ts` | clés, références, traversée, signatures |
| `backend/src/storage/__tests__/local-storage.spec.ts` | upload/download/delete/exists/metadata |
| `backend/src/storage/__tests__/storage-config.spec.ts` | configuration et absence de fuite de secret |
| `backend/src/storage/__tests__/minio-storage.integration.spec.ts` | intégration MinIO réelle (9 tests) |
| `backend/src/upload/__tests__/upload-multi-tenant.spec.ts` | isolation, chemins falsifiés, compensation |
| `backend/src/upload/__tests__/upload-minio.integration.spec.ts` | parcours upload complet avec base + MinIO |
| `backend/src/collection-engine/connectors/__tests__/pdf-scraper-minio.integration.spec.ts` | parcours collecte PDF → MinIO |
| `.env.example` | modèle de configuration racine (sans secret) |
| `docs/INTEGRATION_MINIO.md` | ce document |

### Modifiés

| Fichier | Modification |
|---|---|
| `docker-compose.yml` | service `minio`, volume `veille-minio-data`, variables `api` |
| `backend/src/app.module.ts` | import de `StorageModule` |
| `backend/src/upload/upload.service.ts` | stockage via `StorageService`, signature PDF, compensation, `serveDocument`, `getDocumentUrl` |
| `backend/src/upload/upload.controller.ts` | routes `raw-item/:id/file` et `raw-item/:id/url` |
| `backend/src/collection-engine/connectors/pdf-scraper.service.ts` | stockage du PDF collecté via `StorageService` |
| `backend/src/collection-engine/collection.manager.ts` | portée organisation/projet transmise au téléchargement |
| `backend/src/collection-engine/connectors/__tests__/fixtures-server.ts` | route `/doc.pdf` |
| `backend/src/common/__tests__/http-politeness.spec.ts` | stockage factice ajouté au constructeur |
| `backend/src/collection-engine/__tests__/deduplication.integration.spec.ts` | stockage local confiné au dossier temporaire |
| `.gitignore` | `.env` locaux du stockage |
| `backend/package.json`, `backend/package-lock.json` | `minio` 8.0.7 |

---

## 4. Configuration Docker Compose

Le service est ajouté au `docker-compose.yml` **du projet** (pas de fichier
Compose séparé).

```yaml
minio:
  image: ${MINIO_IMAGE:-minio/minio:RELEASE.2025-09-07T16-13-09Z}
  container_name: veille-minio
  command: server /data --console-address ":9101"
  environment:
    MINIO_ROOT_USER: ${MINIO_ROOT_USER}
    MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
  ports:
    - "127.0.0.1:9100:9000"
    - "127.0.0.1:9101:9101"
  volumes:
    - veille_minio_data:/data
```

Points d'exploitation :

- Ports **9100/9101** : 9000/9001 sont déjà occupés par `regwatch-minio`.
- Écoute en **boucle locale** seulement.
- Volume nommé `veille-minio-data` : les objets survivent au redémarrage et à
  `docker compose down`.
- Identifiants dans le `.env` de la racine (ignoré par git). Le conteneur `api`
  reçoit `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` par correspondance depuis ces
  variables : aucun secret dans le code, aucun doublon de fichier.

Commandes :

```bash
docker compose up -d minio            # démarrer
docker compose ps minio               # état
docker compose logs -f minio          # journaux
open http://127.0.0.1:9101            # console (identifiants du .env)
```

---

## 5. Configuration de l'application

| Variable | Défaut | Rôle |
|---|---|---|
| `STORAGE_PROVIDER` | `local` | `local` ou `minio` |
| `MINIO_ENDPOINT` | `127.0.0.1` | hôte MinIO (`minio` dans le conteneur `api`) |
| `MINIO_PORT` | `9100` | port API |
| `MINIO_USE_SSL` | `false` | TLS |
| `MINIO_ACCESS_KEY` **ou** `MINIO_ROOT_USER` | — | identifiant |
| `MINIO_SECRET_KEY` **ou** `MINIO_ROOT_PASSWORD` | — | secret |
| `MINIO_BUCKET` | `veilleai-documents` | bucket privé |
| `MINIO_REGION` | `us-east-1` | région S3 |
| `STORAGE_PRESIGN_TTL_SECONDS` | `300` | durée maximale d'une URL présignée (plafond 3600) |
| `STORAGE_MAX_OBJECT_BYTES` | `52428800` (50 Mo) | taille maximale |
| `STORAGE_LOCAL_ROOT` | répertoire courant | racine du fournisseur local |

Démarrage en développement avec MinIO (sans modifier `backend/.env` ni
`backend/.env.dev`) :

```bash
cd backend
dotenv -e .env.dev -e ../.env -- \
  env STORAGE_PROVIDER=minio MINIO_BUCKET=veilleai-documents \
  npm run start:dev
```

Le conteneur `api` reçoit déjà ces valeurs par `docker-compose.yml`.

---

## 6. Parcours démontrés

### A. PDF collecté automatiquement — démontré

1. `PdfScraperService.fetchPdfLinks()` détecte le lien PDF ;
2. `assertSafeUrl` + robots.txt + `HostLimiter` s'appliquent ;
3. téléchargement borné (30 Mo), `Content-Type` vérifié, signature `%PDF-`
   vérifiée ;
4. `StorageService.upload()` écrit l'objet sous
   `organizations/{org}/projects/{projet}/documents/{document}/original.pdf` ;
5. `RawItem.file_path = minio://bucket/clé` et
   `metadata.storage = { provider, bucket, key, sha256, size }` ;
6. la référence est disponible pour l'étape 3 (extraction PDF).

Test : `pdf-scraper-minio.integration.spec.ts` — 2/2 réussis (objet présent,
signature et SHA-256 vérifiés, refus d'un contenu non-PDF sans écriture).

### B. Upload manuel — démontré

1. Multer reçoit le fichier dans un dossier temporaire (limite 50 Mo, MIME PDF) ;
2. contrôle des droits (propriétaire ou membre `ACTIF` de l'organisation) ;
3. **signature `%PDF-`** vérifiée — un `Content-Type` déclaré ne suffit pas ;
4. empreinte SHA-256, contrôle de doublon par projet ;
5. upload dans le stockage ;
6. création de la ligne `RawItem` **après** le stockage réussi ;
7. restitution : `GET /uploads/raw-item/:id/file` (flux authentifié) ou
   `GET /uploads/raw-item/:id/url` (URL présignée de 300 s).

Test : `upload-minio.integration.spec.ts` — 5/5 réussis avec PostgreSQL local
et MinIO réel : référence `minio://…` en base, restitution octet pour octet,
URL présignée utilisable, refus inter-tenant, suppression de l'objet et de la
ligne.

---

## 7. Gestion des erreurs

| Situation | Comportement |
|---|---|
| MinIO injoignable | `StorageError('UNAVAILABLE')`, aucun enregistrement en base |
| Bucket absent | créé automatiquement et laissé privé ; sinon `BUCKET_MISSING` |
| Échec d'upload | `UPLOAD_FAILED`, fichier temporaire supprimé |
| Échec de la base après upload | l'objet est **supprimé** (compensation), erreur remontée |
| Fichier inexistant | `NOT_FOUND` → HTTP 404 pour le client |
| Fichier trop volumineux | `TOO_LARGE` → HTTP 400 |
| Signature invalide | HTTP 400, rien n'est stocké |
| Permission refusée | HTTP 404 (jamais 403 : pas d'oracle d'existence) |
| URL présignée impossible | `PRESIGN_FAILED`, aucune URL renvoyée |
| Chemin falsifié (`..`, `\`, NUL) | `INVALID_INPUT` avant tout accès au stockage |

Aucune ligne n'est écrite si le stockage échoue ; aucun objet n'est laissé si
la base échoue. Les anciens fichiers locaux ne sont **jamais** supprimés par
cette étape.

---

## 8. Tests réellement exécutés

| Commande | Résultat |
|---|---|
| `npx nest build` | succès |
| `npx jest --runInBand` | **59 suites, 485 tests réussis**, 16 ignorés (intégrations sans MinIO) |
| `npx jest src/storage src/upload …` avec `MINIO_TEST_*` | **8 suites, 68 tests réussis** (MinIO réel + Playwright) |
| `minio-storage.integration.spec.ts` | 9/9 |
| `upload-minio.integration.spec.ts` | 5/5 |
| `pdf-scraper-minio.integration.spec.ts` | 2/2 |

### Sécurité mesurée

| Vérification | Résultat |
|---|---|
| Bucket privé, accès anonyme | **HTTP 403** |
| URL présignée valide | HTTP 200, contenu identique (SHA-256) |
| URL présignée expirée (1 s) | refusée après 2,5 s |
| Document d'un autre projet / tenant | **404** pour la lecture, l'URL et la suppression |
| Chemin objet falsifié | refusé avant tout accès au stockage |
| Persistance après `docker compose restart minio` | objet toujours présent (20 octets relus) |

---

## 9. Mode dev et mode prod

Vérifiés en démarrant le serveur compilé (`dist/main`) :

| Mode | Résultat |
|---|---|
| développement (`NODE_ENV` absent) | `HTTP / → 200`, `Stockage : minio (127.0.0.1:9100, bucket veilleai-documents)`, 0 erreur |
| production (`NODE_ENV=production`) | `HTTP / → 200`, même fournisseur, **0 erreur** |

Le démarrage a révélé un défaut réel : `StorageConfig` recevait son paramètre
d'environnement par injection NestJS, ce qui empêchait le démarrage
(`Nest can't resolve dependencies of the StorageConfig`). Le paramètre est
désormais `@Optional()` et réservé aux tests.

---

## 10. Limites restantes

1. **Aucune migration des fichiers existants** : les anciens `uploads/pdfs/…`
   restent sur disque et restent lisibles ; aucun déplacement automatique.
2. **Pas d'interface** : le stockage se configure par variables
   d'environnement. Aucun écran ne montre le fournisseur actif.
3. **Un seul bucket** : le bucket de test (`veilleai-tests`) est distinct de
   celui de l'application, mais il n'existe pas de bucket par organisation.
4. **Références orphelines historiques** : la compensation couvre les nouveaux
   parcours ; les lignes antérieures n'ont pas été auditées.
5. **Pas de cycle de vie** : ni versioning, ni rétention, ni sauvegarde
   automatisée du bucket. Sauvegarde à documenter avant production.
6. **DOCX/XLSX** : les signatures et types MIME sont prévus, mais l'endpoint
   d'upload reste limité au PDF (comme avant cette étape).
7. **Antivirus** : aucun contrôle de contenu au-delà de la signature.

---

## 11. État Git

Aucun commit, aucun push à la fin de cette étape (sauf instruction explicite
ultérieure). Fichiers suivis modifiés et nouveaux fichiers non suivis listés
dans le rapport de sprint.
