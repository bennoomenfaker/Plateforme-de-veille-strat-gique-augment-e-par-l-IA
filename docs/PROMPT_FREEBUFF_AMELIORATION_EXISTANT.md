# Prompt Freebuff — amélioration de l'existant (lot A/B/C/D)

> **Date** : 2026-12-13
> **Statut** : prompt à exécuter tel quel. Il **remplace** `PROMPT_REPRISE_KILO_CODE_FREEBUFF.md`
> pour le prochain lot fonctionnel. Les lots de sécurité déjà livrés ne sont pas à refaire.
> **Périmètre** : durcissement de l'existant (aucune nouvelle brique métier, aucun
> changement du moteur de qualification).

---

## 0. État vérifié — ne pas refaire

Les points ci-dessous ont été **vérifiés le 2026-12-13** ; ils sont acquis.

| Sujet | Preuve |
|---|---|
| Session JWT par **cookies HttpOnly** | `va_at` (Path `/`, 24 h) et `va_rt` (Path `/api/auth`, 7 j) sont `HttpOnly; SameSite=Lax` ; `va_csrf` est volontairement lisible par le frontend. Le corps du `POST /auth/login` ne contient **aucun jeton**. |
| `secure: false` | Volontaire tant que le déploiement est en HTTP clair (`http://91.134.139.163:8080`). Un cookie `Secure` serait ignoré par le navigateur. Bascule prévue : `COOKIE_SECURE=true` + `TRUST_PROXY=true` derrière un proxy TLS. |
| CSRF double soumission | Mutation avec cookie mais sans `X-CSRF-Token` → **403** ; avec l'en-tête → 201. Client sans cookie (Bearer / outil) non soumis au CSRF. |
| Refresh / logout | `POST /auth/refresh` renouvelle par cookie ; `POST /auth/logout` efface les trois cookies et révoque le refresh token ; un refresh avec le jeton révoqué → **401**. |
| Build backend | `nest build` produit désormais `dist/main.js` (exclusion de `scripts/`), conforme au `Dockerfile` (`node dist/main`) et à `start:prod`. |
| Tests | **52 suites / 393 tests backend PASS**, `tsc` backend 0, `tsc -b` + `vite build` frontend OK. |
| Généricité | Aucun mot-clé, concurrent, secteur ou périmètre par défaut dans le code produit ; les fixtures de configuration sont neutres ; l'isolation inter-projets est testée (`404` sur la ressource d'un autre projet). |

**Reste ouvert côté sécurité (ne pas traiter dans ce lot sans autorisation) :**
hash des refresh tokens (migration), CSP, rate limiting global, tests
d'isolation inter-tenant exhaustifs, TLS serveur. Voir
`docs/AUDIT_SECURITE_ET_PLAN_CORRECTION_VEILLEAI.md`.

---

## 1. Règles du lot (impératives)

1. **Ne pas committer, ne pas pousser, ne pas déployer.**
2. **Aucune migration**, aucun `prisma migrate` (dev/deploy/reset), aucune
   modification de `schema.prisma` sans autorisation écrite distincte.
3. **Aucune nouvelle dépendance** (ni backend, ni frontend).
4. **Préserver** les modifications locales non commitées et les fichiers déjà
   livrés (auth, sécurité, qualification, processing, frontend P7).
5. **Ne pas modifier** le moteur de qualification, ses seuils, `ENGINE_VERSION`
   ni les contrats d'API existants (mêmes routes, mêmes noms de champs).
6. Toute donnée de test/fixture doit être **neutre** (pas de secteur, pas de
   marque, pas de concurrent réel). Les scripts de lot contrôlé restent isolés
   et auto-nettoyés.
7. Chaque écriture doit rester **scopée projet** via `OrgAccessService`
   (lecture/écriture) et ne jamais exposer de données d'un autre projet.
8. Livrable : un rapport dans `docs/` avec **preuves** (commandes, sorties,
   fichiers). Pas de `DONE` sans preuve.

Ordre de livraison : **A → C → D → B**. B peut être réduit si le point
d'arbitrage du §4 n'est pas tranché.

---

## 2. Lot A (P0) — filtres et pagination réellement côté backend

**Constat vérifié.** `frontend/src/pages/projects/ProjectRawItemsPage.tsx`
récupère **une seule page** (`limit = 20`) puis filtre en mémoire :

```ts
const filtered = items.filter(item => {
  const matchType = filter === 'ALL' || item.source_type?.toUpperCase() === filter;
  const matchSearch = !search || item.title?.toLowerCase().includes(...) || ...;
  return matchType && matchSearch;
});
```

