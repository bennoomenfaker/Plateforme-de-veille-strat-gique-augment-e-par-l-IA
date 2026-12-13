# Rapport de sprint — Playwright, MinIO, upload et extraction PDF

Date : 2026-12-13 · Branche : `main` · Dernier commit : `3b46866`

| Étape | État |
|---|---|
| 1. Playwright (sites SPA) | **livrée et validée par l'utilisateur** |
| 2. MinIO et stockage centralisé | **livrée** (ce rapport) |
| 3. Upload et extraction PDF | **non commencée** — `pdf-parse` non installé, `content-quality.ts` non modifié |
| 4. Validation globale | partielle (voir §5) |

---

## 1. Architecture finale

```
UploadService ─┐
PdfScraperService ─┴─→ StorageService (contrat) ─→ LocalStorageService (défaut)
                                                 └→ MinioStorageService (S3/MinIO)
                                        ↓
                       RawItem.file_path = minio://bucket/clé | chemin local
                       RawItem.metadata.storage = { provider, bucket, key, sha256, size }
```

- Le fournisseur par défaut reste **local** : aucune rupture pour les
  installations existantes.
- Les deux parcours (upload manuel, PDF collecté) utilisent le même service.
- Détail complet : `docs/INTEGRATION_MINIO.md`.

---

## 2. Dépendances et versions installées

| Paquet | Version | Licence |
|---|---|---|
| `playwright` | 1.61.0 (exacte) | Apache-2.0 |
| `minio` | **8.0.7** (exacte) | Apache-2.0 |
| Serveur MinIO | RELEASE.2025-09-07T16-13-09Z | AGPL-3.0 (service, non lié au code) |

Aucune autre dépendance ajoutée.

---

## 3. Services et fichiers

### Créés (étape 2)

- `backend/src/storage/` : `storage.types.ts`, `storage.service.ts`,
  `storage.config.ts`, `local-storage.service.ts`,
  `minio-storage.service.ts`, `storage.module.ts`
- Tests : `storage-keys.spec.ts`, `local-storage.spec.ts`,
  `storage-config.spec.ts`, `minio-storage.integration.spec.ts`,
  `upload-multi-tenant.spec.ts`, `upload-minio.integration.spec.ts`,
  `pdf-scraper-minio.integration.spec.ts`
- `.env.example` (racine), `docs/INTEGRATION_MINIO.md`

### Modifiés

- `docker-compose.yml` (service `minio`, volume, variables `api`)
- `backend/src/app.module.ts`, `upload/upload.service.ts`,
  `upload/upload.controller.ts`, `pdf-scraper.service.ts`,
  `collection.manager.ts`, `fixtures-server.ts`,
  `http-politeness.spec.ts`, `deduplication.integration.spec.ts`,
  `.gitignore`, `package.json`, `package-lock.json`

### Supprimé

- `docker/minio/docker-compose.yml` : un fichier Compose séparé avait été créé
  avant de constater que le projet possède déjà `docker-compose.yml`. Le
  service a été fusionné dans ce dernier. `docker/minio/.env` a été déplacé vers
  le `.env` de la racine ; `.env.example` a été créé à la racine.

---

## 4. Configuration Docker Compose

Service `minio` ajouté au Compose du projet :

- ports `127.0.0.1:9100` (API) et `127.0.0.1:9101` (console) — 9000/9001 sont
  occupés par un autre projet ;
- volume nommé `veille-minio-data`, conservé après `down` ;
- identifiants lus dans le `.env` de la racine, exclusivement locaux ;
- bucket `veilleai-documents`, **privé**.

---

## 5. Tests réellement exécutés

| Commande | Résultat |
|---|---|
| `npx nest build` | succès |
| `npx jest --runInBand` (sans MinIO) | **59 suites, 485 tests réussis**, 16 ignorés |
| `npx jest src/storage src/upload …` avec MinIO | **8 suites, 68 tests réussis** |
| `browser-connector.spec.ts` (Playwright) | **16/16 réussis** |
| `minio-storage.integration.spec.ts` | 9/9 |
| `upload-minio.integration.spec.ts` | 5/5 |
| `pdf-scraper-minio.integration.spec.ts` | 2/2 |
| Démarrage réel `dist/main` | dev : HTTP 200, 0 erreur · prod : HTTP 200, 0 erreur |

Persistance vérifiée : objet écrit, `docker compose restart minio`, objet relu
(20 octets) après redémarrage.

---

## 6. Résultats des tests multi-tenant

| Cas | Résultat |
|---|---|
| Projet A lit le document du projet B | **404** (pas 403) |
| Utilisateur B demande une URL présignée du document de A | **404**, aucune URL générée |
| Utilisateur B supprime le document de A | **404**, ligne et objet conservés |
| Chemin objet falsifié (`..`, `\`, NUL) | refusé avant tout accès au stockage |
| Bucket privé, GET anonyme | **403** |
| URL présignée expirée | refusée |

---

## 7. Parcours démontrés

- **Upload manuel** : PDF stocké dans MinIO, référence en base, restitution
  octet pour octet, URL présignée, suppression de l'objet et de la ligne.
- **Collecte automatique** : PDF téléchargé et contrôlé, stocké dans MinIO sous
  l'arborescence organisation/projet/document, empreinte SHA-256 vérifiée.
- **Collection Playwright** : toujours fonctionnelle (16/16).

---

## 8. Limites restantes

1. Aucune migration des fichiers locaux existants ; ils restent lisibles.
2. Pas d'interface de configuration du stockage.
3. Pas de versioning, de rétention ni de sauvegarde automatisée du bucket.
4. Endpoint d'upload limité au PDF (les signatures DOCX/XLSX sont prêtes).
5. Pas de contrôle antivirus au-delà de la vérification de signature.
6. L'extraction du texte PDF reste absente (étape 3).

---

## 9. État Git

Modifications locales conservées ; aucun commit ni push pendant l'étape 2 avant
l'autorisation explicite de l'utilisateur. Fichiers concernés :

```
 M .gitignore
 M docker-compose.yml
 M backend/package.json
 M backend/package-lock.json
 M backend/src/app.module.ts
 M backend/src/upload/upload.service.ts
 M backend/src/upload/upload.controller.ts
 M backend/src/collection-engine/collection.manager.ts
 M backend/src/collection-engine/connectors/pdf-scraper.service.ts
 M backend/src/collection-engine/connectors/__tests__/fixtures-server.ts
 M backend/src/common/__tests__/http-politeness.spec.ts
 M backend/src/collection-engine/__tests__/deduplication.integration.spec.ts
?? backend/src/storage/
?? backend/src/upload/__tests__/
?? backend/src/collection-engine/connectors/__tests__/pdf-scraper-minio.integration.spec.ts
?? .env.example
?? docs/INTEGRATION_MINIO.md
?? docs/INTEGRATION_PLAYWRIGHT.md   (étape 1)
?? docs/RAPPORT_SPRINT_PLAYWRIGHT_MINIO_PDF.md
```

Le `.env` de la racine contient maintenant les variables MinIO ; il est ignoré
par git et n'est jamais versionné. `backend/.env` et `backend/.env.dev` n'ont
pas été modifiés.

---

## 10. Confirmation Playwright

`browser-connector.spec.ts` : **16/16 réussis** après l'étape 2. Le connecteur
navigateur, le routeur de sources, la provenance `HTTP`/`BROWSER` et les
garde-fous SSRF sont inchangés.

---

## 11. Étape suivante

L'étape 3 (extraction PDF) attend une validation explicite. Aucun paquet
`pdf-parse` n'est installé, `content-quality.ts` n'est pas modifié.
