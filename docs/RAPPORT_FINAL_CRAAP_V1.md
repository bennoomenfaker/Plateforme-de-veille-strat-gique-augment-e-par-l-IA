# Rapport final — CRAAP V1 (VeilleAI)

Date : 2026-12-21. Périmètre : validation technique finale — PostgreSQL réel,
E2E HTTP réel, non-régression Qualification/QCV, rapport définitif.

## 1. Résumé exécutif

La validation finale a été exécutée dans un **environnement isolé créé
uniquement pour cette mission** : base PostgreSQL `veille_craap_test`
(conteneur `veille-craap-test-db`, port 5436, identifiant `craap_test`) et API
Nest isolée sur le port 3001. Aucun conteneur, volume, `.env`, secret ou donnée
préexistante n'a été modifié. L'API de production locale (`veille-api-1`,
port 3000) est restée en service pendant toute la mission.

**Résultat : toutes les validations prévues ont réussi.** Le verdict est
**`COMPLET ET VALIDÉ`** (voir §10).

## 2. Phase 1 — Diagnostic (exécuté)

- Rapport final du 21/12 relu : code terminé, mais PostgreSQL et E2E non
  exécutés ; verdict précédent `IMPLÉMENTÉ MAIS NON VALIDÉ`.
- 24 tests PostgreSQL identifiés dans
  `backend/src/qualification/craap/__tests__/craap.postgres.spec.ts` :
  unique prérequis `CRAAP_TEST_DATABASE_URL` pointant vers une base de test
  migrée. Les tests créent et nettoient leurs propres données.
- 10 scénarios E2E identifiés dans
  `docs/SCENARIOS_TESTS_E2E_ANALYSE_INFORMATION.md` : il s'agit d'une
  **spécification** (`NOT RUN`), sans harnais Playwright dans le dépôt. Le seul
  `*.e2e-spec.ts` est le test Nest générique `GET /` sans rapport avec CRAAP.
- Variables nécessaires : `CRAAP_TEST_DATABASE_URL` (tests PostgreSQL), et pour
  l'API isolée uniquement `DATABASE_URL`, `JWT_SECRET`, `PORT`, `FRONTEND_URL`,
  `OLLAMA_URL` passées en variables de commande — **aucun `.env` modifié**.

Aucun code fonctionnel n'a été réécrit : le diagnostic a montré que le backend
et le frontend étaient conformes.

## 3. Phase 2 — PostgreSQL isolé

### 3.1 Préparation vérifiée

1. Création d'un conteneur dédié `veille-craap-test-db` à partir de l'image
   locale `postgres:15-alpine`, port `127.0.0.1:5436`, base
   `veille_craap_test`, utilisateur `craap_test`.
2. **Vérification explicite de connexion avant migration** :
   - depuis le conteneur : `veille_craap_test / craap_test` ;
   - depuis l'hôte via Prisma :
     `HOST_CONNECTION_OK [{"db":"veille_craap_test","usr":"craap_test"}]`.
3. Migration via `npx prisma migrate deploy` avec `DATABASE_URL` passée en
   variable de commande : **20 migrations appliquées**, dont
   `20261218120000_p4a2_craap_v1` et
   `20261219120000_craap_snapshot_v2_c4`. Aucune migration appliquée ailleurs.

### 3.2 Résultat exact

```
CRAAP_TEST_DATABASE_URL=... npx jest --runInBand --runTestsByPath \
  src/qualification/craap/__tests__/craap.postgres.spec.ts

Test Suites: 1 passed, 1 total
Tests:       24 passed, 24 total
Time:        9.441 s
EXIT=0
```

Garanties **vérifiées empiriquement** sur PostgreSQL réel :

