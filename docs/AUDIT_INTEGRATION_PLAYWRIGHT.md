# Audit et plan — intégration contrôlée de Playwright dans VeilleAI

Date : 2026-12-13 · Branche : `main` (7 commits locaux d'avance sur `origin/main`)
Portée : **phases 1 et 2 uniquement**. Aucune dépendance installée, aucun code
modifié, aucun schéma Prisma touché, aucune migration, aucun commit.

Sources lues : `docs/PASSATION_FREEBUFF_2026-12-13.md`,
`docs/PROMPT_FREEBUFF_LOT_REEL_PLAYWRIGHT.md`,
`backend/src/collection-engine/**`, `backend/src/common/url-safety.ts`,
`backend/src/common/security.middleware.ts`, `backend/prisma/schema.prisma`,
`frontend/src/pages/**` (configuration des sources).

---

## 1. Méthode et preuves

Audit **en lecture seule**. Chaque constat ci-dessous renvoie au fichier et à la
ligne réellement lus, pas à une supposition.

Commandes exécutées (extraits) :

| Commande | Résultat |
|---|---|
| `nproc` | 4 |
| `free -h` | 11 Gi total, 7,4 Gi utilisés, **2,2 Gi libres, 4,0 Gi disponibles** |
| `node -v` / `npm -v` | v24.18.0 / 12.0.2 |
| `du -sh backend/node_modules` | 931 Mo |
| `ls backend/node_modules/playwright*` | **absent** |
| `playwright --version` | **1.61.0** (installation Python, `~/.local/bin/playwright`) |
| `ls ~/.cache/ms-playwright` | `chromium-1228`, `chromium_headless_shell-1228`, `ffmpeg-1011` — **646 Mo déjà présents** |
| `browsers.json` du paquet Python | `chromium` révision **1228** = Chromium 149.0.7827.55 |
| `command -v google-chrome` | `/usr/bin/google-chrome` |
| `grep -ri playwright\|puppeteer src package.json` | **aucune référence** dans le backend |

**Conséquence majeure** : les binaires Chromium nécessaires existent déjà, dans
la révision exacte attendue par Playwright 1.61.0. Une installation Node de
`playwright@1.61.0` avec `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` réutiliserait ces
646 Mo sans nouveau téléchargement de navigateur (voir §8).

---

## 2. Architecture actuelle du connecteur WEB

### 2.1 Points d'entrée

| Élément | Fichier | Rôle |
|---|---|---|
| API HTTP | `collection.controller.ts` | `POST /collection-plans/:planId/run`, `POST /etl/collect/project/:id` (legacy) |
| Planificateur | `scheduler/scheduler.service.ts` | boucle **séquentielle** (`await` dans le `for`) sur les plans dus, `trigger_type = SCHEDULED` |
| Orchestrateur | `collection-engine/collection.manager.ts` (569 l.) | `runCollectionPlan()` + `startCollection()` legacy |
| Connecteurs | `connectors/rss.service.ts`, `web.service.ts`, `pdf-scraper.service.ts` | collecte |
| Filtre | `filters/keyword.filter.ts` | inclusion/exclusion par mots-clés avant stockage |
| Persistance | `RawItem` (+ `RawData` legacy) | `content_raw`, `hash`, `metadata` |

### 2.2 Flux réel

```
CollectionPlanSource (source_type: String libre, source_url)
        │
        ├─ RSS       → RssService.fetch()
        ├─ WEB       → WebService.fetch()
        ├─ PDF       → PdfScraperService.fetchPdfLinks() + downloadPdf()
        ├─ API       → CollectionManager.fetchApiSource()
        ├─ DOCUMENT / UPLOAD → ignoré (ajout manuel)
        └─ inconnu   → ignoré avec un warning
        │
   KeywordFilter (include/exclude)
        │
   RawItem.create({ content_raw, hash, metadata })
        │
   ProcessingService (prétraitement → ProcessedItem → qualification)
```

Le dispatch se fait sur une **chaîne libre** `CollectionPlanSource.source_type`
majuscule (`collection.manager.ts:176-200`), sans enum ni validation à
l'écriture. `SourceType` existe dans le schéma Prisma (`RSS|WEB|API|DOCUMENT`)
mais n'est **pas** utilisé par `CollectionPlanSource`, ni par le wizard, qui
propose en plus `PDF` et `UPLOAD` côté UI.

### 2.3 `WebService` en détail

| Aspect | Implémentation actuelle | Ligne |
|---|---|---|
| Détection de flux | heuristique `url.includes('feed'\|'rss'\|'atom')` → délègue au RSS | `web.service.ts:30` |
| SSRF URL initiale | `assertSafeUrl()` (protocole + DNS + plages privées) | `web.service.ts:36` |
| Requête page | `axios.get`, timeout 20 s, 5 redirections, 20 Mo | `41-45` |
| Redirections | `beforeRedirect` → `assertSafeRedirectHost()` | `45` |
| Extraction des liens | 9 sélecteurs CSS (`article a`, `.post a`, `h2 a`…) | `64-80` env. |
| Borne d'articles | **20 par page**, non configurable | `98` |
| Extraction du contenu | sélecteurs `article`/`main`/… puis `body`, **tronqué à 15 000 / 10 000 caractères** | `160`, `164` |
| Cadence | `sleep(500)` fixe entre deux articles | `118` |
| Concurrence | séquentielle (1 requête à la fois) | — |
| User-Agent | **chrome 120 usurpé** (`Mozilla/5.0 … Chrome/120.0.0.0`) | `18-25` |
| Erreurs | `fetch` propage, `scrapeArticleContent` par article est isolé | `47-53`, `112-116` |

### 2.4 Modèle de données

- `CollectionPlanSource` : `source_type String`, `source_label`, `source_url String?`,
  **`metadata Json?`** (`schema.prisma:319-329`).
  → un réglage `renderingMode` peut vivre dans `metadata` **sans migration**.
- `RawItem` : `content_raw String? @db.Text`, `metadata Json?`,
  `@@unique([project_id, hash])` (`schema.prisma:479-502`).
  → la provenance (`rendering: HTTP|BROWSER`, `reason`) peut être journalisée
  dans `RawItem.metadata`, également **sans migration**.

---

## 3. Contrôles existants — état factuel

| Contrôle | RSS | WEB | PDF | Verdict |
|---|---|---|---|---|
| SSRF URL initiale | oui | oui | **non** | partiel |
| SSRF redirections | oui (hôte seul) | oui (hôte seul) | **non** | partiel |
| Résolution DNS des redirections | **non** | **non** | non | **trou** |
| Timeout | 15 s + 10 s | 20 s + 10 s | 15 s / 30 s | oui |
| Taille maximale | 20 Mo | 20 Mo | **non** | partiel |
| Nombre de redirections | 3 | 5 / 3 | défaut axios | partiel |
| `robots.txt` | **non** | **non** | **non** | **absent** |
| Rate-limit par hôte | **non** | `sleep(500)` fixe | **non** | **absent** |
| User-Agent identifiable | oui (`VeilleAI/2.0`) | **non** (Chrome usurpé) | oui | incohérent |
| Tests unitaires du connecteur | **aucun** | **aucun** | **aucun** | **absent** |
| Détection « contenu insuffisant » | non | **non** | s.o. | **absent** |

Seuls tests existants dans `collection-engine/__tests__/` :
`collection-manager-dedup.spec.ts` et `deduplication.integration.spec.ts`
(déduplication, pas les connecteurs).

---

## 4. Constats d'audit (classés)

### F1 — Aucun `robots.txt` (bloquant pour un lot réel) — **Élevé**
Aucune occurrence de `robots` dans `backend/src` hors tests. `WebService` et
`RssService` fetchent n'importe quelle URL autorisée par la SSRF. Pour un
connecteur navigateur, l'absence de `robots.txt` devient un risque juridique et
opérationnel (blocage d'hôte, bannissement d'IP).

### F2 — Aucun rate-limit par hôte — **Élevé**
Un seul `sleep(500)` entre articles (`web.service.ts:118`), aucun délai entre
sources, aucun backoff sur `429`/`503`, aucune borne de pages par hôte. Une page
d'index de 20 liens déclenche 21 requêtes consécutives.

### F3 — Redirections : contrôle sans résolution DNS — **Élevé (sécurité)**
`assertSafeRedirectHost()` (`url-safety.ts:119-142`) ne compare que l'hôte
littéral et les IP littérales. Une redirection vers `https://interne.example`
dont l'enregistrement A vaut `127.0.0.1` **passe** le filtre. `beforeRedirect`
est synchrone : il ne peut pas résoudre. Risque de SSRF par redirection, et
risque identique en DNS rebinding sur l'URL initiale (TOCTOU entre
`dns.lookup` et la connexion).

