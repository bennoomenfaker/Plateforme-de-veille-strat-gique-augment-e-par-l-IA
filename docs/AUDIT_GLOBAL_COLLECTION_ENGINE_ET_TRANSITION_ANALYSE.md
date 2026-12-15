# Audit global — Collection Engine et transition vers traitement/analyse

Date : 2026-12-15 · Dépôt : `~/workSpace/veille` · Branche : `main` · HEAD : `8771774 feat(extraction): texte PDF, DOCX et TXT intégré au pipeline`

## 0. Périmètre, règles et méthode

Audit **en lecture seule** du code, des tests existants et du comportement local. Aucune correction, aucune migration, aucun commit, aucun push, aucun accès SSH/VPS/production, aucune installation de dépendance, aucune modification de données métier ou de configuration n’a été effectuée. `JWT_SECRET`, `backend/.env` et `backend/.env.dev` n’ont ni été lus, ni affichés, ni modifiés ; aucune valeur de secret, token ou cookie n’est reproduite ici.

Preuves exécutées au cours de cette passe :

| Commande (depuis `backend/` sauf indication) | Résultat |
|---|---|
| `npx jest --runInBand` | **65 suites réussies / 65 exécutées**, 4 suites ignorées ; **541 tests réussis / 561**, 20 ignorés ; 83,3 s |
| `npx jest --runInBand --json --silent` (listing des suites ignorées) | `pipeline-pdf.integration.spec.ts`, `upload-minio.integration.spec.ts`, `minio-storage.integration.spec.ts`, `pdf-scraper-minio.integration.spec.ts` — toutes conditionnées à un build/env/MinIO absents |
| `npx jest --runInBand --runTestsByPath src/auth/__tests__/auth-session.http.spec.ts src/auth/__tests__/jwt-cookie-selection.spec.ts src/collection-engine/__tests__/collection-manager-dedup.spec.ts src/processing/__tests__/processing-pdf.spec.ts` | 4 suites / 32 tests réussis |
| `npx jest --runInBand --verbose` (suite complète) | Les 16 cas de `browser-connector.spec.ts` et les tests de `common/__tests__/http-politeness.spec.ts`, `common/__tests__/security.spec.ts`, `collection-engine/__tests__/collection-pdf-extraction.spec.ts` figurent parmi les suites réussies |
| `npx tsc --noEmit` | **2 erreurs** dans `scripts/p7-e2e-controlled-batch.ts` (l. 281 et 284 : arités de `new PdfScraperService` / `new CollectionManager`) |
| `cat tsconfig.build.json` | `exclude` contient `scripts` et `**/*spec.ts` → **le build Nest n’est pas affecté** par ces 2 erreurs |
| `grep -rn "renderingMode" frontend/src backend/src` | Présent uniquement dans `backend/src/collection-engine/**` : aucun exposé dans l’UI, aucune migration Prisma |
| `grep -rn "access_token\|refresh_token\|va_at\|va_rt" frontend/src` (hors types) | Aucun résultat |
| `ls backend/dist/pdf-extraction/pdf-extract.child.js` | Présent (build du 13/12) → tests d’extraction réelle éligibles |
| `grep -n '"node_modules/playwright"' backend/package-lock.json` | Présent (l. 9611) ; `playwright@1.61.0` et `pdf-parse@2.4.5` déclarés dans `backend/package.json` |

Avertissements `ts-jest` observés sur `generated/prisma/index.js` et `generated/prisma/runtime/library.js` (`allowJs`) : non bloquants, aucun test en échec. Les logs d’erreur `[CollectionManager]` affichés pendant les tests sont des cas de panne simulés par les mocks, pas des échecs de suite.

**Limite de périmètre** : aucun lot WEB réel externe, aucun rendu SPA contre un site public, aucune base de données de production, aucun MinIO distant, aucune session navigateur réelle ni aucun cookie vivant n’ont été exercés. Les statuts ci-dessous qualifient donc le **local et les tests**, pas le réel ni la production.

## 1. État Git avant / après

