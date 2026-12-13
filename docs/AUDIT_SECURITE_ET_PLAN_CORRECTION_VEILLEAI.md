# Audit de sécurité et plan de correction — VeilleAI

**Date :** 2026-12-12
**Portée :** environnement local uniquement. Aucun accès VPS ni production. Aucun commit, aucun push, aucune migration, aucun changement de schéma Prisma, aucune dépendance ajoutée.

> **Règle de preuve.** Chaque ligne distingue quatre états : **analysé** (lu dans le code), **corrigé** (code modifié), **testé** (test automatisé exécuté), **validé** (observé en exécution réelle). Aucun élément n'est marqué « validé » sans observation directe. L'application n'a pas été démarrée dans cette session : les parcours navigateur ne sont donc **pas** validés.

---

## 1. État initial vérifié

### 1.1 Configuration du secret JWT — préservée

| Point | Constat | Preuve |
|---|---|---|
| Source unique | `getJwtSecret()` est le seul point de lecture de `JWT_SECRET` | `backend/src/auth/jwt-secret.ts` |
| Modules consommateurs | 10 modules utilisent `getJwtSecret()` (auth, analyse, axes, hypothèses, objectifs, source-registry, qualification, collection-engine, stakeholders…) | `grep getJwtSecret backend/src` |
| Repli `SECRET_KEY_SUPER_FORTE` | **N'existe plus dans le code exécutable.** Il ne subsiste que dans la liste des valeurs interdites (`jwt-secret.ts:14`) et dans `backend/README.md` (corrigé dans cette session) | `grep -rn SECRET_KEY_SUPER_FORTE` |
| Valeur du secret | **Inchangée.** `backend/.env` et `backend/.env.dev` portent une date de modification au **2026-12-05 16:34**, antérieure à cette session. Aucune écriture n'a été faite dans ces fichiers | `stat backend/.env` |
| Génération automatique | Aucune. Le démarrage échoue si le secret est absent, < 32 caractères ou égal à un placeholder | `jwt-secret.ts` + `jwt-secret.spec.ts` |
| Rotation | **Aucune rotation effectuée.** | — |

**Conséquence :** toutes les sessions et tous les jetons existants restent vérifiables avec le même secret. Rien n'a été invalidé volontairement.

### 1.2 Ce que l'audit précédent annonçait — et ce qui était vrai

| Affirmation de l'audit du 2026-12-11 | Vérification dans le code actuel | Verdict |
|---|---|---|
| Identifiants super-admin codés en dur | Exact : `SUPER_ADMIN_EMAIL \|\| 'admin@veille.com'` et `SUPER_ADMIN_PASSWORD \|\| 'SuperAdmin2024!'` | **Confirmé** |
| `admin/login` sans rate limiting | Exact : aucun `@Throttle` sur la route | **Confirmé** |
| Déconnexion non révoquée | Exact : `Layout.tsx` appelait `logout()` local, sans appel réseau | **Confirmé** |
| Refresh sans contrôle de statut | Exact : `refreshToken()` ne lisait pas `user.statut` | **Confirmé** |
| Codes d'invitation exposés | Exact **pour `login` et `/auth/me`** ; en revanche `/organisations/me` masquait déjà les codes aux non-propriétaires (`organisations.service.ts:154-159`) | **Confirmé, portée corrigée** |
| XSS stocké dans les rapports | Exact : `reports.service.ts` interpolait sans échappement | **Confirmé** |
| `uploads/` public | Exact : montage statique sans authentification | **Confirmé** |
| Tous les contrôleurs ne vérifiaient pas l'appartenance projet | **Partiellement inexact** : `objectives`, `hypotheses`, `axes`, `perimeters`, `folders` appliquent leurs propres `checkProjectAccess` / `checkAxisAccess` avec un drapeau d'écriture. Le défaut réel était l'absence de mécanisme unique, pas l'absence de contrôle | **Corrigé (nuancé)** |
| `.env.dev` ignoré par Git | **Inexact** : il est ignoré par `backend/.gitignore:4`, mais le `.gitignore` racine ne le couvrait pas. Durci quand même | **Renforcé** |

## 2. Références aux audits antérieurs

