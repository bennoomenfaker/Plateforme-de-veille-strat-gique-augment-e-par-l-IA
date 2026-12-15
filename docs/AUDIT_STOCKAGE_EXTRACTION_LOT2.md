# Audit stockage et extraction documentaire — Lot 2

> **Date** : 2026-12-15
> **Périmètre** : upload manuel, collecte automatique, `StorageService` local/MinIO,
> extraction PDF/DOCX/TXT, suppression des uploads, sécurité multi-tenant.
> **Contraintes respectées** : aucune migration Prisma, aucune dépendance nouvelle,
> `JWT_SECRET` et `.env*` inchangés, aucun commit/push/déploiement, aucune donnée
> ou aucun fichier existant supprimé. Tests destructifs uniquement sur données et
> objets isolés créés par les tests.

## 1. Constat initial (avant corrections)

| Point | Constat | Risque |
|---|---|---|
| B1 — suppression d'un upload qualifié | `deleteUpload` supprimait `EnrichedItem` puis `ProcessedItem` avant de supprimer le fichier et le `RawItem`. Une `DocumentQualification` existante bloquait la suppression par la FK `onDelete: Restrict` (`P2003`), mais **après** des suppressions partielles et avec une erreur technique peu claire. | Perte partielle, erreur non métier, risque de contournement de la FK. |
| B2 — références de stockage | Aucun audit en lecture seule des références `minio://` et locales. Les réponses `uploadPdf` et `getUploadsByPlan` exposaient `file_path`, la clé/bucket `metadata.storage` et `metadata.pdf.filePath`. L'URL locale exposait `uploads/pdfs/...`. | Fuite de chemins internes et d'identifiants de stockage. |
| B2 — accès local | `serveFile` retrouvait un `RawItem` par `file_path endsWith <nom>` : collision possible entre deux projets ayant le même nom de fichier. | Contrôle d'accès ambigu. |
| B3 — MinIO indisponible | `PdfExtractorService.readBuffer` transformait toute erreur de lecture en `file_missing`, y compris `UNAVAILABLE`. | Diagnostic confondait panne de stockage et fichier absent. |
| B4 — upload DOCX/TXT | Le filtre Multer du module n'acceptait que `application/pdf` ; le service acceptait déjà PDF/DOCX/TXT/MD/CSV avec contrôle d'extension et de signature. | Rejet HTTP possible de DOCX/TXT selon le `Content-Type` client. |
| B5/B6 | Corpus existant déjà riche (PDF texte/corrompu/vide/chiffré/scanné, DOCX, TXT, timeout, taille, isolation), mais manquaient : TXT FR/EN/AR, DOCX corrompu, MinIO indisponible réel, persistance après recréation du service, suppression qualifiée en base réelle, accès croisé en suppression. | Couverture incomplète des exigences Lot 2. |

## 2. Corrections appliquées

### B1 — Suppression des uploads qualifiés

- Dans `backend/src/upload/upload.service.ts`, `deleteUpload` compte les
  `DocumentQualification` liées au `ProcessedItem` **avant toute écriture**.
- Si un historique de qualification existe : réponse métier `409 ConflictException`
  (`Suppression impossible : ce document possède un historique de qualification à conserver.`).
- Aucune suppression de `EnrichedItem`, `ProcessedItem`, `RawItem`, fichier ou
  qualification n'est effectuée dans ce cas. La FK `onDelete: Restrict` reste intacte.
- Un document non qualifié conserve le parcours de suppression autorisée (fichier
  local/minio + ligne).

### B2 — Références de stockage et rapport de contrôle

- Nouveau service `backend/src/storage/storage-reference-audit.service.ts` :
  audit **strictement en lecture seule** des `RawItem.file_path` :
  - références `minio://` et chemins locaux historiques ;
  - références invalides (`..`, caractères interdits, format incorrect) ;
  - fournisseur/bucket incohérents avec la configuration active ;
  - fichier absent (`NOT_FOUND`) ou inaccessible (`UNAVAILABLE`, flux interrompu) ;
  - métadonnées incohérentes : taille, SHA-256, fournisseur, clé, `metadata.pdf.filePath`.
  - Le rapport (`read_only: true`) contient uniquement des compteurs, des codes
    d'anomalie et `raw_item_id`/`project_id`/`source_type`/`reference_kind`.
    Il n'expose ni chemin, ni clé objet, ni bucket, ni secret. Aucune suppression.
- Route protégée JWT : `GET /uploads/projects/:projectId/storage-audit`
  (`UploadController`), contrôle `OrgAccessService.assertProjectRead`, réponse `404`
  pour un projet d'un autre tenant.
- Script local réutilisable :
  `backend/scripts/audit-storage-references.ts` (sortie JSON sur stdout, logs Nest coupés).
- Réponses API assainies :
  - `uploadPdf` ne renvoie plus `file_path` ni `storage.key/bucket` : renvoie
    `file_name` et `storage.provider`.
  - `getUploadsByPlan` retire `file_path`, `metadata.storage.key/bucket` et
    `metadata.pdf.filePath`, ajoute `file_name` ; le hash et les métadonnées
    fonctionnelles restent disponibles.
  - `getDocumentUrl` en local renvoie la route authentifiée
    `/uploads/raw-item/:id/file` au lieu du chemin de fichier interne.
  - Les pages frontend concernées affichent `file_name` avec repli sur le nom de base.