| Moment | État |
|---|---|
| Avant audit | `HEAD = 8771774 feat(extraction): texte PDF, DOCX et TXT intégré au pipeline` ; `git status --short` = `?? docs/PASSATION_OPENCODE_EXTRACTION_PDF_ET_QUALIFICATION.md` uniquement |
| Après audit | Même HEAD ; aucun fichier suivi modifié ; aucun commit, aucun push ; `git status --short` = `?? docs/PASSATION_OPENCODE_EXTRACTION_PDF_ET_QUALIFICATION.md` (préservé) et `?? docs/AUDIT_GLOBAL_COLLECTION_ENGINE_ET_TRANSITION_ANALYSE.md` (ce rapport, seul fichier créé) |

## 2. Matrice de qualification

Légende : **VALIDÉ** = prouvé par code + test exécuté ; **PARTIELLEMENT VALIDÉ** = prouvé localement mais avec réserve ou panne non couverte ; **NON VALIDÉ** = absence de preuve ou écart constaté ; **NON TESTÉ** = jamais exercé dans cette passe.

| Domaine | Qualification | Preuve | Réserve / limite |
|---|---|---|---|
| Sessions par cookies (`va_at`, `va_rt`, `va_admin`) | **VALIDÉ** | `backend/src/auth/auth-cookies.ts:15-18,40-42` ; `jwt.strategy.ts:25-28` ; tests `auth-session.http.spec.ts`, `jwt-cookie-selection.spec.ts` : corps de login sans jeton, cookies `HttpOnly`, sélection prioritaire de `va_admin` sur `/admin` | `secure: false` volontaire tant que le service est en HTTP clair sur `:8080` ; bascule `COOKIE_SECURE=true` + `TRUST_PROXY=true` à faire derrière TLS |
| CSRF / CORS / en-têtes / logout / refresh | **VALIDÉ** | `security.middleware.ts:43-44,85` (whitelist, `X-CSRF-Token`, double soumission) ; tests : mutation sans CSRF → 403, refresh depuis cookie, logout qui révoque et efface les cookies | Rejoué uniquement sur app locale de test, pas en production |
| Frontend sans token persisté | **VALIDÉ** | `frontend/src/services/api.ts:34,49-50` (`withCredentials`, lecture de `va_csrf`) ; `AuthContext.tsx` amorce via `/auth/me` ; `AdminPage.tsx` déduit l’état d’un appel protégé ; aucun `access_token`/`refresh_token` utilisé hors déclaration de type | `frontend/src/types/index.ts` conserve des champs de type `access_token`/`refresh_token` : dette de typage, aucun usage réel |
| Dépendances Playwright / pdf-parse | **VALIDÉ (local)** | `backend/package.json` : `playwright 1.61.0`, `pdf-parse 2.4.5` ; `backend/node_modules/pdf-parse` = 2.4.5 ; lockfile contient `node_modules/playwright` ; cache Chromium `~/.cache/ms-playwright` existant | Les constats antérieurs « dépendances absentes » sont **obsolètes** ; compatibilité exacte du binaire Chromium installé avec 1.61.0 non rejouée ici |
| Routeur HTTP → navigateur (fallback) | **VALIDÉ (tests)** | `source-router.service.ts:25,53,83-84,104-107,137,148-156` ; `collection.manager.ts:135-137,202-205,238-241` ; 16 cas de `browser-connector.spec.ts` exécutés avec succès (HTTP statique sans navigateur, SPA `AUTO→BROWSER`, contenu différé, infinite scroll, virtualisation, pagination, timeout, site inaccessible, redirections privées bloquées, sous-ressources internes bloquées, concurrence bornée, hash identique HTTP/BROWSER, `HTTP_ONLY`, 403 sans fallback, robots.txt, fermeture navigateur) | Aucun rendu SPA contre un site public réel |
| Sécurité navigateur / SSRF / politesse | **VALIDÉ (tests)** | `browser-safety.ts` (interception de **chaque** requête, schémas `http/https` seulement, hôtes `localhost/*.local/*.internal` et IP privées/boucle/link-local/CGNAT/multicast bloqués) ; `url-safety.ts:68,122,173` ; `http-politeness.ts:12-14,41,66-70,228-230,366-394` (`robots.txt`, `HostLimiter`, `safeLookup`, backoff 429) ; tests `security.spec.ts` et `http-politeness.spec.ts` réussis | Risque résiduel documenté de **DNS rebinding** : Chromium résout lui-même, la garde DNS n’est pas contraignante au moment de la connexion |
| Extraction PDF/DOCX/TXT unifiée | **VALIDÉ (local)** | `backend/src/pdf-extraction/` partagé : `upload.service.ts:22,75` et `collection.manager.ts:20,41,290-293,546-567` utilisent `DocumentExtractorService` ; `pdf-extract.child.ts` isolé, fork à `pdf-extractor.service.ts:273-291` ; limites `30 Mo / 500 pages / 20 000 chars/page / 2 000 000 chars / 60 s / 512 Mo / concurrence 2` ; statuts `DONE|SKIPPED|FAILED` et motifs explicites (`password_protected`, `no_text_layer`, `too_large`, `corrupt`, `timeout`, `extraction_failed`) ; tests d’extraction réelle présents | Suite `pipeline-pdf.integration.spec.ts` **ignorée** (condition d’environnement) : parcours complet PDF collecté + importé → qualification non rejoué dans cette passe |
| Collecte PDF (téléchargement) | **VALIDÉ (code + tests unitaires)** | `pdf-scraper.service.ts` : signature `%PDF-`, `sanitizeFilename`, `MAX_PDF_BYTES = 30 Mo`, redirections vérifiées via `assertSafeRedirectTarget`, stockage `StorageService`/`buildDocumentKey`, extraction tolérante sans invention de texte | Suite `pdf-scraper-minio.integration.spec.ts` **ignorée** (pas de `MINIO_TEST_ENDPOINT`) : stockage MinIO réel non rejoué |
| Modèle documentaire WEB/PDF/UPLOAD | **VALIDÉ** | `schema.prisma:479-499` (`RawItem.source_type`, `source_url`, `article_url`, `file_path`, `content_raw`, `metadata`, `@@unique([project_id, hash])`) ; `metadata.pdf` alimenté par `toPdfMetadataSummary` (`collection.manager.ts:317-318`) ; `ProcessedItem` (l. 513+) lié 1-1 et optionnel ; `DocumentQualification` (l. 1093+) porte la décision | Aucune requête sur une base réelle : unicité et 1-1 prouvées par schéma + tests avec mocks, pas par volume réel |
| Collection Engine (orchestration) | **VALIDÉ** | `collection.manager.ts:129-137,140-154,202-241,278-320` : `assertProjectWrite`, budget navigateur par run, `CollectionJob` `PENDING→RUNNING`, routage RSS/API/WEB/PDF, filtres mots-clés, dédup `P2002` ciblé sur `(project_id, hash)`, provenance HTTP/BROWSER journalisée ; test `collection-manager-dedup.spec.ts` réussi | Déduplication multi-tenant réelle non rejouée sur base de production |
| Scheduler | **PARTIELLEMENT VALIDÉ** | `scheduler.service.ts:76` appelle `runCollectionPlan(..., 'SCHEDULED')` ; test `scheduler.service.spec.ts` réussi | Le scheduler **ne déclenche pas** la chaîne `processing → analyse` : aucun `processByPlan`/`processProject`/`ProcessingService` référencé depuis `collection.manager.ts` ou `scheduler.service.ts` |
| Processing → qualification | **PARTIELLEMENT VALIDÉ** | `processing.service.ts:219,260,267-268,360-372` : `SKIPPED` non qualifié, `DONE` appelle `qualifyPersistedItem` → `QualificationService.qualifyDocument(..., 'COLLECTION')` ; `ProcessingModule` importe `QualificationModule` ; `qualification.service.ts` append-only, idempotent par `config_hash` + `document_fingerprint`, verrou transactionnel | **`processing_status = DONE` ne prouve pas la qualification** : seule une ligne `DocumentQualification` avec `KEEP|REVIEW|EXCLUDE` la prouve. Processing exposé par endpoints dédiés, pas en aval automatique de la collecte |
| Arbitrages métier | **VALIDÉ (tests)** | `qualification/__tests__/13-business-arbitrations.spec.ts` et les tests de géographie/context/near-duplicate réussis : hors périmètre géographique seul → `REVIEW`, quasi-doublon `SUSPECTED` conservé → `REVIEW`, `ENGINE_VERSION = 3` | Tests unitaires/mocks, pas de lot réel |
| Outillage TypeScript | **PARTIELLEMENT VALIDÉ** | `npx tsc --noEmit` échoue sur `scripts/p7-e2e-controlled-batch.ts` (2 erreurs d’arity) ; `tsconfig.build.json` exclut `scripts` → build non affecté | Vrai défaut de typing sur un script d’E2E contrôlée : à corriger avant de s’appuyer sur ce script comme preuve de lot réel |
| UI / exposition `renderingMode` | **NON VALIDÉ** | `grep -rn renderingMode frontend/src backend/src` : occurrences backend uniquement (`collection.manager.ts:205,241`, `source-router.service.ts:52`) | Conforme à la décision « pas d’exposition avant validation backend/tests réels » ; aucune UI de réglage à ce jour |
| Lot réel WEB externe | **NON TESTÉ** | Aucune commande de collecte contre un site public externe exécutée | Nécessite autorisation et cadrage (robots, volume, User-Agent) |
| Flux complet planifié → processing → qualification → analyse | **NON TESTÉ** | Aucun enchaînement bout en bout observé ; le scheduler s’arrête à la collecte | Chaîne à câbler/valider explicitement avant transition |
| MinIO distant / base réelle / prod HTTP-TLS | **NON TESTÉ** | 4 suites ignorées, aucun accès prod, aucun secret lu | / |
| Session navigateur réelle (cookies vivants) | **NON TESTÉ** | Aucun navigateur authentifié utilisé | / |