Conséquences : la recherche ne porte que sur les 20 lignes courantes, les
compteurs de pagination sont faux, et le serveur n'applique aucun filtre.
Le backend `CollectionManager.getRawItemsByProject` n'accepte que `page`/`limit`.

**À faire — backend**

- `backend/src/collection-engine/collection.manager.ts` :
  `getRawItemsByProject(projectId, page, limit, filters)` accepte
  `search?: string`, `source_type?: string`, éventuellement
  `date_from`/`date_to` (ISO). Construire `where` :
  - `project_id` toujours présent ;
  - `source_type` validé contre l'enum `RawItemSourceType` ;
  - `search` : `OR` sur `title`, `source_name`, `url`, `contains` insensible à
    la casse (`mode: 'insensitive'`), longueur bornée (≤ 200) et trim ;
  - `count` avec **le même `where`** que `findMany` ;
  - retour `{ data, total, page, limit, totalPages }` (forme actuelle conservée).
- `backend/src/collection-engine/collection.controller.ts` : parser et
  **valider** les query params (`page ≥ 1`, `1 ≤ limit ≤ 100`, `source_type`
  connu, `search` ≤ 200). Paramètre invalide → **400** avec message clair.
  Ne pas changer la route ni le contrôle d'accès existant.
- Aucun `orderBy` non déterministe : conserver `fetched_at desc`, ajouter `id`
  en second critère pour stabiliser la pagination.

**À faire — frontend**

- `frontend/src/services/api.ts` : `rawItemsService.getByProject` transmet les
  filtres.
- `ProjectRawItemsPage.tsx` : supprimer le `.filter` local ; inclure les filtres
  dans la `queryKey` ; réinitialiser `page` à 1 au changement de filtre ou de
  recherche ; debounce 300 ms sur la recherche ; pagination et total lus depuis
  la réponse serveur ; états chargement / vide / erreur explicites.

**Tests obligatoires**

- Unitaire (`collection.manager` ou équivalent) : `where` correct pour
  `search` + `source_type`, `skip`/`take`, `count` aligné, bornes `page/limit`.
- HTTP : filtre appliqué, total cohérent, `400` sur `source_type` inconnu,
  `400` sur `limit=0`/`limit=1000`, isolation (les items d'un autre projet ne
  sortent jamais).
- Non-régression : suites existantes vertes.

**Hors périmètre** : `ProjectQualificationsPage` (déjà filtrée côté serveur),
`ProjectProcessedItemsPage` et `ProjectEnrichedItemsPage` (filtres serveur
partiels existants) — les auditer, mais ne les modifier que si un défaut
équivalent est prouvé, et le documenter.

---

## 3. Lot C (P1) — alertes success / warning / error cohérentes (Tailwind v4)

**Constat vérifié.** `Toast` ne gère que `error | success | info`, avec des
couleurs codées en dur, et plusieurs écrans utilisent des classes
`bg-red-*`/`bg-green-*` dispersées. Aucune variante `warning`, aucun composant
de bannière réutilisable.

**À faire**

1. `frontend/src/index.css` : déclarer des **tokens sémantiques** via le bloc
   `@theme` de Tailwind v4 (pas de config JS séparée) :
   `--color-success`, `--color-success-surface`, `--color-warning`,
   `--color-warning-surface`, `--color-danger`, `--color-danger-surface`,
   `--color-info`, `--color-info-surface` — valeurs compatibles avec le thème
   sombre existant.
2. `frontend/src/components/Toast.tsx` : ajouter le type `warning` et utiliser
   les tokens (plus de `bg-emerald-500/10` en dur). Conserver `role`/annonce
   accessible.
3. Créer `frontend/src/components/Alert.tsx` : bannière en ligne, variantes
   `success | warning | error | info`, `role="status"` (ou `alert` pour erreur),
   `aria-live` correct, bouton de fermeture optionnel, icône optionnelle.
4. Remplacer au minimum : la bannière d'erreur de
   `frontend/src/pages/auth/InvitationPage.tsx` et les usages de couleurs
   sémantiques dans `Toast`. Les autres écrans peuvent migrer progressivement ;
   lister les écarts restants dans le rapport.
5. Vérifier le **contraste AA** (≥ 4,5:1) du texte sur chaque surface, en clair
   comme en sombre si applicable.

**Interdits** : nouvelle librairie UI, refonte graphique, changement de
police/structure. C'est un alignement de tokens et d'accessibilité.

**Acceptation** : `tsc -b` + `vite build` OK ; les trois variantes visibles et
accessibles ; aucun `bg-red-500/10` sémantique restant dans `Toast`.

---

## 4. Lot D (P2) — messages plus clairs et actionnables