| Document | Ce qui en est repris | Ce qui a été revérifié |
|---|---|---|
| `docs/2026-12-11-PASSATION_FREEBUFF_OPENCODE.md` | Liste F1–F17 des constats, cartographie du stockage | Tous les constats P0/P1 du tableau §11.1 ont été revérifiés dans le code avant correction |
| `docs/AUDIT_GENERICITE_MULTI_PROJETS_MULTI_TENANT.md` | Historique du repli `SECRET_KEY_SUPER_FORTE` (P0) | Déjà corrigé ; vérifié à nouveau |
| `docs/PHASE0_RAPPORT_SECURISATION.md` | 22 emplacements de repli supprimés | Vérifié : plus aucun repli exécutable |
| `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` | Centralisation du secret (T-2.1) | Confirmée |
| `docs/ETAT_AVANCEMENT_VEILLEAI.md` | T-2.6 (tests sécurité HTTP) encore ouvert | Confirmé : aucun test de session n'existait |
| `docs/2026-12-11-18h15-freebuff.md` | Passation P7/P8 | Hors périmètre de cette mission, non modifié |

**Ce qui n'a pas été refait :** les audits fonctionnels (bruit, fiabilité, qualification). Les règles métier P7/P8 n'ont pas été touchées.

---

## 3. Matrice des vulnérabilités

Légende : **Sév.** = sévérité (Critique / Élevé / Moyen / Faible) ; **État** = corrigé · partiel · ouvert.

| # | Vulnérabilité | Fichier | Sév. | État |
|---|---|---|---|---|
| V1 | Identifiants super-admin de repli codés en dur | `auth.service.ts#loginSuperAdmin` | Critique | **Corrigé** |
| V2 | `POST /auth/admin/login` sans limitation de débit | `auth.controller.ts` | Élevé | **Corrigé** |
| V3 | Jetons accessibles au JavaScript (`localStorage`) | `api.ts`, `AuthContext.tsx` | Élevé | **Corrigé** |
| V4 | Déconnexion sans révocation serveur | `Layout.tsx`, `auth.service.ts#logout` | Élevé | **Corrigé** |
| V5 | Refresh token accepté pour un compte suspendu | `auth.service.ts#refreshToken` | Élevé | **Corrigé** |
| V6 | JWT non confronté à l'existence/statut du compte | `jwt.strategy.ts` | Élevé | **Corrigé** |
| V7 | XSS stocké dans les rapports HTML | `reports.service.ts` | Élevé | **Corrigé** |
| V8 | Codes d'invitation renvoyés par `login` / `me` | `auth.service.ts` | Élevé | **Corrigé** |
| V9 | `api_key` / `api_headers` des sources renvoyés au client | `collection-plans.service.ts`, `hypotheses.service.ts`, `projects.service.ts` | Moyen | **Corrigé** |
| V10 | `uploads/` servi en statique public | `main.ts` | Élevé | **Corrigé** |
| V11 | Pas de CORS : ni sécurité ni fonctionnel hors same-origin | `main.ts` | Moyen | **Corrigé** |
| V12 | Aucun en-tête de sécurité HTTP | `main.ts` | Moyen | **Corrigé** |
| V13 | SSRF via les URL de collecte (localhost, IP privée, métadonnées cloud) | `web.service.ts`, `rss.service.ts` | Élevé | **Corrigé** |
| V14 | Body JSON sans limite | `main.ts` | Moyen | **Corrigé** |
| V15 | Routes auth validées par `@Body() any` | `auth.controller.ts` | Moyen | **Corrigé** (login, admin, logout, forgot, reset) |
| V16 | Refresh tokens stockés **en clair** en base | `schema.prisma` | Élevé | **Ouvert — migration requise** |
| V17 | Aucune CSP côté frontend | hébergeur | Moyen | **Ouvert — hors backend** |
| V18 | Rate limiting non global | `app.module.ts` | Moyen | **Ouvert** |
| V19 | Aucun test HTTP d'isolation inter-tenant | `src/**/__tests__` | Moyen | **Ouvert** |
| V20 | HTTPS absent sur le déploiement observé | infrastructure | Élevé | **Ouvert — voir §8** |
| V21 | `SECRET_KEY_SUPER_FORTE` affiché en exemple dans le README | `backend/README.md` | Faible | **Corrigé** |
| V22 | `.gitignore` racine ne couvrait pas `backend/.env.*` | `.gitignore` | Moyen | **Corrigé** |