### F4 — User-Agent usurpant Chrome — **Moyen**
`web.service.ts:18-25` se présente comme Chrome 120. Cela contredit
l'identification recommandée, empêche un `robots.txt` correctement ciblé
(User-agent dédié) et brouille les journaux des sites. Le connecteur RSS, lui,
s'annonce correctement (`VeilleAI/2.0`).

### F5 — Site JavaScript : échec silencieux — **Élevé (fonctionnel)**
Une SPA renvoie un shell HTML sans lien d'article : `fetch` retourne `[]` sans
erreur, `CollectionJob` enregistre `items: 0, errors: 0`. Il n'existe **aucune**
détection « HTML insuffisant » ni marqueur de rendu requis — c'est précisément
le besoin que Playwright doit couvrir.

### F6 — Aucun test des connecteurs — **Élevé**
`WebService`, `RssService` et `PdfScraperService` ne sont couverts par aucun
test. Toute modification (robots, rate-limit, Playwright) serait non vérifiée.

### F7 — Retry dupliqué et incomplet — **Moyen**
`collection.manager.ts:203-225` réimplémente le dispatch pour RSS/WEB/PDF et
**oublie API** : une source API en échec n'est jamais réessayée. Le retry WEB
relance tout le `fetch` (donc les 20 articles), pas seulement l'étape fautive.

