# CH-1A — Audit initial des connecteurs natifs de collecte

> **Date** : 2026-12-28 · **Base** : `main` @ `dda57ed` (merge PR #10) · **Phase** : 1–2 (audit lecture seule + plan)
> **Statut** : corrections P0+P1+P2 implémentées et vérifiées sur la branche `fix/ch1a-connecteurs-natifs` (autorisation explicite de l’utilisateur). Voir § « Corrections livrées » ci-dessous.
> **Méthode** : lecture du code réel, exécution des tests connecteurs existants avec la commande officielle du projet.

## Verdict intermédiaire

Les connecteurs RSS, Web HTTP, Playwright, PDF et API **existent et sont fonctionnels**. La synchronisation incrémentale ETag/Last-Modified, la pagination API PAGE/OFFSET/CURSOR, la découverte sitemap, le routage HTTP→navigateur et les protections SSRF/robots/429 sont implémentés et couverts par des tests locaux reproductibles. Les tests ciblés exécutés le 2026-12-28 donnent **85/85 verts** (69 RSS/Web/API/sync/manager + 16 navigateur).

CH-1A ne peut pas encore être déclaré « terminé » au sens du brief : trois lacunes démontrées subsistent — **détection de contenu modifié à URL constante**, **exposition front des paramètres avancés** (`renderingMode`, `api_pagination`) et **fixtures React/Vue nommées** distinctes. Aucune n’exige une réécriture.

## Résultats d’exécution réels

Commande officielle (`backend/package.json` : `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`), Node 24 :

| Suite | Résultat |
|---|---|
| `rss.service.spec.ts`, `rss-lot2.spec.ts`, `sync-state.spec.ts`, `web-sitemap-lot2.spec.ts`, `http-politeness.spec.ts`, `collection-manager-lot2.spec.ts` | **6 suites, 69 tests, 69 réussis** |
| `browser-connector.spec.ts` (Chromium réel + serveur de fixtures local) | **1 suite, 16 tests, 16 réussis** (48,7 s) |
| `pdf-scraper-minio.integration.spec.ts` | non exécutée dans cet audit (exige MinIO) ; la sécurité PDF est couverte par `http-politeness.spec.ts` (4 tests verts inclus ci-dessus) |

Limite d’environnement constatée : lancer `npx jest` directement échoue (`Cannot use import statement outside a module` sur `@nestjs/common`). Ce n’est pas un défaut du code : le projet impose `npm test` (ESM). À documenter pour éviter les faux diagnostics.

## Tableau fonctionnalité / état / fichiers / tests / lacunes

| Fonctionnalité | État | Fichiers concernés | Tests existants | Lacunes |
|---|---|---|---|---|
| RSS 2.0 / Atom, titre/URL/auteur/date/contenu | Opérationnel | `connectors/rss.service.ts` (`rss-parser`, `content:encoded`, dates normalisées) | `rss.service.spec.ts`, `rss-lot2.spec.ts` | Atom/malformé non couverts par fixture dédiée |
| RSS incrémental ETag/Last-Modified + 304 | Opérationnel | `rss.service.ts:fetchWithState`, `sync-state.ts` | `rss-lot2.spec.ts` (200/304/erreur), manager Lot 2 | Chemin sans validateur via `parseURL` sans `maxContentLength` explicite |
| RSS 429 / Retry-After, robots, cadence | Opérationnel | `common/http-politeness.ts` (`PoliteHttp.run`) | `http-politeness.spec.ts` | — |
| Web HTTP statique, liens, dates | Opérationnel | `connectors/web.service.ts`, `html-extract.ts` | `web-sitemap-lot2.spec.ts`, navigateur n°1/12 | `extractRichMetadata` (canonical, auteur, langue) existe mais n’est pas consommé par le connecteur Web |
| Web : sitemap + index, robots Sitemap | Opérationnel | `web.service.ts:discoverViaSitemap`, `html-extract.ts` | `web-sitemap-lot2.spec.ts` (3 cas + 304) | Découverte seulement si index vide (choix assumé) |
| Playwright AUTO / HTTP_ONLY / BROWSER | Opérationnel | `source-router.service.ts`, `browser.service.ts` | `browser-connector.spec.ts` n°1,2,13,14 | `renderingMode` non exposé en UI (limite connue doc Playwright §7.7) |
| SPA, scroll infini, virtualisation, pagination dynamique, lazy (2 s) | Opérationnel sur fixtures locales | `browser.service.ts` (`scrollAndCollect`, `goToNextIndexPage`) | navigateur n°2–6 | Pas de fixtures nommées React/Vue ; équivalent fonctionnel couvert |
| Chromium indisponible / timeout / budget / concurrence | Opérationnel | `browser.service.ts:getBrowser`, `withPage` | navigateur n°7,8,11,16 | Échec de lancement non testé par injection |
| PDF liens, signature, taille, stockage MinIO/local | Opérationnel | `pdf-scraper.service.ts`, `storage/` | `http-politeness.spec.ts` (sécurité), MinIO integration (non exécutée ici) | — |
| PDF extraction texte/OCR, pages, provenance | Opérationnel | `pdf-extraction/document-extractor.service.ts`, OCR `pdftoppm`+`tesseract` | suites `pdf-extraction/` et `processing-pdf` (hors exécution de cet audit) | Dépend des binaires système en production |
| API GET, mapping, pagination PAGE/OFFSET/CURSOR/NONE | Opérationnel | `collection.manager.ts:fetchApiSourcePaginated`, `api-pagination.ts` | `sync-state.spec.ts` (config/URLs), manager Lot 2 (PAGE, reprise, échec) | Méthode non whitelistée (`meta.api_method` libre), XML non supporté, `api_pagination` non exposé en UI |
| API auth/headers, masquage secrets | Opérationnel | manager (`Authorization Bearer`), `collection-plans` (redaction) | `api-key-redaction.spec.ts`, `security.spec.ts` | Headers personnalisés bruts possibles : valider les noms sensibles |
| Synchronisation / reprise / relance ciblée | Opérationnel | `sync-state.ts`, manager (`PARTIAL`, retry ciblé) | manager Lot 2/Lot 3 (12 tests) | — |
| Sécurité SSRF, DNS rebinding, redirections | Opérationnel (rebinding navigateur résiduel documenté) | `url-safety.ts`, `http-politeness.ts:safeLookup`, `browser-safety.ts`, `browser.service.ts:installSafety/resolveRedirects` | `http-politeness.spec.ts`, navigateur n°9,10,15 | Rebinding Chromium atténué, non éliminé |
| Déduplication stable + provenance pipeline | Opérationnel | manager (hash scopé source, `canonical_url`, `content_sha256`, provenance) | `collection-manager-dedup.spec.ts`, dédup intégration | **Contenu modifié à titre+URL constants = doublon silencieux** (voir P0) |
| UI configuration sources/plans | Partiel | `CollectionPlanDetailPage.tsx`, wizard | — | Affiche `sync_state` ; n’expose ni `renderingMode` ni `api_pagination` |

## Anomalie démontrée P0 — contenu modifié non détecté

Le brief (§4) exige : « Ne pas considérer un flux comme inchangé uniquement parce que son GUID est identique si son contenu a réellement changé. »

Or l’empreinte de déduplication RSS/Web/navigateur vaut `sha256(titre + url)` (`rss.service.ts:168`, `html-extract.ts:44`, `pdf-scraper.service.ts:108`). Le manager calcule bien un `content_sha256` du texte et le stocke en métadonnée, mais la clé unique reste le hash titre+URL scopé source : un article corrigé à URL constante produit le même hash, est compté **doublon** et son nouveau contenu n’est jamais persisté. Il n’existe pas de chemin « version mise à jour ».

Correction recommandée (sans migration si possible) : lorsque le hash scopé existe déjà, comparer le `content_sha256` stocké au nouveau ; si différent, mettre à jour le `RawItem` existant (contenu, dates, métadonnées) en conservant l’identifiant et la provenance d’origine, et journaliser `updated` distinctement de `duplicates`. Test à ajouter : même GUID/URL, contenu modifié → 1 mise à jour, 0 doublon, historique préservé.

## Plan de correction priorisé (en attente d’autorisation)

### P0 — fiabilité des données
1. Détection de contenu modifié à URL/GUID constants (comparaison `content_sha256`, mise à jour du `RawItem`, compteur dédié) + tests RSS/Web/API.
2. Borner le chemin RSS sans validateur : appliquer `maxContentLength` et les agents sûrs aussi à `parseURL` (ou basculer vers le chemin conditionnel systématique) + test flux volumineux.

### P1 — conformité brief et exploitabilité
3. Whitelist des méthodes API (`GET`, `HEAD`, `POST` justifié) et validation des headers personnalisés ; documenter l’absence XML comme limite explicite plutôt que l’ajouter.
4. Consommer `extractRichMetadata` dans le connecteur Web (canonical, auteur, langue, description) ou retirer la fonction morte ; test fixture canonical.
5. Exposer en UI, en paramètres avancés administrateur uniquement : `renderingMode` (AUTO/HTTP_ONLY/BROWSER) et `api_pagination` (mode + bornes), avec affichage de la provenance HTTP/BROWSER déjà stockée.

### P2 — couverture et documentation
6. Fixtures nommées React/Vue (le comportement est déjà prouvé par les fixtures SPA génériques ; simple renommage/ajout pour traçabilité du brief §6) + test « Chromium ne démarre pas » par injection d’échec de lancement.
7. Fixture Atom et flux mal formé/volumineux pour RSS.
8. Mettre à jour `docs/COLLECTE_TRAITEMENT.md` (section connecteurs : contenu modifié, méthodes API, limites) et `docs/INTEGRATION_PLAYWRIGHT.md` (date, §7.7 si UI livrée) — uniquement après vérification du code corrigé. `docs/ETAT_AVANCEMENT_VEILLEAI.md` et `.env` : inchangés sans autorisation.

## Hors périmètre confirmé

Aucun travail CH-1B (Feedly/n8n/webhooks), CH-1C (MCP) ou Hexabot. Aucune modification CRAAP V1, formules/pondérations, P×I, permissions multi-tenant ou schéma Prisma. Le catalogue `external-sources.service.ts` reste une documentation vérifiée (Google Alerts via RSS, pas d’API Trends), pas un connecteur supplémentaire.


## Corrections livrées (CH-1A, branche `fix/ch1a-connecteurs-natifs`)

Vérifié le 2026-12-28 : suite ciblée **107/107 verte** (9 suites, dont navigateur
**20/20** Chromium réel + fixtures locales), `tsc --noEmit` backend et frontend OK.

- **P0 contenu modifié** : comparaison `content_sha256` à hash scopé constant ; mise à jour
  du `RawItem` avec métadonnées **fusionnées** (provenance/historique conservés,
  `content_updated_at`, `previous_content_sha256`, `previous_collection_job_id`) ;
  compteur `updated` propagé dans les logs du job (global + par source), la réponse du run
  et le replay idempotent. Même contenu → doublon réel sans réécriture. Tests manager dédiés.
- **P0 RSS borné** : le chemin sans validateur télécharge via axios borné
  (`MAX_DOWNLOAD_BYTES`, agents sûrs, redirections revalidées) avant parsing ; une panne
  lève une erreur explicite. Tests Atom, flux malformé et configuration réseau bornée.
- **P1 API** : whitelist de méthodes GET/HEAD/POST (autre valeur → GET) ; headers filtrés
  (token RFC 7230, sans CRLF, headers de transport refusés). Test dédié.
- **P1 Web** : `extractRichMetadata` consommé en une requête par article
  (canonical/auteur/éditeur/langue/description/type) ; contrat `RawCollectItem` enrichi.
- **P1 UI** : paramètres avancés administrateur (masqués par défaut) — `renderingMode`
  WEB et `api_pagination` API ; `collection-plans.service` conserve `api_pagination`.
- **P2 navigateur** : fixtures nommées React/Vue, page vide, échec de lancement Chromium
  déterministe (20/20).

Aucune migration, aucun changement CRAAP V1 / pondérations / P×I, aucune modification de
`.env` ni de `docs/ETAT_AVANCEMENT_VEILLEAI.md`. Hors périmètre inchangé : CH-1B, CH-1C, Hexabot.