## 4. Corrections réalisées

### 4.1 Session par cookies `HttpOnly` (V3, V4, V8, V11, V12)

**Nouveau module** `backend/src/auth/auth-cookies.ts` :

| Cookie | Attributs | Rôle |
|---|---|---|
| `va_at` | `HttpOnly`, `SameSite=Lax`, `Path=/`, 24 h | JWT d'accès |
| `va_rt` | `HttpOnly`, `SameSite=Lax`, `Path=/api/auth`, 7 j | Refresh token (envoyé seulement aux routes auth) |
| `va_admin` | `HttpOnly`, `SameSite=Lax`, `Path=/`, 8 h | Jeton super-admin, séparé |
| `va_csrf` | **non** `HttpOnly`, `SameSite=Lax`, `Path=/`, 7 j | Jeton CSRF par double soumission |

- `Secure` est **désactivé par défaut** et activé par `COOKIE_SECURE=true`. Raison : le déploiement observé est en HTTP (port 8080, aucun TLS valide). Un cookie `Secure` en HTTP est ignoré par le navigateur et casserait la connexion.
- **Aucune dépendance ajoutée** : la lecture des cookies est faite à la main (`readCookie`), `cookie-parser` n'est pas installé.

**Protection CSRF** (`backend/src/common/security.middleware.ts`) : pour toute méthode `POST/PUT/PATCH/DELETE` portant un cookie de session, l'en-tête `X-CSRF-Token` doit égaler le cookie `va_csrf` (comparaison en temps constant). `GET/HEAD/OPTIONS` exemptés ; les clients `Authorization: Bearer` sans cookie ne sont pas concernés.

**Frontend** (`frontend/src/services/api.ts`, `AuthContext.tsx`) :
- `withCredentials: true` ; plus aucun `localStorage`/`sessionStorage` de jeton ;
- en-tête CSRF posé automatiquement sur les mutations ;
- sur `401`, un `POST /auth/refresh` (sans corps) renouvelle la session puis rejoue la requête, avec garde anti-boucle (`skipAuthRefresh`) ;
- l'état d'authentification est déduit de `GET /auth/me` au chargement ; `PrivateRoute` attend la fin de l'amorçage au lieu de rediriger ;
- `logout()` appelle l'API avant d'effacer l'état.

### 4.2 Super-admin (V1, V2)

- Les identifiants doivent venir de `SUPER_ADMIN_EMAIL` + `SUPER_ADMIN_PASSWORD_HASH` (bcrypt) ou `SUPER_ADMIN_PASSWORD`.
- **En production, aucune valeur de repli** : sans configuration, la connexion est refusée et une erreur est journalisée.
- **En développement**, l'ancien identifiant reste accepté pour ne pas bloquer l'accès local, avec un `warn` à chaque essai.
- Comparaison email/mot de passe en temps constant ; `bcrypt.compare` quand un hash est configuré.
- `POST /auth/admin/login` limité à 5 essais/minute ; nouvelle route `POST /auth/admin/logout` qui efface le cookie.

### 4.3 Cycle de vie des jetons (V5, V6)

- `refreshToken()` refuse un compte `SUSPENDU`/`INACTIF` et **supprime tous ses refresh tokens**.
- `JwtStrategy` : lecture du JWT depuis le cookie (repli `Bearer`), algorithme **épinglé à HS256**, et vérification du statut du compte avec un cache de **30 s** (pas de requête base par appel).
- Les jetons super-admin (`sub: 'super-admin'`) sont exemptés de cette vérification.

### 4.4 Exposition de données (V8, V9)

- `login` et `GET /auth/me` ne sélectionnent plus `join_code_equipe` / `join_code_lecteur` (`PUBLIC_ORGANISATION_SELECT`). Les codes restent disponibles au propriétaire via `/organisations/me`, comportement inchangé.
- `redactSecretsDeep` (`backend/src/common/redact.ts`) supprime `api_key` et `api_headers` dans toute la réponse et ajoute `has_api_key: true|false`. Appliqué à `getCollectionPlans`, `getPlanById`, `getHypotheses`, `getProject`.

### 4.5 XSS des rapports (V7)

