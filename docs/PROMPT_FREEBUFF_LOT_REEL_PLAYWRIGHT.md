# Prompt Freebuff — Lot réel, robots/rate-limit, PDF et Playwright contrôlé

## Contexte

Projet : `~/workSpace/veille` (NestJS + Prisma + React/Vite).
Lire d'abord `docs/PASSATION_FREEBUFF_2026-12-13.md` puis
`docs/ETAT_AVANCEMENT_VEILLEAI.md`.

État vérifié : **402 tests backend PASS**, `tsc` 0, builds OK. Le travail local
est commité **sans push**.

## Règles absolues

- Pas de `git commit`, pas de `git push`.
- Pas de migration, pas de `prisma migrate/db push/reset`, pas de modification
  du schéma sans autorisation.
- Ne pas toucher `JWT_SECRET` ni `backend/.env`.
- Pas de production, pas de déploiement.
- **Aucune nouvelle dépendance sans autorisation explicite** (Playwright et
  `pdf-parse` inclus).
- Ne pas réécrire les modules fonctionnels ; préserver les modifications non
  commitées.
- Distinguer local / tests / lot réel / production ; ne jamais déclarer `DONE`
  sans preuve (commande + résultat).
- Généricité : aucun secteur, métier, concurrent ou mot-clé par défaut ;
  isolation inter-projets et `orgAccess` respectés.
- Ne pas contourner CAPTCHA, authentifications, paywalls ou anti-bot.

---

## A. `WEB` : robots.txt + rate-limit par hôte (prioritaire, sans dépendance)

Objectif : rendre le connecteur `backend/src/collection-engine/connectors/web.service.ts`
respectueux et borné avant tout lot réel.

### À faire

1. **robots.txt**
   - Récupérer et mettre en cache `robots.txt` par hôte (TTL, ex. 1 h).
   - Respecter `User-agent: *` et les règles `Disallow` / `Allow` pour l'URL
     demandée ; refuser la collecte d'une URL interdite (log explicite).
   - Ne jamais utiliser un `robots.txt` comme contournement ; en cas
     d'indisponibilité, appliquer un comportement prudent et documenté.
2. **Rate-limit par hôte**
   - Intervalle minimal configurable entre deux requêtes d'un même hôte
     (remplacer le `sleep(500)` fixe).
   - Limite de pages/articles par hôte et par collecte.
   - Backoff simple sur `429`/`503`.
3. **User-Agent identifiable** (ex. `VeilleAI/1.0 (+contact)`), sans usurper un
   navigateur si ce n'est pas nécessaire.
4. **Tests unitaires** (fixtures locales, pas de réseau réel) : URL autorisée,
   URL interdite, robots indisponible, hôte lent, `429`, limite atteinte,
   cache robots.
5. Conserver la protection SSRF existante (`url-safety.ts`) et les limites de
   taille.

### Preuves attendues

- `npx jest src/collection-engine` PASS.
- `npx tsc --noEmit` 0.
- Description du comportement robots/rate-limit.

---

## B. Lot réel web hétérogène (local)

Objectif : exercer `WEB` sur des sources publiques **autorisées** et mesurer le
pipeline réel.

### À faire

1. Choisir 3 à 5 sources publiques hétérogènes (sites statiques, un flux
   RSS/Atom, éventuellement un site JS → voir E), en respectant `robots.txt`.
2. Créer un projet de test isolé (`p7real-*`) avec mots-clés et périmètre
   explicites (aucun défaut métier).
3. Lancer collecte → traitement → qualification.
4. Mesurer et consigner :
   - documents vus / collectés / `SKIPPED` / erreurs techniques ;
   - **borne 500 `DONE`** (comportement au-delà de 500) ;
   - taux de bruit, quasi-doublons, publicités ;
   - décisions `KEEP`/`REVIEW`/`EXCLUDE`.
5. Nettoyer intégralement les fixtures (`p7real-*` = 0) et recompter la base.

### Preuves attendues

- Rapport chiffré (avant/après comptages DB).
- Aucun résidu de fixture.
- Aucune modification de production.

---

## C. PDF : trancher l'extraction

Constat vérifié : `backend/src/upload/upload.service.ts` appelle
`require('pdf-parse')`, mais la dépendance est **absente** ; le PDF est stocké
avec `content_raw = null`.

### Deux options (demander l'arbitrage)

- **C1 (recommandé) — autoriser `pdf-parse`** : ajouter la dépendance, extraire
  le texte, tester sur un PDF réel, gérer les PDF scannés (texte vide) sans
  crash.