## 3. Verdict unique

**Verdict : B — socle validé localement, transition vers traitement/analyse techniquement possible en local, mais NON autorisé en l’état pour le lot réel ni la production.**

Définition employée : **A** = prêt pour passage contrôlé au réel/prod ; **B** = solide en local et sous tests, réserves restantes avant réel/prod ; **C** = blocage fonctionnel ou de sécurité même en local.

Justification du B : l’authentification par cookies, le routeur HTTP/navigateur, la politesse HTTP/SSRF, l’extraction documentaire partagée, le modèle `RawItem` commun et l’orchestration de collecte sont prouvés par le code et par 541 tests réussis. Trois réserves empêchent le A : (1) la chaîne automatique `collecte → processing → qualification → analyse` n’est pas démontrée de bout en bout et le scheduler s’arrête à la collecte ; (2) le parcours intégration PDF complet et le stockage MinIO réel sont ignorés faute d’environnement ; (3) `tsc --noEmit` échoue sur le script de lot contrôlé (`p7-e2e-controlled-batch.ts`), et `tsc` global ne doit pas être pris comme preuve verte. Aucun élément ne justifie le C : aucun blocage fonctionnel local observé.

## 4. Ordre de traitement validé, non exécuté

`A (robots/rate-limit + tests) → F3 (DNS/redirections SSRF) → F8 (sécurité PDF) → C (arbitrage extraction PDF) → B (lot réel WEB) → D (CRAAP T-5.8) → E (Playwright fallback contrôlé)`.