### F8 — PDF : ni SSRF, ni taille, ni cadence — **Élevé (sécurité)**
`pdf-scraper.service.ts:22` et `:73` appellent `axios.get` **sans**
`assertSafeUrl`, sans `maxContentLength`, et `downloadPdf` écrit
`response.data` directement sur disque (`:80`). Une URL de PDF fournie par un
utilisateur peut viser le réseau interne ou remplir le disque.

### F9 — Collecte synchrone dans la requête HTTP — **Moyen**
`POST /collection-plans/:planId/run` exécute toute la collecte avant de
répondre (20 articles × (10 s + 0,5 s) possibles). Ajouter un navigateur sans
budget global allongerait encore la requête jusqu'au timeout du proxy.

### F10 — Legacy `startCollection` ignore le type — **Faible**
`collection.manager.ts:42-49` envoie **toute** `Source` à `RssService`,
quel que soit `source.type`. Dette existante, hors périmètre Playwright, mais à
ne pas reproduire dans le nouveau routeur.

### F11 — Sémantique du hash — **Faible**
`hash = sha256(titre + url)` (`web.service.ts:106-109`) : deux contenus
différents à URL stable ne sont pas dédupliqués, deux URL différentes au contenu
identique non plus. La déduplication fine est faite en aval (`processing`), donc
acceptable, mais Playwright doit produire le **même** hash pour ne pas casser
`@@unique([project_id, hash])`.

### F12 — Aucune politique de sortie réseau globale — **Moyen**
Pas de proxy, pas de liste d'hôtes autorisés, pas de plafond d'octets cumulé par
collecte. Le navigateur multipliera mécaniquement le nombre de requêtes.

---

## 5. Compatibilité avec Playwright

| Point | Impact | Traitement prévu |
|---|---|---|
| `WebService` renvoie `any[]` `{title,url,content,publishedAt,contentHash}` | **compatible** | le navigateur produit le même contrat, aucune modification de `CollectionManager` au-delà du dispatch |
| Extraction HTML par Cheerio | **réutilisable** | le HTML rendu est passé aux mêmes sélecteurs |
| `assertSafeUrl` (async, DNS) | réutilisable pour l'URL initiale | à appeler avant `page.goto` |
| `assertSafeRedirectHost` (sync, sans DNS) | **insuffisant** pour un navigateur | interception de requêtes + validation par requête |
| Absence de robots/rate-limit | **bloquant** | à implémenter avant le mode `BROWSER` |
| Collecte synchrone | **risque de timeout** | budget global + plafond de pages |
| Node 24 / ESM-CJS NestJS | compatible avec `playwright` (CommonJS) | aucune transformation |
| Machine 4 cœurs / 4 Go disponibles | **contrainte forte** | 1 navigateur, 1–2 pages, fermeture systématique |
| `metadata Json?` sur la source et sur `RawItem` | **aucune migration nécessaire** | `renderingMode` et provenance stockés en JSON |