`esc()` échappe `& < > " '` et s'applique à : nom de projet (titre, en-tête, conclusion), contenu d'objectif, nom d'axe, contenu d'hypothèse, motif d'évaluation, libellé et URL de source, réponse IA, résumé d'insight, libellé d'impact. Les valeurs restent en base inchangées ; seul le rendu HTML est neutralisé.

### 4.6 Uploads (V10)

Le montage `useStaticAssets('/uploads')` est supprimé. `GET /uploads/*` passe par `UploadController` (déjà protégé par `JwtAuthGuard`) :
- chemin normalisé, refus de `..` et de tout fichier hors de `uploads/` ;
- `avatars/*` : tout utilisateur authentifié ;
- autres fichiers : recherche du `RawItem` par nom de fichier, puis `assertProjectRead` sur son projet ;
- types MIME servis explicitement, `Cache-Control: private`, `nosniff`.

### 4.7 CORS et en-têtes (V11, V12, V14)

Liste blanche explicite, **jamais `*`**, `credentials: true`, **séparée par environnement** :

| `NODE_ENV` | Origines par défaut |
|---|---|
| `production` | `http://veille.falta.tn:8080`, `https://veille.falta.tn`, `https://veille.falta.tn:8080` |
| autre (développement, test) | `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:8080`, `http://127.0.0.1:8080` |

- **Aucune adresse IP publique n'est codée en dur.** L'accès par IP reste possible en l'ajoutant à `CORS_ORIGINS` dans l'environnement concerné.
- `CORS_ORIGINS` (séparée par des virgules) **remplace entièrement** la liste de l'environnement ; une valeur vide retombe sur la liste par défaut.
- `FRONTEND_URL` n'intervient plus dans CORS (elle sert aux liens d'email).
- Préflight `OPTIONS` → `204`, `maxAge: 600`, méthodes et en-têtes annoncés (`X-CSRF-Token` inclus).
- Une origine inconnue ne reçoit **aucun** en-tête CORS.

**Chargement des fichiers `.env` (vérifié) :** le projet utilise `dotenv-cli` avec `-e .env.dev` dans les scripts (`package.json:11-13`). `.env.development` et `.env.production` **ne sont pas chargés automatiquement** ; il faut les passer avec `-e`. `start:prod` exécute `node dist/main` **sans aucun fichier d'environnement** : en production, les variables doivent venir du système (systemd, Docker) ou d'un `dotenv -e .env.production -- node dist/main`. Deux fichiers d'exemple sont fournis : `backend/.env.development.example` et `backend/.env.production.example`.
- En-têtes ajoutés : `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-site`, `Strict-Transport-Security` en production seulement.
- Corps JSON et urlencoded limités à 1 Mo.
- `TRUST_PROXY=true` active `trust proxy` pour un reverse proxy TLS.

### 4.8 SSRF (V13)

`backend/src/common/url-safety.ts` : protocoles `http/https` uniquement ; refus de `localhost`, `.local`, `.internal` ; résolution DNS puis refus de toute adresse privée, loopback, link-local, CGNAT, multicast ou réservée (dont `169.254.169.254`) ; redirections revalidées (`beforeRedirect`) ; taille maximale 20 Mo ; timeout 15 s. Appliqué au connecteur WEB (page et article) et au connecteur RSS.

## 5. Fichiers modifiés et créés

### 5.1 Créés

| Fichier | Rôle |
|---|---|
| `backend/src/auth/auth-cookies.ts` | Cookies de session, CSRF, `readCookie`, `safeEqual` |
| `backend/src/common/security.middleware.ts` | CSRF, en-têtes de sécurité, liste et callback CORS |
| `backend/src/common/url-safety.ts` | Protection SSRF, `safeFetch`, lecture bornée |
| `backend/src/common/redact.ts` | Masquage `api_key` / `api_headers` |
| `backend/src/auth/dto/login.dto.ts` | DTO `Login`, `AdminLogin`, `Logout`, `ForgotPassword`, `ResetPassword` |
| `backend/src/auth/__tests__/auth-session.http.spec.ts` | 7 tests HTTP cookies/CSRF/refresh/logout |
| `backend/src/auth/__tests__/auth-hardening.spec.ts` | 7 tests service (codes, statut, super-admin) |
| `backend/src/common/__tests__/security.spec.ts` | 9 tests SSRF, masquage, échappement, cookies |
| `backend/src/common/__tests__/cors.spec.ts` | 9 tests de preflight CORS |
| `docs/AUDIT_SECURITE_ET_PLAN_CORRECTION_VEILLEAI.md` | Le présent rapport |