Rappel des contraintes de cet ordre : Playwright reste connecteur secondaire (`RSS/Atom > API JSON publique autorisée > HTTP Axios+Cheerio > Playwright si JS réellement nécessaire`) ; ne jamais contourner CAPTCHA, authentification, paywall ou anti-bot ; `playwright@1.61.0` déjà déclaré, réutiliser le cache Chromium existant si compatible avec `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, sans double téléchargement ; `renderingMode` reste dans `CollectionPlanSource.metadata` (`AUTO|HTTP_ONLY|BROWSER`, défaut `AUTO`), sans migration Prisma et sans exposition UI avant validation backend et tests réels.

## 5. Les 8 questions finales

> Les formulations exactes du prompt initial ne sont plus présentes dans le dépôt ni dans l’historique de session consultable. Les huit questions ci-dessous sont **reconstituées depuis le périmètre de mission** (cookies, Playwright, PDF, unification WEB/PDF, complétude du Collection Engine, transition analyse, verdict/roadmap). Si l’intitulé d’origine diffère, la réponse technique reste valable mais la question doit être réalignée.

**Q1. L’authentification par cookies est-elle réellement opérationnelle, sans jetons côté navigateur ?**
Oui en local et sous tests : cookies `HttpOnly` `va_at`/`va_rt`/`va_admin`, `va_csrf` lisible pour la double soumission, corps de login sans jeton, amorçage via `/auth/me`, aucun token dans `localStorage`/`sessionStorage`. Réserve : `secure: false` sous HTTP clair `:8080`, à basculer derrière TLS. **Lot réel/prod : non testé.**

**Q2. CSRF, CORS, refresh, logout et séparation super-admin sont-ils câblés et prouvés ?**
Oui : whitelist CORS, en-tête `X-CSRF-Token`, mutation sans CSRF → 403, refresh depuis cookie, révocation + effacement au logout, priorité de `va_admin` sur les routes `/admin`. Preuve : tests dédiés réussis. **Prod : non testée.**

**Q3. Playwright est-il installé, câblé et sûr ?**
Dépendance `playwright@1.61.0` déclarée et présente dans le lockfile ; cache Chromium existant ; routeur câblé en fallback avec budget par run, garde SSRF par requête interceptée et 16 tests réussis. Ce n’est **pas** un connecteur principal. **Site public réel / compatibilité binaire exacte : non testés.**

**Q4. L’extraction PDF est-elle unifiée entre upload manuel et collecte automatique ?**
Oui : un seul module `backend/src/pdf-extraction/` consommé par `upload.service.ts` et `collection.manager.ts`, avec processus fils isolé, limites explicites et statuts `DONE|SKIPPED|FAILED` sans texte inventé. **Le parcours d’intégration complet est ignoré (`pipeline-pdf.integration.spec.ts`) et MinIO distant non testé.**

**Q5. WEB et PDF convergent-ils vers un modèle documentaire commun ?**
Oui : `RawItem` unique avec `source_type`, `content_raw`, `file_path` et `metadata.pdf`, clé `(project_id, hash)`, `ProcessedItem` 1-1 optionnel, décision dans `DocumentQualification`. **Aucune preuve sur base réelle/volume réel.**

**Q6. Le Collection Engine est-il complet avant migration vers l’analyse ?**
Oui pour la collecte : routage des quatre types de sources, filtres mots-clés, dédup ciblée, budget navigateur, journalisation `CollectionJob`, garde `orgAccess.assertProjectWrite`. **Non** pour l’enchaînement automatique vers le traitement : aucun appel à `ProcessingService` depuis la collecte ou le scheduler.

**Q7. Peut-on considérer la transition `collecte → processing → analyse` comme terminée ?**
Non. Le processing appelle bien la qualification pour les items `DONE` et les `SKIPPED` sont écartés, mais **un `ProcessedItem DONE` ne prouve pas une qualification** : seule une décision `KEEP|REVIEW|EXCLUDE` dans `DocumentQualification` la prouve. Le flux planifié s’arrête à la collecte et le flux complet n’a pas été rejoué. Réponse : **partiel, local uniquement, pas de feu vert réel**.

**Q8. Quel est le verdict et que faire avant le lot réel ?**
Verdict **B**. Ne rien corriger sans validation ; exécuter l’ordre `A → F3 → F8 → C → B → D → E`, corriger les 2 erreurs de typage du script de lot contrôlé, rejouer les suites d’intégration avec environnement dédié, puis seulement obtenir l’autorisation pour un lot WEB réel, puis la production. Conserver les arbitrages `REVIEW` (hors périmètre géographique seul, quasi-doublon `SUSPECTED` conservé, `ENGINE_VERSION = 3`) et ne pas exposer `renderingMode` dans l’UI avant validation.

## 6. Arrêt de mission

Aucune correction n’a été commencée. Ce rapport est livré en attente de validation explicite pour toute étape suivante. Le fichier non suivi `docs/PASSATION_OPENCODE_EXTRACTION_PDF_ET_QUALIFICATION.md` est intact.
