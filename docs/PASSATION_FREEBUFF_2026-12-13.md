# Passation Freebuff — VeilleAI — 2026-12-13

Document de reprise pour l'agent Freebuff. Il décrit **l'état réellement
vérifié** du dépôt, ce qui est terminé, ce qui reste ouvert et les règles à
respecter. Aucune affirmation `DONE` ici n'est admise sans preuve rejouable.

## 1. État Git

- Branche : `main`, worktree `~/workSpace/veille`.
- Le travail local (sécurité + pipeline) est **commité localement** le
  2026-12-13, **sans push**. Le tip local est donc en avance sur `origin/main`.
- Aucun push, aucune migration exécutée, aucune action production.

## 2. Preuves techniques (rejouées le 2026-12-13)

| Contrôle | Résultat |
|---|---|
| `npx jest` (backend) | **53 suites / 402 tests PASS** |
| `npx tsc --noEmit` (backend) | 0 erreur |
| `npx tsc -b` (frontend) | 0 erreur |
| `nest build` | OK, `dist/main.js` présent |
| `vite build` | OK |

## 3. Sécurité — terminé et vérifié

- Sessions par **cookies `HttpOnly`** : `va_at` (24 h, `Path=/`), `va_rt`
  (7 j, `Path=/api/auth`), `va_admin` (super-admin) ; `va_csrf` lisible pour la
  double soumission. Corps de `login` **sans jeton**.
- `POST /auth/logout` révoque le refresh côté serveur puis efface les cookies ;
  `refresh` avec jeton révoqué → 401 ; mutation sans CSRF → 403.
- **Preuve navigateur** : aucun motif JWT dans `localStorage`/`sessionStorage`,
  `document.cookie` ne contient que `va_csrf`, F5 conserve la session,
  `/admin` fonctionne, déconnexion admin correcte.
- Deux régressions corrigées et testées : `va_admin` non lu par `JwtStrategy`
  (`jwt-cookie-selection.spec.ts`) et login bloqué par un cookie admin résiduel
  (`CSRF_EXEMPT_PATHS`).
- `secure: false` est **volontaire** tant que le déploiement est en HTTP clair
  sur `:8080`. Bascule prévue : `COOKIE_SECURE=true` + `TRUST_PROXY=true`
  derrière TLS.
- Autres protections : XSS stocké des rapports corrigé, codes d'invitation
  retirés de `login`/`me`, `api_key`/`api_headers` masqués (`redactSecretsDeep`),
  `uploads/` plus statique public (JWT + accès projet), CORS liste blanche,
  SSRF (IP privées/loopback/métadonnées) bloqué sur RSS et WEB.

### Risques sécurité encore ouverts

- Refresh tokens stockés **en clair** (hash = migration à autoriser).
- CSP absente, rate limiting non global, HTTPS absent.
- Tests d'isolation inter-tenant à compléter côté navigateur.

## 4. Pipeline — terminé localement

- `T-5.10` étiquettes + offsets de preuve (migration additive **appliquée en
  local uniquement** le 2026-12-11, après sauvegarde restaurée-vérifiée).
- `T-5.11` qualification branchée sur le pipeline réel.
- `T-5.13` CRUD de configuration de qualification + UI.
- `P7` (bruit, qualité, publicité, quasi-doublon) validé sur **lot contrôlé**.
- `T-5.9` enrichissement en deux étages, citations vérifiées.

## 5. Anomalies connues (à ne pas masquer)

1. **PDF sans extraction** : `upload.service.ts` appelle `require('pdf-parse')`
   mais `pdf-parse` **n'est ni installé ni déclaré** dans `package.json`. Le PDF
   est stocké avec `content_raw = null`, silencieusement.
2. **Connecteur `WEB` jamais exercé sur un lot réel** ; aucun test unitaire.
3. **Aucune lecture de `robots.txt`**, aucun rate-limit par hôte (simple
   `sleep(500)` entre articles).
4. `collectionPlansService.getByProject` pointe vers une route inexistante.
5. Borne 500 `DONE` non mesurée sur collecte réelle.

## 6. Prochaine mission (résumé)

Voir `docs/PROMPT_FREEBUFF_LOT_REEL_PLAYWRIGHT.md` :

- **A.** `robots.txt` + rate-limit par hôte sur `WEB` (sans dépendance nouvelle).
- **B.** Lot réel web hétérogène, mesurer la borne 500 `DONE`.
- **C.** PDF : extraire (dépendance à autoriser) ou assumer « upload seul ».
- **D.** `T-5.8` CRAAP (repli explicite `UNKNOWN`).
- **E.** Playwright en **fallback contrôlé** (audit + plan avant dépendance).

## 7. Règles impératives pour Freebuff

- **Ne pas** toucher `JWT_SECRET` ni `backend/.env`.
- **Ne pas** exécuter de migration, `prisma migrate`, `prisma db push`,
  `migrate reset`.
- **Ne pas** toucher à la production, ni déployer.
- **Ne pas** committer ni pousser : laisser les changements dans le worktree et
  fournir les preuves (`jest`, `tsc`, builds) dans le rapport.
- **Ne pas** ajouter de dépendance sans autorisation explicite (Playwright,
  `pdf-parse` inclus).
- Ne jamais réécrire les modules fonctionnels pour « faire passer » un test.
- Distinguer clairement local / tests / lot réel / production.
- Généricité : aucun secteur, métier, concurrent ou mot-clé par défaut.
- Respecter `orgAccess` (lecture/écriture) et l'isolation inter-projets.

## 8. Environnement de travail

- Backend local : `PORT=3100 DATABASE_URL="postgresql://eya:PFE2026@127.0.0.1:5434/veille_db?schema=public"`.
  `backend/.env.dev` pointe vers `db:5432` : **toujours surcharger**.
- Base : conteneur `veille-db-1`, `docker exec veille-db-1 psql -U eya -d veille_db`
  (`psql` absent de l'hôte).
- Frontend : `VITE_API_PROXY_TARGET=http://127.0.0.1:3100 npx vite --port 5173`.
- `Alert` utilise la colonne `"userId"` (pas `user_id`) dans les requêtes SQL.
- 17 migrations appliquées en local ; aucune nouvelle migration sans accord.