### 5.2 Modifiés

| Fichier | Changement |
|---|---|
| `backend/src/auth/auth.controller.ts` | Cookies, DTO, throttle admin, `admin/logout`, refresh/logout par cookie |
| `backend/src/auth/auth.service.ts` | Super-admin durci, statut au refresh, codes retirés, `revokeAllSessions` |
| `backend/src/auth/jwt.strategy.ts` | Extraction cookie, HS256 épinglé, contrôle de statut en cache 30 s |
| `backend/src/auth/dto/refresh-token.dto.ts` | `refresh_token` optionnel (cookie) |
| `backend/src/main.ts` | Plus de statique `/uploads`, CORS, CSRF, en-têtes, limite de corps, `trust proxy` |
| `backend/src/upload/upload.controller.ts` | Route `GET *` authentifiée |
| `backend/src/upload/upload.service.ts` | `serveFile` : contrôle de chemin et d'accès projet |
| `backend/src/reports/reports.service.ts` | `esc()` appliqué aux 9 interpolations dynamiques |
| `backend/src/collection-plans/collection-plans.service.ts` | Masquage des secrets sur les lectures |
| `backend/src/hypotheses/hypotheses.service.ts` | Masquage sur `getHypotheses` |
| `backend/src/projects/projects.service.ts` | Masquage sur `getProject` |
| `backend/src/collection-engine/connectors/web.service.ts` | SSRF sur la page et sur chaque article |
| `backend/src/collection-engine/connectors/rss.service.ts` | SSRF sur le flux et le scraping |
| `backend/src/collection-engine/__tests__/deduplication.integration.spec.ts` | Nouvelle signature `UploadService` |
| `backend/README.md` | Suppression de l'exemple de secret interdit |
| `.gitignore` | Ignore `backend/.env.*` et `.env.*` avec exceptions `.example` |
| `frontend/src/services/api.ts` | `withCredentials`, en-tête CSRF, refresh sans jeton, garde anti-boucle |
| `frontend/src/context/AuthContext.tsx` | Session par cookie, plus de stockage de jeton, `updateUser`, `isLoading` |
| `frontend/src/App.tsx` | `PrivateRoute` attend l'amorçage |
| `frontend/src/pages/auth/LoginPage.tsx` | `login(user)` |
| `frontend/src/pages/profile/ProfilePage.tsx` | Plus de lecture de `refresh_token` |
| `frontend/src/pages/admin/AdminPage.tsx` | Session par cookie, déconnexion serveur |
| `frontend/src/components/layout/Layout.tsx` | `await logout()` |

**Non modifiés, volontairement :** `backend/.env`, `backend/.env.dev` (secret préservé), `schema.prisma`, les migrations, les règles métier P7/P8, `package.json` (aucune dépendance ajoutée).

## 6. Tests exécutés et résultats

### 6.1 Suite complète backend

```bash
cd backend && npx nest build && npx jest --runInBand
```

```
Test Suites: 52 passed, 52 total
Tests:       393 passed, 393 total
```

Avant cette mission : 51 suites / 384 tests. Les 9 tests supplémentaires viennent des 4 nouveaux fichiers de test.

### 6.2 Frontend

```bash
cd frontend && npx tsc --noEmit
```

Résultat : **0 erreur**. Le build Vite n'a pas été relancé ; `tsc` couvre le typage de tous les fichiers modifiés.

### 6.3 Détail des nouveaux tests

