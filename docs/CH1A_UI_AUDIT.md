# CH-1A UI Refinement — Audit UI initial (Phase 1)

> **Date** : 2026-12-28 · **Base** : `main` @ `988cbe0` (merge PR #11 CH-1A connecteurs)
> **Portée** : interface de collecte uniquement (`CollectionPlanDetailPage.tsx`, 1618 lignes).
> **Méthode** : lecture seule du code réel + comptage des couleurs inline. Aucun écran hors collecte modifié.

## État réel constaté

| Élément | Constat |
|---|---|
| Design system global | `frontend/src/index.css` (Tailwind v4, `@import "tailwindcss"`) définit déjà une palette VeilleAI : Cetacean `#150A35`, Lavender `#A577FF`, Ghost `#F8F7FC`, tokens `--va-*` (surface, bordure, texte, accent, succès/alerte/danger), thèmes sombre (défaut) et clair `html.va-light`, `:focus-visible` accessible, `prefers-reduced-motion`. |
| Écart vs brief Violet Cristallin | Valeurs proches mais non identiques : Lavender `#A577FF` (brief `#A577FE`), Ghost `#F8F7FC` (brief `#F6F7FC`), `Soft Lavender #C0B7F0` absent (proche : `--color-lavender-60 #C8AAFF`). PR1 ajoute des alias `--color-deep-violet`, `--color-lavender-crystal`, `--color-ghost-white-crystal`, `--color-soft-lavender` + rayons/ombres, **sans changer les valeurs existantes** utilisées par les autres écrans. |
| Page collecte | Monolithe 1618 lignes, styles **inline** en dur (`#443B5C` ×33, `#C8AAFF` ×32, `#736C85` ×12…) au lieu des tokens `--va-*`. C'est la dette principale : la page ne suit pas le design system global. |
| Service frontend | `frontend/src/services/api.ts` : `collectionPlansService` (CRUD plans) + `collectionPlanService` (sources, collecte, jobs). Pas de service dédié « sources » : les appels passent par ce module. |
| Paramètres CH-1A (PR #11) | Présents mais basiques : `renderingMode` WEB (select AUTO/HTTP_ONLY/BROWSER) et `api_pagination` API dans un panneau « Paramètres avancés » masqué par défaut ; `api_key`/`api_method` en clair dans le formulaire d'ajout. **Aucun** champ headers personnalisés, **aucun** affichage/masquage de secret, **aucune** modification de source existante avec préservation du secret côté UI. |
| Backend (contrat vérifié) | `validateSourcePayload` conserve `api_key`, `api_method`, `api_headers`, `api_pagination` (API) et `renderingMode` (WEB). Lecture : `redactSecretsDeep` retire `api_key`/`api_headers` et expose `has_api_key`/`has_api_headers` — **aucun secret ne revient au client**. Mise à jour : `updateSource` fusionne `{...source, ...data}` puis revalide ; si le client n'envoie pas de nouveau secret, l'ancien est conservé (préservation par absence du champ). Le connecteur filtre déjà méthode (whitelist GET/HEAD/POST) et headers (token RFC 7230, sans CRLF, transport refusé). |
| Pagination API (`api-pagination.ts`) | Modes NONE/PAGE/OFFSET/CURSOR ; paramètres réels : `pageSize`, `maxPages`, `resume`, curseur persisté en `sync_state`. La PR3 expose exactement ces champs, rien d'inventé. |
| Affichage sources/exécutions | La page affiche déjà les sources du plan et l'état `sync_state` (PR #11) ; les compteurs par source (`collected/duplicates/updated/failed`) existent dans `CollectionJob.logs.sources` mais ne sont pas tous rendus dans la liste des sources. PR2 les expose sans inventer de métrique. |

## Plan en 3 PRs (division demandée — budget tokens)

1. **PR1 — Tokens + audit** (cette PR) : alias Violet Cristallin dans `index.css` + ce rapport. Aucun changement de comportement.
2. **PR2 — Refactor présentation collecte** : extraire les styles inline de la page vers les tokens `--va-*` (cartes translucides maîtrisées, bordures lavande, badges de statut, compteurs par source), responsive. Aucun changement backend.
3. **PR3 — Configuration API professionnelle** : auth (Aucune / Bearer / API Key header / Headers personnalisés), affichage/masquage des secrets, conservation du secret en modification (champ vide = inchangé), validation nom de header + CRLF + headers de transport interdits côté client, pagination + mode WEB déjà livrés en PR #11 simplement rebranchés. Backend inchangé sauf si un champ manque au contrat (vérifié : non).

## Limites restantes connues

- Pas d'OAuth2 / refresh token / gestionnaire de credentials (hors périmètre du brief).
- XML API non supporté par le connecteur (limite explicite PR #11).
- Captures desktop/mobile : à produire en PR2/PR3 après refonte (environnement sans navigateur interactif ici ; vérification par build + tests).
- `updateSource` : la préservation du secret repose sur l'absence du champ dans la requête ; la PR3 ne doit donc **jamais** envoyer `api_key: ""` en modification (voir PR3).