Aucune incompatibilité bloquante de type technique : les frictions sont
l'absence de garde-fous (F1–F3, F6) et les ressources (F9, machine).

---

## 6. Architecture cible (phase 2)

### 6.1 Routeur de sources

```
CollectionPlanSource.metadata.renderingMode  (AUTO | HTTP_ONLY | BROWSER, défaut AUTO)
        │
SourceRouter
 ├─ 1. RSS / Atom            → RssService            (aucun navigateur)
 ├─ 2. API JSON autorisée    → fetchApiSource()      (aucun navigateur)
 ├─ 3. HTTP Axios + Cheerio  → WebService.fetchHttp()
 │        └─ si AUTO et contenu insuffisant et rendu JS justifié
 └─ 4. Playwright            → BrowserService.fetch() (fallback uniquement)
        │
Normalisation commune { title, url, content, publishedAt, contentHash }
        │
KeywordFilter → RawItem(metadata.provenance = { connector, rendering, reason })
        │
Processing → qualification
```

Règles de sélection :

- `renderingMode = HTTP_ONLY` : le navigateur est **interdit** pour cette source.
- `renderingMode = BROWSER` : rendu navigateur direct (source explicitement
  déclarée JS), robots/rate-limit toujours appliqués.
- `renderingMode = AUTO` (défaut) : HTTP d'abord, navigateur seulement si
  **tous** les critères suivants sont réunis :
  1. réponse HTTP 2xx ;
  2. moins de N liens d'articles exploitables (ex. `< 2`) **ou** contenu
     extrait `< 500` caractères ;
  3. présence d'indices de rendu client dans le HTML brut (`<script type="module">`,
     `__NEXT_DATA__`, `id="root"`/`app"` vide, `noscript` invitant à activer JS) ;
  4. budget navigateur de la collecte non épuisé.

Une erreur **401/403/404/429**, un CAPTCHA, un paywall ou une page de connexion
**ne déclenche jamais** le navigateur : un refus d'accès n'est pas un problème
de rendu.

### 6.2 Composants et fichiers

| Fichier | Nature | Contenu |
|---|---|---|
| `backend/src/collection-engine/connectors/source-router.service.ts` | **créé** | décision de mode, budget, provenance |
| `backend/src/collection-engine/connectors/browser.service.ts` | **créé** | cycle de vie Chromium, `page.goto`, extraction, nettoyage |
| `backend/src/collection-engine/connectors/robots.service.ts` | **créé** | fetch + cache `robots.txt`, `isAllowed(url, ua)` |
| `backend/src/collection-engine/connectors/host-rate-limiter.ts` | **créé** | délai mini + backoff par hôte, plafond de pages |
| `backend/src/collection-engine/connectors/web.service.ts` | **modifié** | extraction pure `fetchHttp()`, UA identifiable, contenu insuffisant signalé |
| `backend/src/collection-engine/connectors/rss.service.ts` | **modifié** | robots/rate-limit sur le scraping d'article |
| `backend/src/collection-engine/connectors/pdf-scraper.service.ts` | **modifié** | `assertSafeUrl`, `maxContentLength`, timeout (F8) |
| `backend/src/collection-engine/collection.manager.ts` | **modifié** | dispatch via routeur, retry unifié (F7) |
| `backend/src/collection-engine/collection-engine.module.ts` | **modifié** | providers + config |
| `backend/src/common/browser-safety.ts` | **créé** | garde SSRF par requête, liste des schémas/ports |
| `backend/src/common/url-safety.ts` | **modifié** | résolution DNS des redirections (F3) |
| `frontend/src/pages/projects/CollectionPlanDetailPage.tsx` | **modifié** | sélection `renderingMode` (facultatif, phase ultérieure) |
| `backend/prisma/schema.prisma` | **inchangé** | `metadata Json?` suffit |

### 6.3 Cycle de vie Chromium

- **Une instance par worker** (`BrowserService` singleton NestJS), lancée à la
  première utilisation, fermée en fin de collecte (`finally`) et par le hook
  `onModuleDestroy`.
- **Contexte par source**, `serviceWorkers: 'block'`, `acceptDownloads: false`,
  `javaScriptEnabled: true`, viewport minimal (1280×720), `locale: fr-FR`.
- **Maximum 1 page simultanée au départ** (2 après mesure), file d'attente
  interne ; jamais de `Promise.all` sur les pages.
- Timeouts : navigation 20 s, attente réseau `networkidle` plafonnée à 5 s,
  budget global navigateur **90 s par collecte**.