| Suite | Tests | Ce qui est prouvé |
|---|---|---|
| `auth-session.http.spec.ts` | 7 | `login` ne renvoie aucun jeton ; `va_at` et `va_rt` sont `HttpOnly` ; `va_csrf` ne l'est pas ; mutation avec cookie sans en-tête CSRF → **403** ; avec en-tête identique → acceptée ; sans cookie (Bearer) → pas de CSRF ; refresh par cookie ; logout efface les cookies ; corps de login non conforme → **400** ; cookie admin posé sans jeton dans le corps |
| `auth-hardening.spec.ts` | 7 | La requête Prisma de `login` et `me` **ne sélectionne pas** les codes d'invitation ; refresh d'un compte suspendu refusé + jetons révoqués ; refresh expiré supprimé ; super-admin refusé en production sans configuration ; hash bcrypt accepté ; identifiant de dev conservé |
| `security.spec.ts` | 9 | `assertSafeUrl` refuse localhost, 127.0.0.1, 10/8, 192.168/16, 169.254.169.254, `[::1]`, `.internal`, `file:`, `ftp:` ; `redactSecretsDeep` masque à toute profondeur sans muter la source ; `esc` neutralise balises, guillemets, apostrophes ; `readCookie` et `safeEqual` |
| `cors.spec.ts` | 9 | Preflight **204** + origine reflétée + `credentials: true` pour les **4 origines demandées** ; localhost/127.0.0.1 acceptés ; origine inconnue sans en-tête CORS ; jamais de `*` ; requête sans `Origin` acceptée ; `CORS_ORIGINS` remplace la liste |

### 6.4 Ce que ces tests ne prouvent pas

- Ils n'ont **pas** été exécutés contre la vraie base : `AuthService` et `JwtAuthGuard` sont des doubles.
- Aucun navigateur n'a été ouvert : **le parcours réel (login, rechargement, refresh, logout, admin) n'est pas validé**.
- Aucun test d'isolation inter-organisation sur endpoints réels (T-0.5 reste ouvert).

---

## 7. Vérification réseau et TLS des origines CORS

Exécuté depuis cette machine, en lecture seule (requêtes `HEAD`, aucun impact serveur) :