**Objectif** : l'utilisateur doit comprendre **ce qui s'est passé** et **quoi
faire**, sans fuite d'information technique.

**Règles**

- Toujours préférer le `message` renvoyé par l'API quand il est sûr ; éviter
  « Erreur inconnue » et les messages génériques de fetch.
- Correspondances minimales à couvrir côté frontend :
  - `401` : « Votre session a expiré. Reconnectez-vous. » → redirection
    unique vers `/login` (pas de boucle de refresh) ;
  - `403` : « Vous n'avez pas les droits sur ce projet. » (lecture vs écriture) ;
  - `404` : « Cet élément n'existe plus ou n'appartient pas à ce projet. » ;
  - `409` : reprendre le message serveur (ex. doublon de mot-clé avec le nom) ;
  - `429` : « Trop de tentatives. Réessayez dans quelques instants. » ;
  - `400` : message de validation du champ concerné, pas un message global.
- Backend : conserver des messages français, **sans** stack, SQL, chemin de
  fichier ni nom d'erreur interne. Vérifier les `HttpException` créées
  récemment (auth, configuration, uploads).
- Appliquer en priorité à : connexion/inscription/invitation, configuration de
  qualification, liste des documents bruts, upload PDF.

**Acceptation** : parcours d'erreur rejoués manuellement (mauvais mot de
passe, accès projet refusé, doublon, fichier refusé), messages lisibles,
aucune fuite technique.

---

## 5. Lot B (P1) — réglages plateforme (périmètre à valider avant codage)

**Constat vérifié.** Il n'existe pas d'écran de réglages plateforme. La route
backend `GET /admin/quotas` existe mais l'onglet correspondant est absent de
`AdminPage` (les onglets sont dashboard / users / organisations / logs /
pipeline). Aucun modèle de réglages persistés n'existe.

**Point d'arbitrage avant de coder.** Deux options :

- **B1 — sans migration (recommandée)** : onglet admin « Quotas & réglages »
  en **lecture seule** exposant `GET /admin/quotas` et les valeurs
  d'environnement utiles (fenêtres de throttle, taille max d'upload,
  rétention), affichées sans secret. Toute écriture reste impossible.
- **B2 — avec persistance** : nécessite une nouvelle table de réglages et donc
  **une migration autorisée séparément**. Dans ce cas, produire d'abord une
  fiche (schéma, isolation, audit, rollback) et **attendre l'autorisation** ;
  ne pas créer le modèle ni la migration de sa propre initiative.

**Si B1 est retenu** : onglet + états chargement/erreur/vide, accès super-admin
uniquement (guard existant), tests du service/contrôleur, aucun secret affiché.

---

## 6. Vérification navigateur obligatoire (session)

Les tests HTTP ne remplacent pas le navigateur. À exécuter et consigner :

| Étape | Attendu |
|---|---|
| Connexion | 201, cookies `va_at`/`va_rt`/`va_csrf` posés, **aucun jeton** en `localStorage`/`sessionStorage` |
| Rechargement (F5) sur une route privée | session conservée, pas de retour à `/login` |
| `POST /auth/refresh` (ou suppression de `va_at` puis navigation) | nouvelle paire de cookies, l'utilisateur reste connecté |
| Déconnexion | cookies effacés, refresh révoqué (`401` au prochain refresh), retour `/login` |
| Connexion admin | cookie `va_admin`, `/admin` accessible ; déconnexion admin OK |
| Rôle `LECTEUR` | lecture autorisée, écriture refusée (403) avec message clair |

Fournir pour chaque étape le résultat observé (et l'onglet Application →
Cookies / Storage).

---

## 7. Preuves attendues dans le rapport

- Sortie de `npx jest --silent` : nombre de suites et de tests **exacts**.
- `npx tsc --noEmit` (backend) et `npx tsc -b` + `npx vite build` (frontend).
- `npx nest build` puis vérification que `dist/main.js` existe.
- Captures ou extraits des requêtes HTTP (`curl`) pour les filtres et les
  erreurs.
- Liste précise des fichiers modifiés/créés et de ceux **volontairement non
  touchés**.
- Checklist navigateur du §6 remplie.

---

## 8. Interdits rappelés

- Aucun commit, push, déploiement, migration, nouvelle dépendance.
- Aucun jeton dans `localStorage`/`sessionStorage` ; aucun cookie `Secure`
  tant que le déploiement est en HTTP clair.
- Aucune donnée métier codée en dur (secteur, marque, concurrent, périmètre).
- Aucune modification du moteur de qualification ni des routes existantes.
- Aucune suppression destructive de données ou de fichiers hors fixtures
  auto-nettoyées.