- Fermeture **systématique** : `page.close()` dans `finally`, `context.close()`,
  `browser.close()` en fin de run ; compteur de pages ouvertes/fermées exposé
  dans les logs et les tests.
- Aucune réutilisation de profil persistant, aucun cookie conservé entre
  collectes.

### 6.4 Extraction et normalisation

1. `page.goto(url, { waitUntil: 'domcontentloaded' })`, puis attente bornée
   (réseau au repos **ou** 5 s).
2. `page.content()` → même pipeline Cheerio que `WebService` (sélecteurs et
   troncature 15 000 / 10 000 caractères).
3. Si la page est un index : mêmes sélecteurs de liens, plafond
   `min(20, plafond hôte)`.
4. Si la page est un article : contenu principal, `publishedAt` repris de
   `time[datetime]`/JSON-LD si présent, sinon date de collecte.
5. `contentHash = sha256(titre + url)` — identique au connecteur HTTP pour ne
   pas dupliquer un document déjà collecté.
6. `RawItem.metadata.provenance = { connector: 'WEB', rendering: 'BROWSER', reason: 'JS_RENDER_REQUIRED' }`.

### 6.5 Journalisation

Par source : `mode` demandé, `mode` utilisé, raison du basculement, nombre de
requêtes, délai total, pages ouvertes/fermées, erreurs. Les erreurs restent
**isolées par document** : un article en échec n'interrompt pas la collecte
(comportement déjà en place, à conserver).

---

## 7. Sécurité du mode navigateur (phase 3, à valider avant code)

La SSRF actuelle ne couvre que l'URL passée à axios. Un navigateur émet des
requêtes vers : l'URL initiale, les redirections, les sous-ressources (JS, CSS,
images, polices), les `fetch`/XHR de la page, les WebSockets, les balises
`<iframe>`, et les Service Workers.

Couverture minimale exigée :