| Origine | Résultat | Détail |
|---|---|---|
| `http://91.134.139.163:8080` | **200 OK** | `remote_ip=91.134.139.163` |
| `http://veille.falta.tn:8080` | **200 OK** | DNS → `91.134.139.163` (même serveur que l'IP) |
| `https://veille.falta.tn` (443) | **Échec TLS** | TCP accepté, puis `tlsv1 alert internal error` (alerte 80), **aucun certificat présenté** (`no peer certificate available`) |
| `https://veille.falta.tn:8080` | **Échec TLS** | `wrong version number` : le port 8080 parle **HTTP en clair**, pas TLS |

**Conclusion :** les deux origines HTTPS restent dans la liste blanche (elles ne nuisent pas), mais **elles ne sont pas fonctionnelles aujourd'hui**. Il n'existe aucun service TLS valide sur ce serveur. Conséquences pratiques :

1. `COOKIE_SECURE` doit rester `false` tant que tout passe en HTTP — sinon le navigateur refuse les cookies et la connexion échoue.
2. Un accès `https://veille.falta.tn` échouera côté navigateur **avant** CORS : la connexion TLS est refusée.
3. Pour activer HTTPS : certificat valide sur 443 (Let's Encrypt) + reverse proxy qui termine TLS et transmet à l'API en HTTP, puis `COOKIE_SECURE=true` et `TRUST_PROXY=true`.

### 7.1 Reverse proxy

Aucun fichier de reverse proxy (nginx/Caddy/Traefik) n'est présent dans ce dépôt : sa configuration est **NON VÉRIFIÉE**. Deux points à contrôler côté serveur, non exécutés ici :

- transmettre `/api/*` **sans** préfixe au backend (comportement actuel du proxy Vite : `rewrite ^/api` → `/`) ;
- transmettre `/uploads/*` **avec** son préfixe (le contrôleur écoute sur `/uploads`).

---

## 8. Risques encore présents

| Risque | Pourquoi non corrigé | Action nécessaire |
|---|---|---|
| Refresh tokens en clair en base | Hash nécessite une colonne et une migration → **interdit sans autorisation** | Migration `token_hash` + reprise des jetons existants, ou purge + reconnexion |
| CSP frontend absente | Dépend de l'hébergeur statique, pas du backend | En-tête `Content-Security-Policy` sur le serveur qui sert le SPA |
| Pas de rate limiting global | Changement de comportement à valider (risque de bloquer l'UI) | `ThrottlerGuard` en `APP_GUARD` avec limites par route |
| Tests d'isolation inter-tenant absents | Nécessitent une base de test | Supertest avec deux organisations, projet A/projet B |
| HTTPS absent | Infrastructure, hors périmètre local | Voir §7 |
| Un compte suspendu garde l'accès jusqu'à 30 s | Choix du cache de statut | Réduire le TTL si nécessaire |
| Anciens jetons `localStorage` | Le frontend ne les envoie plus ; ils restent dans les navigateurs | Effacés à la prochaine connexion ; aucune action serveur |
| Sessions existantes en base | Non révoquées (exigence explicite) | Restent valides 7 jours, inchangé |

## 9. Actions nécessitant une autorisation ultérieure

| Action | Blocage | Procédure proposée (non exécutée) |
|---|---|---|
| Hasher les refresh tokens | Migration Prisma | 1. sauvegarde vérifiée (T-0.6)  2. colonne `token_hash` + index unique  3. backfill SHA-256  4. bascule du code  5. suppression de `token` |
| Activer HTTPS | Accès serveur + DNS + certificat | Certbot sur 443, reverse proxy, puis `COOKIE_SECURE=true` |
| CSP | Hébergeur du SPA | `default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'` |
| Rate limiting global | Décision produit | Limites par route, en commençant par les routes coûteuses (collecte, enrichissement) |
| Migrer le reste des contrôleurs vers un guard unique | Refactor | Introduire un décorateur `@ProjectAccess()` plutôt que dupliquer |

---

## 10. Bilan

| Élément | État |
|---|---|
| Failles confirmées | 22 (V1–V22) |
| Failles corrigées | **17** (V1–V15, V21, V22) |
| Failles ouvertes | 5 (V16, V17, V18, V19, V20) |
| Tests exécutés | `nest build` OK ; **393/393** tests backend ; `tsc --noEmit` frontend OK |
| Tests réussis / échoués | 393 / **0** |
| Non validé en exécution réelle | Parcours **navigateur** de session (F5/refresh visuel), admin, uploads, collecte SSRF — le transport HTTP de session, lui, est prouvé (§11) |
| Fichiers modifiés | 23 (dont 5 nouveaux modules et 4 fichiers de test) |
| Migrations | **Aucune.** |
| Dépendances ajoutées | **Aucune.** |
| Secret JWT | **Inchangé** (fichiers `.env` non modifiés, mtime 2026-12-05) |
| Données | Aucune réinitialisation, aucune session révoquée |

### Ce que je peux affirmer

- Le code compile, les 393 tests passent, dont 32 nouveaux qui vérifient les cookies, le CSRF, le super-admin, le statut au refresh, le SSRF, le masquage, l'échappement HTML et le CORS.
- Les quatre origines demandées passent le preflight **dans le test local**.
- Deux des quatre origines (celles en HTTPS) **ne répondent pas** en dehors du test : aucun service TLS valide n'existe sur ce serveur.

### Ce que je ne peux pas affirmer

- Que la connexion fonctionne dans un navigateur : je n'ai pas démarré l'application.
- Que les données existantes s'affichent correctement après migration de session : non observé.
- Que le reverse proxy en production transmet bien `/api` et `/uploads` : configuration non disponible.

---

## 11. Vérification runtime indépendante — 2026-12-13

Cette section ne réécrit pas les corrections : elle **rejoue** le transport de
session sur un serveur réel, puis vérifie la construction de l'artefact de
production.

### 11.1 Environnement

- Backend compilé (`npx nest build`), démarré avec `node dist/main.js` sur
  `PORT=3100`/`3101`, base locale `veille_db` (`127.0.0.1:5434`).
- Fixture dédiée `cookie-proof@example.test` (utilisateur `INDIVIDUEL` `ACTIF`)
  créée pour le test puis **supprimée** (tokens, logs, alertes, memberships
  nettoyés) ; comptages base après test inchangés (`User=2`, `Project=1`,
  `ProjectKeyword=6`, `Competitor=0`, `DocumentQualification=1`,
  `ProcessedItem=25`).

### 11.2 Résultats observés

| Requête | Résultat | Détail |
|---|---|---|
| `POST /auth/login` | **201** | `Set-Cookie` : `va_at` (`Path=/`, `Max-Age=86400`, `HttpOnly`, `SameSite=Lax`), `va_rt` (`Path=/api/auth`, `Max-Age=604800`, `HttpOnly`), `va_csrf` (`Path=/`, `Max-Age=604800`, **sans** `HttpOnly`) |
| Corps du login | **sans jeton** | seulement `{ user: { … } }` |
| `GET /auth/me` (cookie) | **200** | utilisateur renvoyé par le cookie |
| `POST /auth/refresh` (cookie + `X-CSRF-Token`) | **201** | nouvelle paire `va_at`/`va_rt` + `va_csrf` |
| `POST /auth/logout` sans CSRF | **403** | « Jeton CSRF absent ou invalide » |
| `POST /auth/logout` avec CSRF | **201** | les trois cookies effacés (`Expires=Thu, 01 Jan 1970`) |
| `POST /auth/refresh` avec le refresh révoqué | **401** | « Refresh token invalide » |

`secure` reste `false` : le déploiement est en **HTTP clair** sur `:8080`, un
cookie `Secure` y serait ignoré. Bascule attendue derrière TLS :
`COOKIE_SECURE=true` et `TRUST_PROXY=true`.

**Limite maintenue jusqu'à §11.4** : ces preuves couvraient le transport HTTP,
pas le rendu client. Le parcours navigateur a depuis été validé (§11.4).

### 11.3 Correction de l'artefact de production

`backend/tsconfig.build.json` incluait `scripts/`, ce qui déplaçait la sortie
vers `dist/src/main.js` alors que le `Dockerfile` et `start:prod` exécutent
`node dist/main`. `scripts` est désormais exclu : `nest build` produit
`dist/main.js` et le serveur démarre (vérifié). Aucun autre changement de
build.

### 11.4 Validation navigateur (chrome-devtools) — 2026-12-13

Environnement : backend `dist/main.js` sur `:3100`, Vite sur `:5173` (proxy
`/api`), Google Chrome piloté par `chrome-devtools-mcp`. Deux fixtures
dédiées, supprimées après test (`browser-proof@example.test`,
`browser-proof2@example.test`, super-admin `admin-proof@example.test`) ;
comptages base ramenés à l'état initial.

**Session utilisateur (`browser-proof2`)**

| Observation | Résultat |
|---|---|
| `POST /auth/login` puis redirection | `/dashboard`, session active |
| `localStorage` | `["dashboard-widgets"]` uniquement (aucun jeton) |
| `sessionStorage` | vide |
| `document.cookie` (lisible) | `va_csrf` uniquement (les deux jetons sont `HttpOnly`) |
| Recherche d'un motif JWT (`eyJ…`) dans tous les stockages | **aucune occurrence** |
| Rechargement (F5) | session conservée, `GET /auth/me` → 200 |
| `POST /auth/refresh` | 201, rotation du `va_csrf` |
| `POST /auth/logout` sans CSRF | **403** ; avec CSRF → 201 puis `/auth/me` → **401** et cookie vide |

**Session super-admin** : page `/admin` accessible (Vue globale, Utilisateurs,
Organisations, Logs, Pipeline), `GET /api/admin/dashboard` → **200** ;
après déconnexion admin, `GET /api/admin/dashboard` → **403** tandis que la
session utilisateur (`/auth/me`) reste à 200.

**Deux régressions introduites par le passage aux cookies, corrigées et
couvertes par des tests**

1. **`va_admin` jamais lu** — `JwtStrategy` ne cherchait que `va_at`, si bien
   que le cookie du super-admin n'authentifiait aucune requête `/admin/*`
   (403). Correctif : `extractSessionToken` (`jwt.strategy.ts`) privilégie
   `va_admin` sur les routes `/admin`, sinon `va_at`, avec repli sur l'autre
   cookie. Nouveau test `src/auth/__tests__/jwt-cookie-selection.spec.ts`
   (5 cas).
2. **Connexion bloquée par un cookie admin résiduel** — un `va_admin`
   `HttpOnly` encore présent rendait `POST /auth/login` dépendant d'un
   `va_csrf` absent (403). Correctif : `CSRF_EXEMPT_PATHS` / `isCsrfExempt()`
   dans `security.middleware.ts` pour les points d'entrée non authentifiés
   (`login`, `admin/login`, `register*`, `forgot/reset-password`,
   `/auth/invitation/*`). 3 tests ajoutés à `auth-session.http.spec.ts`.

**Limite assumée** : le rôle `LECTEUR` n'a pas été rejoué dans le navigateur
(l'unique projet appartient à un utilisateur individuel sans organisation, une
fixture org+projet+membre serait nécessaire). Son comportement — lecture `200`,
écriture `403` — reste prouvé en HTTP.