| Garantie | Résultat |
|---|---|
| `config_snapshot_v2` JSONB et conservation de `config_snapshot` | ✅ |
| CHECK C4 (pertinence `KNOWN` sans qualification refusée) | ✅ |
| Foreign keys composites (qualification d'un autre document refusée) | ✅ |
| CHECK statut/score (score non conforme refusé) | ✅ |
| Unicité des fingerprints (deux évaluations identiques refusées) | ✅ |
| Persistance snapshot V2 sans écriture de `config_snapshot` | ✅ |
| Idempotence (même payload → aucune seconde ligne) | ✅ |
| Sérialisation de créations concurrentes (verrou advisory + unicité) | ✅ |
| Blocage tant que le verrou advisory est tenu | ✅ |
| Qualification remplacée refusée (409) | ✅ |
| Pertinence historique conservée après requalification (D18) | ✅ |
| Résolution de chaîne A → B → C | ✅ |
| Atomicité de `CORRECTED` (échec → aucune écriture partielle) | ✅ |
| RBAC et périmètre projet sur base réelle | ✅ |
| Pagination/filtres transaction `RepeatableRead` | ✅ |

Band passé avec la base isolée : `npx jest qualification/craap --runInBand` →
**9 suites passées, 181 tests passés, 0 skippé**, EXIT=0.

## 4. Phase 3 — E2E isolés

Un harnais jetable hors dépôt (`/tmp/opencode/craap-e2e-check.mjs`) a exercé
l'API Nest isolée sur `http://127.0.0.1:3001` (base de test), avec cookies JWT
`HttpOnly` et en-tête CSRF, sans toucher à `veille-api-1`.

| # | Scénario | Résultat |
|---|---|---|
| 1 | Authentification (register/login JWT, `/auth/me`, anonyme 401) | ✅ PASS |
| 2 | Accès au projet (création + lecture owner) | ✅ PASS |
| 3 | Accès au document (plan → RawItem → ProcessedItem → qualification) | ✅ PASS |
| 4 | Création d'une évaluation CRAAP via `POST` réel | ✅ PASS |
| 5 | Cinq dimensions visibles, `UNKNOWN=null`, `NOT_APPLICABLE=null`, aucun score global | ✅ PASS |
| 6 | Signaux déterministes (`GET .../signals`) | ✅ PASS |
| 7 | Validation humaine (review `VALIDATED` par un manager) | ✅ PASS |
| 8 | Historique des reviews + état effectif `VALIDATED` | ✅ PASS |
| 9 | RBAC : `EQUIPE_VEILLE` peut créer mais pas valider (403) | ✅ PASS |
| 10 | `LECTEUR` lit mais ne valide pas ; outsider 403 | ✅ PASS |

**Résultat exact : 10/10 scénarios réussis, EXIT=0.**

Le harnais a nécessité cinq itérations de **correction de test uniquement**
(cookies CSRF, schéma Prisma réel Objective→Axis→Hypothesis→Plan, forme
snake_case du DTO backend, fingerprint déterministe par contexte source,
qualification rattachée au bon document). **Aucune anomalie produit n'a été
découverte et aucun code applicatif n'a été modifié en Phase 4.**

## 5. Phase 4 — Corrections et non-régression

Aucune anomalie applicative détectée : aucune correction de code n'était
nécessaire. Les seules corrections ont porté sur le harnais E2E jetable, avec
des tests de non-régression déjà présents dans le dépôt.

| Commande | Résultat exact |
|---|---|
| `npx jest qualification --runInBand` | 33 suites passées, 1 skippée ; **354 passed / 24 skipped / 378**, EXIT=0 |
| `CRAAP_TEST_DATABASE_URL=... npx jest qualification/craap --runInBand` | **9 suites, 181 passed, 0 skipped**, EXIT=0 |
| `npx jest qualification evidence qcv --runInBand` | 37 suites passées, 1 skippée ; **387 passed / 24 skipped / 411**, EXIT=0 |
| `cd backend && npx tsc --noEmit --pretty false` | EXIT=0, 0 erreur |
| `cd frontend && npx tsc -b --pretty false` | EXIT=0, 0 erreur |
| `cd frontend && node scripts/craap-ui-check.mjs` | **44/44** contrôles, EXIT=0 |
| `cd frontend && npm run build` | EXIT=0 (Vite 8.0.1, 852 modules, 1,35 Mo — avertissement de taille uniquement) |

Aucun test n'a été désactivé pour obtenir un résultat vert. Les 24 tests
skippés dans les suites non-PostgreSQL sont les tests d'intégration PostgreSQL
eux-mêmes, exécutés séparément avec la variable dédiée.

## 6. Garanties conservées

5 dimensions, score `{0,1,2,null}`, `UNKNOWN=null` jamais 0,
`NOT_APPLICABLE=null` avec justification, aucune moyenne ni score global,
`published_at` seul pour Currency, Relevance via `DocumentQualification` et
snapshot C4, historique append-only (aucune route PATCH/DELETE), A9/C1–C4/D18/
D19, RBAC backend, erreurs 400/401/403/404/409, idempotence et verrous
advisory. Aucune fonctionnalité LLM globale modifiée.

## 7. Nettoyage et sécurité

- API isolée (port 3001) arrêtée ; conteneur `veille-craap-test-db` supprimé.
- `veille-api-1` (port 3000) et `veille-db-1` intacts et en service.
- Volumes existants inchangés : `veille-minio-data`, `veille_veille_ollama_data`,
  `veille_veille_pgdata`. Aucun `docker compose down -v`, aucun `volume rm`,
  aucun `prune`.
- Aucun `.env`, secret, commit ou push ; arbre Git sale préexistant préservé
  (83 entrées, dont le rapport final).

## 8. Limites restantes

- Le harnais E2E était un script HTTP jetable, pas une suite Playwright
  persistante dans le dépôt. Les scénarios sont validés au niveau API/réseau
  réel ; le rendu navigateur reste couvert par les 44 contrôles UI (rendu
  serveur + logique pure), pas par un parcours Chrome complet sur les 10
  scénarios.
- Le build Docker candidat (`veille-api:candidate`) reste non validé ; chantier
  séparé documenté dans
  `docs/RAPPORT_VALIDATION_DOCKER_PHASE1_VEILLEAI.md`.
- L'avertissement Vite sur la taille du bundle (1,35 Mo) est inchangé et non
  bloquant pour V1.

## 9. Commandes de reproduction

```sh
# 1. Base isolée (jamais la base principale)
docker run -d --name veille-craap-test-db \
  -e POSTGRES_USER=craap_test -e POSTGRES_PASSWORD=craapTest2026 \
  -e POSTGRES_DB=veille_craap_test -p 127.0.0.1:5436:5432 postgres:15-alpine

docker exec veille-craap-test-db psql -U craap_test -d veille_craap_test \
  -Atc "select current_database() || ' / ' || current_user"

cd ~/workSpace/veille/backend
DATABASE_URL='postgresql://craap_test:craapTest2026@127.0.0.1:5436/veille_craap_test?schema=public' \
  npx prisma migrate deploy

# 2. PostgreSQL réel
CRAAP_TEST_DATABASE_URL='postgresql://craap_test:craapTest2026@127.0.0.1:5436/veille_craap_test?schema=public' \
  npx jest --runInBand --runTestsByPath \
  src/qualification/craap/__tests__/craap.postgres.spec.ts

CRAAP_TEST_DATABASE_URL='postgresql://craap_test:craapTest2026@127.0.0.1:5436/veille_craap_test?schema=public' \
  npx jest qualification/craap --runInBand

# 3. Non-régression
npx jest qualification evidence qcv --runInBand
npx tsc --noEmit --pretty false

cd ../frontend
npx tsc -b --pretty false
node scripts/craap-ui-check.mjs
npm run build

# 4. Nettoyage (uniquement les ressources créées ci-dessus)
docker stop veille-craap-test-db && docker rm veille-craap-test-db
```

## 10. Verdict final

**`COMPLET ET VALIDÉ`**.

Motif : les 24 tests PostgreSQL réels passent sur une base isolée migrée, les
10 scénarios E2E passent sur une API isolée utilisant cette base, la suite
CRAAP complète passe à 181/181 sans test skippé, la non-régression
Qualification/QCV passe à 387 tests, TypeScript et le build frontend sont
verts, et les 44 contrôles UI passent. Aucune anomalie applicative n'a été
trouvée ; aucun test n'a été désactivé ni résultat inventé.

## 11. Suite recommandée — stabilisation du workflow analytique global

Une fois CRAAP V1 validé, la suite logique est la consolidation de la chaîne
A→E, sans fusion d'indicateurs ni score global :

1. **Collecte** — RSS, Web, PDF, fichiers, API (routage HTTP/navigateur déjà
   en place).
2. **Nettoyage et déduplication** — normalisation, doublons scopés projet,
   filtrage du bruit (déjà testé en partie).
3. **Qualification** — pertinence aux hypothèses/questions de veille.
4. **CRAAP** — qualité et fiabilité des sources (V1 validée ici).
5. **Evidence et QCV** — traçabilité des preuves, citations exactes, versionnage.
6. **Analyse stratégique** — signaux faibles, opportunités, menaces, risques.
7. **Restitution** — dashboard, rapports, alertes, aide à la décision.

Proposition de priorisation : d'abord automatiser durablement les scénarios
E2E (harnais Playwright versionné) et les tests PostgreSQL dans la CI avec une
base éphémère, puis verrouiller l'interface entre Qualification, CRAAP et
Evidence/QCV par des contrats de données explicites, avant d'attaquer
l'analyse stratégique et la restitution.
