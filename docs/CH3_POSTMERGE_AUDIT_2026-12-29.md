# CH-3 post-merge — audit et corrections

Date : 2026-12-29. Dépôt : `bennoomenfaker/Plateforme-de-veille-strat-gique-augment-e-par-l-IA`.
Commit audité : `0195e8511494da0dbcf639c445c237c38f2ecb07` (merge PR #25).
Branche de correction : `fix/ch3-postmerge-validation` (PR ouverte, non fusionnée).

**Verdict : COMPLET AVEC LIMITES.** Le cycle documentaire et le scan antivirus
sont corrects dans le code et les tests unitaires passent. La CI `main` était
en échec pour deux causes identifiées et corrigées ici. Les tests réels MinIO
et ClamAV n’ont pas pu être exécutés dans cet environnement (pas de Docker) ;
ils sont câblés en CI mais leur image MinIO doit être choisie par un humain
(le dépôt Docker Hub `minio/minio` a disparu, voir §6).

## 1. État CH-3 et CI au moment de l’audit

| Élément | État vérifié |
|---|---|
| PR #23 (CH3-B uploads) | Fusionnée le 2026-12-28 (`c686189`). CI de la PR : verte. |
| PR #24 (MIME texte) | Fusionnée le 2026-12-28 (`78b5e97`). CI `main` ensuite en échec : 2 tests (`file_type` md/csv reçu `txt`). Cause : comparaison d’extension insensible à la casse absente côté test/production à ce commit ; corrigée par `2afe25c` (« Preserve markdown and CSV upload types »), fusionné dans #25. |
| PR #25 (scan avant stockage) | Fusionnée le 2026-12-29 (`6ff96f8` → merge `0195e85`). CI de la PR : backend en échec (9 tests), frontend vert. |
| CI `main` sur `0195e85` | **Échec** — run `52481527728` : backend 9 tests en échec (1 upload + 8 navigateur), 181 ignorés, 1156 passés ; frontend vert. |
| Historique CI `main` | `52373177514` (`c686189`) vert ; `52375205619` (`78b5e97`) échec upload ; `52380625042` (`2709060b`, merge #21) échec ; `52481527728` (`0195e85`) échec. Le rouge précède donc CH-3 #25 pour la partie upload, et #25 l’a étendu au navigateur. |

Tests ignorés en CI (181) : suites conditionnelles sans services
(`describe.skip` si variable absente) — bases PostgreSQL, MinIO, ClamAV,
processus fils PDF non compilé. **Ignoré ≠ validé** : ces suites n’ont jamais
tourné en CI avant ce correctif.

## 2. Problèmes confirmés et corrections

### P1 — Test upload : attente `UNAVAILABLE` obsolète (rouge depuis #23)

La PR #25 a ajouté le mock ClamAV `CLEAN` dans
`upload-multi-tenant.spec.ts` sans mettre à jour l’attente, restée sur
l’ancien contrat `UNAVAILABLE`. Le code de production est correct : il
retourne `CLEAN` uniquement après un `stream: OK` explicite du démon
(`upload.service.ts:210-222`, `clamav.service.ts:151`).

Correction : attente alignée sur `{ status: 'CLEAN', engine: 'ClamAV' }` +
`scanned_at` présent.

### P2 — Tests navigateur : JavaScript désactivé par défaut (régression #25)

La PR #25 a mis `javaScriptEnabled: false` par défaut (durcissement légitime)
sans opt-in dans `browser-connector.spec.ts`. Les 8 tests SPA échouaient avec
0 article collecté (Chromium démarrait bien, les pages ne s’exécutaient pas).

Correction : `COLLECT_BROWSER_JAVASCRIPT_ENABLED=true` uniquement dans le
spec, pour ses fixtures locales 127.0.0.1. La production reste fail-closed
par défaut. Vérifié localement : 8/8 tests navigateur repassent.

### P3 — Suppression : perte documentaire si la transaction DB échoue

`deleteUpload` supprimait d’abord l’objet MinIO/local, puis la transaction
DB. Si la transaction échouait ensuite, la ligne DB survivait avec une
référence vers un objet définitivement perdu — exactement le scénario que le
brief demandait de tester.

Correction (sans migration, sans nouvel état) : validation de la référence,
transaction DB d’abord, suppression d’objet ensuite en best-effort. Un échec
de suppression d’objet après transaction réussie laisse au pire un orphelin,
détectable par `StorageReferenceAuditService` (lecture seule), et journalisé
sans chemin interne. Les historiques de qualification restent protégés
(409 avant toute écriture, inchangé). Deux tests ajoutés : échec transaction
(rien n’est supprimé) et échec stockage différé (ligne supprimée, pas
d’exception).

### P4 — Intégration CI : aucun vrai MinIO/ClamAV/PostgreSQL en CI

Les suites réelles (`clamav.eicar`, `minio-storage`, `upload-minio`,
`pdf-scraper-minio`, `pipeline-pdf`) étaient toutes ignorées faute de
services, et les deux suites DB ne lançaient pas les migrations (base neuve
CI = tables absentes).

Corrections :
- Job CI `integration` dédié avec services PostgreSQL 15, ClamAV réel
  (`1.4.7-debian13-slim`, healthcheck `clamdcheck.sh`) et MinIO via la
  variable de dépôt `MINIO_CI_IMAGE` (voir §6 : l’image historique n’existe
  plus sur Docker Hub, le choix est humain et bloquant pour ce job).
- `prisma migrate deploy` idempotent au début des `beforeAll` de
  `upload-minio` et `pipeline-pdf`.

### P5 — ClamAV : démarrage de l’API avant signatures prêtes

`docker-compose.yml` : l’API dépendait de ClamAV « démarré », pas « prêt ».
Au premier démarrage, `freshclam` télécharge les signatures avant que
`clamd` réponde ; l’API pouvait accepter des requêtes pendant cette fenêtre
(le scan fail-closed bloquait alors les uploads en 503, sans risque de
faux `CLEAN`, mais avec une indisponibilité inutile).

Correction : healthcheck `clamdcheck.sh` (fourni par l’image officielle,
PING/PONG) + `depends_on: condition: service_healthy`. Fenêtre généreuse
(`start_period 180s`, `retries 10`).

Limites ClamAV vérifiées (défauts `clamd.conf` de l’image, man officiel) :
`StreamMaxLength 100M`, `MaxFileSize 100M`, `MaxScanSize 400M`,
`MaxRecursion 100`, `MaxFiles 10000`, `MaxThreads 10`, `MaxQueue 100`.
Toutes ≥ à la limite métier de 50 MiB : un fichier accepté par VeilleAI
n’est jamais rejeté par un plafond moteur inférieur. Aucune limite
augmentée. Reste à confirmer sur l’instance réelle via `clamconf`
(environnement hors Docker ici).

### P6 — Divers confirmés, corrigés

- **Journal d’extraction** : `extractQuietly` journalisait la référence
  interne complète (clé MinIO / chemin local). Remplacée par le nom de
  fichier affichable uniquement.
- **Frontend** : les erreurs antivirus (`INFECTED`, `AV_UNAVAILABLE`,
  `SCAN_FAILED`) s’affichaient avec le seul message backend. Messages
  explicites ajoutés (« Document bloqué… », « Analyse antivirus
  indisponible… »), design Crystal Violet inchangé, aucun `CLEAN` affiché
  sans scan réel (le statut succès n’existe que sur réponse 200 du backend,
  elle-même conditionnée à un scan confirmé).

## 3. Points vérifiés sans correction nécessaire

- **ClamAV client** (`clamav.service.ts`) : protocole INSTREAM correct
  (framing `zINSTREAM\0`, chunks 4 octets big-endian, terminateur 0),
  `CLEAN` uniquement sur `stream: OK`, `FOUND` → `INFECTED`, toute autre
  réponse / erreur / timeout → non-clean, plafond réponse 8 Kio, limite
  `CLAMAV_MAX_SCAN_BYTES` alignée à 50 MiB, aucun contenu documentaire dans
  les logs (statut + raison seulement).
- **Upload** : MIME + signature binaire avant scan ; scan avant stockage ;
  aucun `RawItem` si le scan échoue (503/400) ; fichier temporaire nettoyé
  dans tous les scénarios testés ; compensation objet si la création DB
  échoue après stockage.
- **Collecte PDF** : scan avant écriture MinIO ou locale ; refus visible
  dans les compteurs (`failed++`, `sourceLog.errors++`) et les logs
  (`[PDF] Fichier refusé par l’analyse antivirus`) ; aucun fichier non
  analysé présenté comme sain ; contrôles SSRF/taille/signature conservés.
- **Audit des orphelins** : lecture seule, inventaire en échec →
  `orphan_scan_available: false` (jamais présenté comme « sans anomalie »),
  aucune suppression automatique, clés jamais retournées au client.
- **Persistance** : volume nommé fixe `veille-minio-data`, commentaire
  explicite contre `down -v`. Le test de redémarrage/recréation avec
  SHA-256 reste à exécuter sur un environnement Docker (voir §5).

## 4. Tests réels ClamAV / EICAR et MinIO / persistance

Non exécutés dans cet environnement : Docker n’y est pas installé
(`docker: command not found`). État exact :

- **ClamAV unitaire (faux serveur TCP)** : exécuté et vert — `CLEAN` sur
  `stream: OK`, `INFECTED` sur `FOUND`, `SCAN_FAILED` sur erreur/réponse
  inconnue, `AV_UNAVAILABLE` sans démon. Ce sont des tests de protocole,
  pas une preuve contre un vrai moteur.
- **ClamAV réel + EICAR** (`clamav.eicar.integration.spec.ts`) : **ignoré**
  en local et en CI actuelle. Câblé dans le nouveau job `integration` ;
  son résultat dépendra du premier run CI avec un vrai clamd.
- **MinIO réel** (bucket privé, upload, SHA-256, relecture, audit) :
  **ignoré** faute de Docker. Idem, câblé en CI sous réserve du choix
  d’image (§6).
- **Persistance/redémarrage MinIO** (recréation de conteneur sans
  suppression du volume, SHA-256 avant/après, sauvegarde/restauration) :
  **non exécuté**. Procédure manuelle décrite au §7, à lancer sur la
  machine cible avant toute migration.

## 5. Résultats de test locaux (cette branche)

- Tests ciblés (`upload-multi-tenant`, `clamav.service`,
  `browser-connector`) : **43/43 passés** via `npm test` du projet.
  (Un premier lancement `npx jest` direct a échoué sur la transformation
  ESM du dépôt — erreur d’invocation, pas un échec de test.)
- Suite backend complète locale : **140 suites passées, 23 ignorées,
  0 échec — 1167 tests passés, 181 ignorés** (152 s). Les 9 échecs de
  `main` sont résolus ; les 2 nouveaux tests de suppression passent.
  Les 181 ignorés sont les suites conditionnelles sans services
  (inchangées, toujours non validées).
- Build backend : vert (`nest build`, exit 0).
- Typecheck + build frontend : verts (avertissement bundle > 500 kB
  préexistant, inchangé).
- YAML du workflow et du compose validés par parseur (js-yaml).
- Non exécuté ici : vrais conteneurs MinIO/ClamAV (pas de Docker),
  test navigateur du parcours d’upload.

## 6. Audit de l’édition MinIO épinglée

Configuration actuelle : `minio/minio:RELEASE.2025-09-07T16-13-09Z`
(tag seul, pas de digest épinglé dans le compose).

Constats vérifiés le 2026-12-29 :

1. **Le tag n’existe plus.** `hub.docker.com/v2/repositories/minio/minio/tags/RELEASE.2025-09-07T16-13-09Z`
   renvoie 404 « object not found » ; le dépôt entier `minio/minio` (et
   `minio/mc`) renvoie 404, y compris `latest`. Docker Hub a supprimé ces
   dépôts (signalements concordants dès septembre 2026). Un
   `docker compose pull` sur une machine neuve échouerait donc aujourd’hui.
   Le digest n’est pas récupérable via l’API publique puisque le dépôt a
   disparu ; le digest réel en production ne peut être lu que sur la
   machine cible (`docker inspect`).
2. **L’édition Community (AGPLv3) est en fin de vie.** MinIO indique que le
   code open-source d’origine est « discontinued as a maintained project »,
   « frozen, with no new features, bug fixes, or security patches »
   (page pricing officielle). La version épinglée (7 septembre 2025) est
   donc figée sans correctifs de sécurité.
3. **AIStor Free existe** : gratuit, mono-nœud uniquement, ensemble
   fonctionnel complet, support communautaire auto-assistée,
   redistribution interdite (FAQ officielle pricing). La licence complète
   (page `/legal/aistor-free`) n’a pas pu être extraite automatiquement
   dans cet environnement ; les plafonds exacts (capacité, usage
   commercial) restent à confirmer par lecture humaine avant tout choix.
4. **Compatibilité SDK** : VeilleAI utilise le SDK officiel `minio` ^8.0.7
   (API S3 standard : bucket privé, PUT/GET/DELETE, `listObjects`,
   URLs présignées, métadonnées `x-amz-meta-sha256`). AIStor est annoncé
   « fully S3-compatible » par MinIO ; SeaweedFS expose aussi une API S3.
   Aucune des deux n’a été testée ici contre ce SDK.

### Comparaison

| Critère | Community historique (actuel) | AIStor Free | SeaweedFS (alternative S3) |
|---|---|---|---|
| Maintenance | Figée, plus de correctifs | Active (produit principal) | Active, releases régulières |
| Image Docker officielle | **Supprimée de Docker Hub** | Fournie par MinIO (canal à confirmer) | Publique (`chrislusf/seaweedfs`) |
| Licence | AGPLv3 | Licence commerciale gratuite mono-nœud, redistribution interdite | Apache-2.0 |
| Topologie | Mono-nœud (notre usage) | Mono-nœud uniquement | Mono-nœud (`weed mini`) ou cluster |
| Support | Aucun | Communauté (Slack/docs) | Communauté |
| Risque principal | Vulnérabilités non corrigées, image introuvable sur machine neuve | Conditions de licence à valider ; upgrade déclaré irréversible par MinIO pour les clusters | Écart de comportement S3 à tester (list/presign/métadonnées) |
| Coût | 0 | 0 (mono-nœud) | 0 |

### Recommandation

Ne rien changer dans cette PR (interdiction du brief sans validation
humaine). Décision recommandée, par ordre :

1. **Court terme (urgent)** : vérifier sur la machine cible si l’image
   épinglée est déjà présente localement et noter son digest réel
   (`docker inspect`). Si un nouveau déploiement doit pull l’image,
   il échouera : traiter en priorité.
2. **Cible recommandée** : évaluer AIStor Free en environnement isolé
   (même bucket, mêmes objets, SDK `minio` 8.0.7) — c’est le chemin de
   migration officiel, sans changement de code attendu. Valider la
   licence complète avant tout usage.
3. **Plan B** : SeaweedFS en `weed mini` mono-nœud si la licence AIStor
   Free ne convient pas ; prévoir un adaptateur de tests S3 avant bascule.
4. Dans tous les cas, épingler l’image par **digest** dans le compose.

Procédure de migration (si AIStor Free retenu, à valider séparément) :
sauvegarde complète du volume `veille-minio-data` → restauration de test
sur environnement isolé → transfert des objets (`mc mirror` ou copie du
volume selon la doc officielle) → comparaison exhaustive objets/empreintes
SHA-256 avec `StorageReferenceAuditService` → bascule compose → retour
arrière = réactivation de l’ancienne image + restauration de la sauvegarde
(les données Community ne doivent pas être réécrites par AIStor avant
validation complète, MinIO décrivant l’upgrade comme irréversible).

## 7. Limites restantes

- Aucun test réel MinIO/ClamAV/EICAR exécuté ici (pas de Docker) : le job
  CI `integration` est conditionné à la variable de dépôt `MINIO_CI_IMAGE`
  (choix humain, §6). Tant qu’elle n’est pas définie, le job est **sauté**
  (visible comme tel dans l’UI GitHub Actions) et les suites réelles
  restent ignorées dans le job backend — non validées, pas masquées.
- Persistance MinIO (redémarrage, recréation sans `-v`, sauvegarde/
  restauration SHA-256) non démontrée ; procédure à exécuter sur la
  machine cible.
- Limites ClamAV effectives non confirmées sur l’instance réelle
  (`clamconf` à lancer dans le conteneur) ; valeurs par défaut documentées
  compatibles avec 50 MiB.
- Licence AIStor Free non lue intégralement (page légale non extractible
  ici) : plafonds de capacité et usage commercial à confirmer.
- Digest réel de l’image MinIO en production inconnu depuis cet
  environnement.
- UI : aucun test navigateur automatisé du parcours d’upload ; seuls les
  messages d’erreur ont été revus. Le bouton « Upload en cours… » couvre
  l’attente du scan (requête synchrone), sans indicateur séparé.

## 8. Fichiers modifiés

- `backend/src/upload/__tests__/upload-multi-tenant.spec.ts` — P1 + tests P3.
- `backend/src/collection-engine/connectors/__tests__/browser-connector.spec.ts` — P2.
- `backend/src/upload/upload.service.ts` — P3 (ordre suppression), P6 (log).
- `backend/src/upload/__tests__/upload-minio.integration.spec.ts` — P4 (migrate).
- `backend/src/pdf-extraction/__tests__/pipeline-pdf.integration.spec.ts` — P4 (migrate).
- `docker-compose.yml` — P5 (healthcheck ClamAV + `service_healthy`).
- `.github/workflows/ci.yml` — P4 (job `integration`).
- `frontend/src/pages/projects/CollectionPlanDetailPage.tsx` — P6 (messages antivirus).
- `docs/CH3_POSTMERGE_AUDIT_2026-12-29.md` — ce rapport.

Aucun changement CRAAP V1, `.env`, secrets, image Docker MinIO ou données.