- **C2 — assumer l'absence d'extraction** : documenter explicitement que
  l'upload PDF stocke le fichier sans texte exploitable, et exposer ce statut
  dans l'UI/les logs.

Ne pas implémenter C1 sans autorisation. Ne pas laisser l'échec silencieux :
au minimum, tracer l'absence d'extraction.

---

## D. `T-5.8` — CRAAP (après A/B/C)

- Évaluer les sources/documents selon CRAAP (Currency, Relevance, Authority,
  Accuracy, Purpose).
- Repli explicite `UNKNOWN` quand l'information manque ; jamais de score inventé.
- Tests unitaires + intégration scopée projet.
- Aucune migration non autorisée.

---

## E. Playwright en **fallback contrôlé** (audit + plan avant dépendance)

Playwright est un **connecteur complémentaire**, jamais le collecteur par
défaut. Architecture cible :

```
Source Router
 ├─ RSS/Atom        (prioritaire)
 ├─ API/JSON        (si endpoint public autorisé)
 ├─ Axios + Cheerio (HTML statique)
 └─ Playwright      (fallback : contenu rendu par JavaScript)
        ↓
Normalisation commune (titre, URL, date, contenu, métadonnées)
        ↓
Déduplication → Bruit → Pertinence → Qualification
```

### 1. Audit préalable (obligatoire, sans installer)

- Inspecter `WebService`, le routage des connecteurs, les timeouts, erreurs,
  redirections, la protection SSRF, la déduplication/normalisation, la
  concurrence.
- Vérifier si Playwright et ses navigateurs sont déjà présents.
- **Ne pas ajouter la dépendance sans autorisation** : livrer d'abord le plan.

### 2. Sélection du connecteur

Ordre : RSS → API JSON autorisée → Axios+Cheerio → Playwright **uniquement** si
le contenu exige JavaScript. Une erreur HTTP (401/403/404) **ne déclenche pas**
Playwright : un refus d'accès n'est pas un contournement.

Prévoir un paramètre par source : `renderingMode: AUTO | HTTP_ONLY | BROWSER`.

### 3. Connecteur Playwright (si autorisé)

- Un navigateur partagé, pas un par URL.
- Concurrence 1–2 pages maximum au départ.
- Timeouts configurables ; fermeture systématique pages/contextes.
- Extraire le HTML rendu et le passer à la normalisation existante.
- Conserver URL et dates d'origine.
- Erreurs isolées par document (une erreur n'interrompt pas la collecte).
- Respecter `robots.txt`, limites par hôte, règles de collecte.
- Ne pas contourner CAPTCHA/auth/paywall/anti-bot.

### 4. Sécurité SSRF spécifique navigateur

Les contrôles doivent couvrir **toutes** les requêtes déclenchées par la page,
pas seulement l'URL initiale :

- URL initiale et redirections ;
- sous-ressources et requêtes réseau du navigateur ;
- IP privées, loopback, services internes, métadonnées cloud ;
- téléchargements non sollicités ;
- limites de taille et de durée.

Si ces garanties ne peuvent pas être assurées, **désactiver le scénario**
`BROWSER` plutôt que de prendre un risque.

### 5. Tests

- HTML statique → Axios utilisé.
- Page JavaScript simulée → Playwright utilisé.
- RSS → aucun navigateur lancé.
- API JSON → aucun navigateur lancé.
- Timeout, erreur navigateur, redirection, robots interdit, rate-limit,
  concurrence maximale, nettoyage des ressources.
- Comparaison Axios vs Playwright sur fixtures locales.

### 6. Ressources machine

Machine de dev : 12 Go RAM, CPU i3. Un seul Chromium, 1–2 pages, mesurer RAM et
durée, éviter les instances multiples.

### 7. Livrables de E

- Architecture du connecteur et conditions de déclenchement du fallback.
- Mesures de sécurité.
- Tests.
- Consommation mémoire.
- Limites connues.

**Ne pas activer Playwright globalement avant validation SSRF, robots.txt et
consommation mémoire.**

---

## Ordre de livraison

1. **A** (robots/rate-limit, sans dépendance)
2. **C** (arbitrage PDF)
3. **B** (lot réel)
4. **D** (CRAAP)
5. **E** (audit + plan Playwright ; implémentation seulement après autorisation)

## Rapport final attendu

- Fichiers modifiés/créés.
- Commandes de test exécutées et résultats exacts.
- Preuves du lot réel (comptages, décisions, borne 500).
- Anomalies restantes et arbitrages demandés.
- Confirmation : aucun commit, aucun push, aucune migration, `JWT_SECRET` et
  `backend/.env` intacts.