| Vecteur | Mesure |
|---|---|
| URL initiale + redirections | `assertSafeUrl` avant `goto` ; `page.on('framenavigated')` revalidé |
| **Toutes** les requêtes réseau | `context.route('**/*')` → `assertSafeUrl(request.url())` **asynchrone** (avec DNS) puis `route.abort()` si refus |
| Sous-ressources et iframes | même interception ; iframes tierces bloquées par défaut |
| Service Workers | `serviceWorkers: 'block'` (ils contournent l'interception de `page.route`) |
| Schémas non HTTP | refus de `file:`, `data:`, `blob:`, `ws:`, `wss:`, `ftp:` |
| Téléchargements | `acceptDownloads: false`, `page.on('download')` → annulation |
| Métadonnées cloud / loopback / privé | mêmes plages que `url-safety.ts` (IPv4, IPv6, mappées, link-local) |
| Taille | plafond de réponse par requête (lecture bornée) et plafond cumulé par page |
| Durée | timeout de navigation + budget global |
| DNS rebinding | validation par requête **et** fermeture du contexte entre sources ; risque résiduel documenté |

**Condition d'arrêt** : si l'interception de toutes les requêtes ne peut pas
être garantie (ex. Service Workers non blocables, redirection interne non
détectable), le mode `BROWSER` doit être **désactivé** (`renderingMode` forcé à
`HTTP_ONLY`) plutôt que livré avec un trou.

---

## 8. Dépendances, poids et impact machine (préparation phase 5)

### 8.1 Ce qui est déjà là

- Playwright **1.61.0** (Python) installé, avec Chromium révision **1228**
  (149.0.7827.55) et le *headless shell* : **646 Mo déjà sur disque**.
- Google Chrome système : `/usr/bin/google-chrome`.
- Backend : Node 24, `node_modules` = 931 Mo, lockfile présent.

### 8.2 Ce qu'une intégration Node demanderait

| Option | Paquet | Poids approximatif | Navigateur |
|---|---|---|---|
| **A (recommandée)** `playwright@1.61.0` + `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` | `playwright` + `playwright-core` | ~10–15 Mo dans `node_modules`, lockfile modifié | réutilise `~/.cache/ms-playwright/chromium-1228` |
| B `playwright-core` + `channel: 'chrome'` | `playwright-core` seul (~9 Mo) | ~9 Mo | `/usr/bin/google-chrome` (version non épinglée) |
| C Python (sous-processus) | aucune dépendance Node | 0 Mo | réutilise l'installation existante, mais ajoute un pont processus/JSON fragile |

**Impact RAM/CPU estimé** (à mesurer réellement en phase 4) :

| Scénario | RAM | CPU |
|---|---|---|
| Chromium headless, 1 page statique | ~150–250 Mo | pic court |
| 2 pages simultanées | ~300–450 Mo | 1–2 cœurs au rendu |
| Instance laissée ouverte entre collectes | +150 Mo permanents | — |
| Machine | 4,0 Go disponibles | 4 cœurs |

Conclusion : 1 page simultanée, navigateur fermé après chaque collecte, budget
90 s. Sur cette machine, 2 pages ne se justifient qu'après mesure.

### 8.3 Risques techniques

1. Timeouts de collecte (F9) aggravés par le rendu → budget global obligatoire.
2. `robots.txt` mal implémenté = pire que pas de robots (faux « autorisé »).
3. Interception réseau incomplète = SSRF navigateur (cf. §7).
4. Fuite de processus Chromium si une exception n'est pas couverte par `finally`.
5. Verrou de version : révision 1228 liée à Playwright 1.61.0 ; une montée de
   version re-téléchargerait un navigateur.
6. `contentHash` divergent entre HTTP et navigateur → doublons `RawItem`.

---

## 9. Plan de tests (phase 4, à écrire avant activation)

Fixtures **locales** (serveur HTTP de test, jamais le réseau réel) :

| # | Scénario | Attendu |
|---|---|---|
| 1 | HTML statique complet | Axios utilisé, **aucun** navigateur lancé |
| 2 | Page dont le HTML initial est vide et le contenu injecté par script | mode `AUTO` bascule, navigateur utilisé, `provenance.rendering = BROWSER` |
| 3 | Redirection 301 vers une page valide | suivie, revalidée |
| 4 | Redirection vers `127.0.0.1` / `169.254.169.254` / `[::1]` | **bloquée**, aucune requête émise |
| 5 | Sous-ressource de la page vers le réseau interne | requête **avortée**, document collecté sans elle |
| 6 | Site inaccessible (DNS/connexion) | erreur comptée, collecte poursuivie |
| 7 | Site refusant l'accès (401/403) | **pas** de bascule navigateur, erreur journalisée |
| 8 | Timeout de navigation | page fermée, budget respecté |
| 9 | Contenu > plafond (20 Mo / 15 000 car.) | tronqué ou refusé, pas de fuite mémoire |
| 10 | `robots.txt` interdisant l'URL | refus avant toute requête, log explicite |
| 11 | `robots.txt` indisponible (500/timeout) | comportement prudent documenté |
| 12 | 429 puis 200 | backoff, pas de rafale |
| 13 | Concurrence : 5 sources navigateur | jamais plus de 1–2 pages simultanées |
| 14 | Fermeture : après collecte et après exception | `browser.process()` terminé, pages = 0 |
| 15 | Comparaison HTTP vs BROWSER sur la même fixture | même titre, même URL, **même hash** |
| 16 | `renderingMode = HTTP_ONLY` sur page JS | aucun navigateur, `items: 0` explicite |

Petit lot public autorisé (phase B, après A) : 3 à 5 sources hétérogènes, 1–2
pages à la fois, `robots.txt` respecté, aucun contournement de CAPTCHA, de
paywall ou d'authentification.

---

## 10. Ce qui est demandé maintenant

Décisions à prendre avant toute installation ou modification :

1. **Dépendance** : option A (`playwright@1.61.0`, réutilise les 646 Mo déjà
   présents, `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`) ou option B
   (`playwright-core` + Chrome système) ?
2. **Ordre de livraison** : A (robots + rate-limit + tests connecteurs) →
   F8 (SSRF PDF) → C (arbitrage PDF) → B (lot réel) → D (CRAAP) → E
   (navigateur). Le navigateur reste **bloqué** tant que A et F3 ne sont pas
   livrés.
3. **`renderingMode`** : stockage en `metadata` JSON (recommandé, zéro
   migration) ou colonne dédiée (migration à autoriser) ?
4. **Périmètre UI** : exposer `renderingMode` dès la première livraison ou
   seulement après validation du backend ?

Aucune de ces étapes n'a été exécutée : pas de dépendance installée, pas de
code écrit, pas de schéma modifié, pas de migration, pas de commit, pas de
push, `backend/.env` et `JWT_SECRET` intacts.