### B3 — Stockage local et MinIO

- Le `StorageService` commun était déjà en place (local/MinIO, écriture atomique,
  lecture, suppression, métadonnées, URL présignées, contrôle de clé).
- Vérifications ajoutées : persistance après recréation d'une nouvelle instance du
  service (local et MinIO), URL présignée toujours valide après recréation, MinIO
  réellement indisponible (port fermé) → `healthCheck.ok=false`, upload en
  `StorageError('UNAVAILABLE')`, download en erreur propre. Bucket privé : accès
  anonyme refusé (`401/403`).

### B4 — Extraction documentaire

- Les deux parcours utilisent le même `DocumentExtractorService` :
  - upload manuel → `UploadService.uploadPdf` → `StorageService.upload` →
    `extractQuietly` → `DocumentExtractorService.extract` → `RawItem` →
    `ProcessingService` → `DocumentQualification` ;
  - collecte automatique → `PdfScraperService.downloadPdf` → `StorageService.upload`
    → `CollectionManager` → `DocumentExtractorService.extract` → `RawItem` →
    traitement → qualification.
- Le fichier original reste stocké ; le hash SHA-256 est conservé dans `RawItem.hash`
  et `metadata.storage.sha256` ; le texte extrait dans `content_raw` ; les pages,
  offsets et statuts dans `metadata.pdf` ; la source et l'URL d'origine dans
  `source_url`/`article_url`.
- Le filtre Multer PDF-only est retiré : le contrôle reste fait par le service
  (extension autorisée + signature binaire PDF/DOCX + taille + fichier vide).

### B5 — Cas limites

- PDF valide, vide, corrompu, protégé par mot de passe, scanné sans couche texte :
  couverts par les tests d'extraction réels.
- Un PDF scanné reste `SKIPPED / no_text_layer` avec `ocrRequired=true` et
  `content_raw=null` : aucun texte inventé, aucun OCR implémenté.
- DOCX valide, vide et corrompu : couverts.
- TXT UTF-8 français, anglais et arabe : couverts (contenu conservé à l'identique).
- Fichier trop volumineux, timeout d'extraction, fichier absent, MinIO indisponible :
  couverts ; une panne de stockage est désormais distinguée (`storage_unavailable`)
  d'un fichier absent (`file_missing`).

### B6 — Sécurité

- Accès croisés inter-organisations/inter-projets : lecture, téléchargement, URL et
  suppression renvoient `404` (aucun oracle d'existence) ; l'objet reste présent.
- Références falsifiées (`..`, séparateur Windows, clé invalide) refusées avant
  accès au stockage.
- Correspondance locale par référence exacte (`file_path in [...]`) et non par
  suffixe de nom de fichier.
- Bucket MinIO privé confirmé par accès anonyme refusé.
- Aucun chemin interne ni identifiant de stockage dans les réponses API d'upload,
  de liste et d'audit.

## 3. Rapport de contrôle des références (B2)

Exécution locale en lecture seule du script sur la base de développement :

```bash
cd backend
npx dotenv -e .env.dev -- bash -c \
  'DATABASE_URL=${DATABASE_URL//@db:5432/@127.0.0.1:5434} \
   npx ts-node --transpile-only scripts/audit-storage-references.ts'
```

Résultat réel du 2026-12-15 :

| Indicateur | Valeur |
|---|---:|
| `read_only` | `true` |
| `RawItem` scannés | 25 |
| Références de stockage | 0 |
| Sans référence | 25 |
| Références valides | 0 |
| Anomalies | 0 |

Interprétation : la base locale ne contient actuellement aucune référence fichier
sur les 25 `RawItem` (données de développement sans upload). Le contrôle réel de
fichiers présents/absents/incohérents est couvert par les tests unitaires et
d'intégration MinIO (objet valide audité `ok`, absence, panne, incohérences).
Aucun fichier n'a été supprimé.

## 4. Limites connues

- **OCR non implémenté** : un PDF scanné est signalé comme nécessitant un OCR, sans
  texte extrait.
- **PDF protégé par mot de passe** : classé `SKIPPED / password_protected`, pas de
  déchiffrement.
- **Références locales historiques sous fournisseur MinIO** : l'audit les signale
  `provider_mismatch` ; aucune migration de fichiers locaux vers MinIO n'est faite
  automatiquement. Le parcours de lecture historique local reste servi par la route
  authentifiée ; l'extraction via le stockage actif MinIO peut les signaler absentes
  tant qu'elles ne sont pas migrées.
- **Pas de purge automatique** : l'audit ne supprime rien ; aucun cron de nettoyage
  des orphelins n'est ajouté.
- **Pas de test de charge** : l'audit lit et hashe les fichiers ; pour un volume
  important, le lancer par projet (`--project=<id>`).
- **Production non testée** : aucun accès production ; la persistance des uploads en
  production reste liée au volume `T-0.9` (hors Lot 2).
- **Aucune migration nécessaire** pour le Lot 2.
