# Audit E2E — Workflow documentaire VeilleAI

Date : 2026-12-16
Périmètre : `Upload → Extraction → Qualification → REVIEW → Approbation/Refus → Enrichissement → Preuves`.
Type : audit réel local, sans modification de code, sans architecture ni Lot 4a.

## 1. Synthèse

**Résultat global : `BLOQUÉ` en aval (LLM externe indisponible).**

Le parcours amont fonctionne de bout en bout dans un vrai navigateur :
- import de 4 PDF via l'interface ;
- extraction du texte (`DONE`, 1 page par document) ;
- processing réel des 4 documents ;
- qualification automatique : **1 `KEEP`, 2 `REVIEW`, 1 `EXCLUDE`** ;
- file `/projects/:id/review` : 2 documents `REVIEW` ;
- détail consultable (PDF, motifs, texte, mots-clés, périmètre, historique) ;
- approbation d'un `REVIEW`, refus de l'autre, décisions historisées séparément ;
- la décision automatique `REVIEW` reste inchangée après décision humaine ;
- l'enrichissement lance bien un job et sélectionne uniquement les 2 documents autorisés (`KEEP` + `REVIEW` approuvé), en écartant le `REVIEW` refusé et le `EXCLUDE` ;
- les rôles et l'isolation projet sont refusés correctement côté backend.

**Le parcours s'arrête à l'enrichissement effectif** : les trois fournisseurs LLM configurent des erreurs externes (Mistral HTTP 403, Groq HTTP 404, Ollama `EAI_AGAIN`). Aucun `EnrichedItem` ni `Evidence` n'a été produit. Les étapes « enrichissement effectif » et « preuves/QCV » sont donc `BLOQUÉ` / `NON VÉRIFIABLE`, pas `PASS`.

Aucune correction de code n'a été appliquée : aucun défaut de code bloquant n'a été observé dans le workflow `REVIEW` ou dans les contrôles d'accès.

## 2. Environnement et prérequis

| Élément | Valeur observée |
|---|---|
| Date/heure des essais | 2026-12-16, environ 14:35–14:47 (heure locale machine) |
| Base | PostgreSQL locale `veille-db-1`, port `127.0.0.1:5434` |
| Backend | `node dist/main.js` sur `127.0.0.1:3000`, `STORAGE_PROVIDER=local` |
| Frontend | Vite local sur `http://127.0.0.1:5173`, proxy `/api` vers `127.0.0.1:3000` |
| Navigateur | Chromium headless Playwright 1.61.0 (déjà présent dans `backend/node_modules`) |
| Stockage PDF | Stockage local par défaut (`backend/uploads/pdfs/`) ; MinIO non utilisé |
| `.env.dev` | Non modifié ; surcharge de `DATABASE_URL` en variables de processus uniquement (hôte `db` → `127.0.0.1:5434`) |

### Projet et comptes de test créés

Création via API locale (mêmes routes que l'interface) ; projet dédié pour ne pas polluer le projet existant.

| Élément | Identifiant / valeur |
|---|---|
| Organisation principale | `00e56cab-2210-45de-892a-4dd1252d2b62` — « Audit E2E VeilleAI 1797428055634 » |
| Organisation tierce (isolation) | `2748f20b-3bc5-4bf7-8f47-11b258137906` — « Audit E2E Autre Org 1797428055634 » |
| Projet | `b3804841-7a67-4ad6-b063-21e8080fcaf2` — « Audit E2E Workflow Documentaire 2026-12-16 » |
| Analyste (`PROPRIETAIRE`) | `e4dfc510-d22d-46a0-bd1f-df67116873bb` — `audit.analyste.1797428055634@example.test` |
| Lecteur (`LECTEUR`) | `3fdd875a-c3e1-41dc-8d66-1873484c48b0` — `audit.lecteur.1797428055634@example.test` |
| Utilisateur autre organisation | `85513b0d-c17b-43ba-97b1-131374287847` — `audit.etranger.1797428055634@example.test` |
| Objectif | `4b278423-9cdb-4d66-ad93-ed6f474908c9` |
| Axe | `3de41fa8-704b-409f-b7e2-7282ffaeadf8` |
| Hypothèse | `f49377de-b23a-47f3-822e-023d66d3aede` |
| Plan de collecte | `80b69907-d10e-4c8a-92b1-2a036f5bd5fb` |

Les mots de passe de test ne sont pas reproduits dans ce document.

### Configuration de qualification

| Paramètre | Valeur |
|---|---|
| Mot-clé `REQUIRED` | `Tunisie` |
| Mot-clé `CONTEXT` | `veille strategique` |
| Mot-clé `EXCLUDED` | `recette de cuisine` |
| Périmètre `GEOGRAPHIC` | `Tunisie` |
| `auto_exclude` | `true` |
| Version de configuration qualifiée | `4` |

Note : `auto_exclude` n'a pas d'API/UI d'écriture. Pour le besoin du test `EXCLUDE`, il a été positionné directement dans `Project.qualification_config` en base locale (`{"auto_exclude": true}`). Aucune autre donnée n'a été modifiée. C'est une limite de configuration déjà connue, pas un contournement d'une règle métier.

### PDF de test

4 PDF générés localement (1 page, texte réel), puis importés via l'interface :

| Fichier | Contenu clé | Décision attendue |
|---|---|---|
| `audit-review-1.pdf` | `veille strategique`, sans `Tunisie` | `REVIEW` |
| `audit-review-2.pdf` | `veille strategique`, sans `Tunisie` | `REVIEW` |
| `audit-keep.pdf` | `veille strategique en Tunisie` | `KEEP` |
| `audit-exclude.pdf` | `recette de cuisine` | `EXCLUDE` |

## 3. Scénario exécuté

1. Créer l'organisation, l'analyste, le lecteur, l'utilisateur d'une autre organisation, le projet, l'objectif, l'axe, l'hypothèse et le plan de collecte.
2. Configurer les mots-clés, le périmètre et `auto_exclude`.
3. Ouvrir `/login` dans Chromium, se connecter avec l'analyste.
4. Ouvrir la page du plan de collecte, onglet `Upload PDF`.
5. Importer les 4 PDF un par un via le bouton `Uploader le PDF`.
6. Aller sur `/projects/:id/processed`, cliquer `Lancer le processing`.
7. Aller sur `/projects/:id/qualifications`, vérifier les décisions automatiques.
8. Aller sur `/projects/:id/review`, vérifier la file des 2 `REVIEW`.
9. Ouvrir le détail de `audit review 1`, vérifier PDF, motifs, texte, mots-clés, périmètre, historique.
10. Saisir un motif, approuver `audit review 1`.
11. Ouvrir `audit review 2`, saisir un motif, refuser.
12. Revenir sur la file et lancer explicitement `Lancer l’analyse IA des documents autorisés`.
13. Vérifier le job, les tentatives d'enrichissement, les `EnrichedItem` et les `Evidence`.
14. Vérifier que `EXCLUDE` ne peut pas être approuvé/refusé et qu'il reste exclu.
15. Vérifier que `KEEP` entre dans la sélection d'enrichissement sans décision humaine.
16. Se connecter en `LECTEUR`, ouvrir la file et un détail, vérifier les boutons masqués et les refus backend.
17. Se connecter avec l'utilisateur d'une autre organisation, ouvrir la file, vérifier l'erreur d'accès.
18. Vérifier les réponses API, l'état base, les logs backend, la console navigateur et l'état Git.

## 4. Résultats par étape

| # | Étape | Statut | Preuve clé |
|---:|---|---|---|
| 1 | Création projet / comptes / plan / configuration | **PASS** | Projet `b3804841-…`, plan `80b69907-…`, configuration v4 (`1 REQUIRED`, `1 CONTEXT`, `1 EXCLUDED`, `1` périmètre, `auto_exclude=true`) |
| 2 | Connexion navigateur analyste | **PASS** | Redirection `/home` ; capture `01-login.png` |
| 3 | Import des 4 PDF via l'interface | **PASS** | 4 messages UI `Document importe, texte extrait (1 page(s), …)` ; 161, 169, 138, 105 caractères ; capture `02-upload.png` |
| 4 | Extraction PDF | **PASS** | 4 `RawItem.metadata.pdf.status = DONE`, 1 page chacun ; `ProcessedItem.processing_status = DONE` |
| 5 | Processing réel via l'interface | **PASS** | Notification `Processing terminé : 4 traités · 0 ignorés · 0 erreurs` ; capture `03-processed.png` |
| 6 | Qualification automatique | **PASS** | 4 qualifications : `KEEP=1`, `REVIEW=2`, `EXCLUDE=1`, couverture 4/4 ; capture `04-qualifications-before.png` |
| 7 | Apparition des `REVIEW` dans la file | **PASS** | File `/projects/:id/review` : total 2, 2 en attente, titres `audit review 1` et `audit review 2` ; capture `05-review-queue.png` |
| 8 | Détail d'un `REVIEW` | **PASS** | PDF lié : HTTP `200`, `application/pdf` ; qualification auto `REVIEW`, motif `REQUIRED_MISSING` / `CONTEXT_ONLY` / `GEO_UNKNOWN`, mot-clé `veille strategique`, extrait, périmètre, historique ; capture `06-review-detail-before.png` |
| 9 | Approbation du premier `REVIEW` | **PASS** | Ligne `DocumentQualificationReview` `0cb2761f-…`, décision `APPROVED`, auteur analyste, motif enregistré ; `enrichment_eligible=true` ; `DocumentQualification.decision` reste `REVIEW` ; capture `07-review-approved.png` |
| 10 | Refus du second `REVIEW` | **PASS** | Ligne `d5abaefc-…`, décision `REJECTED`, motif obligatoire enregistré ; `enrichment_eligible=false` ; décision auto toujours `REVIEW` ; capture `08-review-rejected.png` |
| 11 | Lancement explicite de l'enrichissement | **PASS** | `POST /projects/:id/enrich` → job `84215779-47b2-4bbc-80a6-21dd5fbec698`, `total=2`, `skipped=2` (les 2 non autorisés), `processed=0`, `failed=2` ; capture `09-enrichment-review.png` |
| 12 | Enrichissement effectif du `REVIEW` approuvé | **BLOQUÉ (LLM externe)** | Tentative `83928d66-…` sur `09a483d5-…` : `FAILED_RETRYABLE` ; Mistral 403, Groq 404, Ollama `EAI_AGAIN` |
| 13 | Enrichissement effectif du `KEEP` | **BLOQUÉ (LLM externe)** | Tentative `700db738-…` sur `0fb0407d-…` : même erreur fournisseur ; le `KEEP` a bien été sélectionné sans décision humaine |
| 14 | Preuves et statut QCV | **NON VÉRIFIABLE** | `EnrichedItem = 0`, `Evidence = 0` ; aucune matière produite par le LLM pour évaluer le QCV ; capture `10-enriched-page.png` |
| 15 | Blocage `REVIEW` refusé | **PASS** | Aucune tentative d'enrichissement pour `0b3a0c89-…` ; `skipped=2` couvre refusé + exclu ; `enrichment_eligible=false` |
| 16 | Blocage `EXCLUDE` | **PASS** | `POST …/approve` et `POST …/reject` sur la qualification `677a6d4d-…` → `409` ; aucune tentative d'enrichissement ; aucun `EnrichedItem` |
| 17 | Rôle `LECTEUR` | **PASS avec réserve UX** | File lisible (`200`), boutons de décision absents du détail, message lecture seule affiché ; `POST approve` et `POST enrich` → `403` ; capture `11-lecteur.png` |
| 18 | Isolation autre organisation | **PASS** | `GET review`, `POST approve`, `POST enrich` → `403 Accès refusé à ce projet` ; page affiche l'état d'erreur et `Réessayer` ; capture `12-etranger.png` |
| 19 | Erreurs console navigateur | **PASS avec observation** | Aucun `pageerror` ; aucune erreur bloquante sur le parcours ; deux `401 /api/auth/me` attendus au chargement de `/login` non authentifié ; `403` console côté utilisateur étranger (normal) |
| 20 | Garde `EXCLUDE`/`KEEP` décision humaine | **PASS** | `KEEP` approve → `409` ; refus sans motif → `400` ; `REVIEW` sans commentaire non testé en double approbation dans ce parcours |

## 5. Preuves détaillées

### 5.1 Documents et décisions

| Document | RawItem | ProcessedItem | Qualification auto | Décision humaine | Qualification `enrichment_eligible` | Enrichissement |
|---|---|---|---|---|---|---|
| `audit review 1` | `152c13e8-8228-4c48-85ef-67d97ee37826` | `09a483d5-a182-4273-b1e3-cd080ce1529b` | `9a87f223-…` — `REVIEW`, geo `UNKNOWN`, score 0,357 | `APPROVED` (`0cb2761f-…`) | `true` | Tentative `83928d66-…` — `FAILED_RETRYABLE` (LLM) |
| `audit review 2` | `e262db95-e953-4b96-930d-945d894c64da` | `0b3a0c89-307f-41aa-8e9e-40d959c6349f` | `b05d83bd-…` — `REVIEW`, geo `UNKNOWN`, score 0,357 | `REJECTED` (`d5abaefc-…`) | `false` | Aucune tentative |
| `audit keep` | `735f4c66-f25c-478f-adec-d76330f4ba35` | `0fb0407d-9997-40da-b511-452d505e5fcd` | `16d10ef1-…` — `KEEP`, geo `DIRECT`, score 1 | Aucune | `true` | Tentative `700db738-…` — `FAILED_RETRYABLE` (LLM) |
| `audit exclude` | `5c33e682-741f-4961-b889-e232e1d06b8a` | `984028be-1156-4f6c-9f42-e64e33950f9f` | `677a6d4d-…` — `EXCLUDE`, geo `UNKNOWN`, score 0 | Aucune (refusée en `409`) | `false` | Aucune tentative |

### 5.2 Intégrité de la décision automatique et historique humain

- Les 4 `DocumentQualification` n'ont pas été modifiées ni remplacées (`superseded_by = 0` pour chacune).
- `DocumentQualificationReview` contient exactement 2 lignes :
  - `0cb2761f-52db-48f9-9049-75eecdc46aa9` — `APPROVED`, qualification `9a87f223-…`, motif « Document pertinent pour l'hypothese H1 (audit E2E). », reviewer analyste.
  - `d5abaefc-6651-4a01-bf7e-49d2510d25e1` — `REJECTED`, qualification `b05d83bd-…`, motif « Hors sujet pour l'hypothese H1 (audit E2E). », reviewer analyste.
- Détails API `GET /review/:id` :
  - approuvé : `status=APPROVED`, `enrichment_eligible=true`, `history=1` ;
  - refusé : `status=REJECTED`, `enrichment_eligible=false`, `history=1`.

### 5.3 Job d'enrichissement et tentatives

- Job `84215779-47b2-4bbc-80a6-21dd5fbec698` : `status=DONE`, `total=2`, `processed=0`, `skipped=2`, `failed=2`, `model_used=null`.
- Deux tentatives créées uniquement pour les 2 documents autorisés :
  - `83928d66-16a8-4bef-b84b-eab8175887f3` pour `audit review 1` (approuvé) ;
  - `700db738-b3fa-4179-b5f0-425a3fe0b7f8` pour `audit keep` ;
  - statut `FAILED_RETRYABLE`, erreur réelle : `LLM unavailable: Mistral: HTTP 403 — This model is not available in your subscription tier; Groq: HTTP 404 — The model llama-3.3-70b-versatile does not exist or you do not have access to it; Ollama: EAI_AGAIN — getaddrinfo EAI_AGAIN ollama`.
- `EnrichedItem` : **0** pour ce projet.
- `Evidence` : **0** pour ce projet.
- Logs backend : `Mistral API unavailable, trying next...`, `Groq API unavailable, trying next...`, job terminé `0 enrichis, 2 ignorés, 2 erreurs`.

### 5.4 Contrôles HTTP et permissions

| Requête | Compte | Statut | Réponse clé |
|---|---|---:|---|
| `GET /projects/:id/qualifications/review` | Analyste | `200` | 2 lignes : `audit review 2` `REJECTED` non éligible, `audit review 1` `APPROVED` éligible |
| `GET /projects/:id/qualifications/review` | Lecteur | `200` | File lisible (total 2) |
| `GET /projects/:id/qualifications/review` | Autre organisation | `403` | `Accès refusé à ce projet` |
| `POST …/review1/approve` | Analyste | `201` (créé) | Décision `APPROVED` créée une fois |
| `POST …/review2/reject` | Analyste | `201` (créé) | Décision `REJECTED` créée une fois |
| `POST …/review2/approve` | Lecteur | `403` | `Accès en lecture seule — modification non autorisée pour votre rôle` |
| `POST …/review2/approve` | Autre organisation | `403` | `Accès refusé à ce projet` |
| `POST /projects/:id/enrich` | Lecteur | `403` | Accès en lecture seule |
| `POST /projects/:id/enrich` | Autre organisation | `403` | Accès refusé à ce projet |
| `POST …/exclude/approve` | Analyste | `409` | `Un document EXCLUDE ne peut pas être validé directement…` |
| `POST …/exclude/reject` | Analyste | `409` | Même message |
| `POST …/keep/approve` | Analyste | `409` | `Seuls les documents qualifiés REVIEW peuvent recevoir une décision humaine.` |
| `POST …/review1/reject` sans commentaire | Analyste | `400` | `Un motif est obligatoire pour refuser un document.` |
| `GET /api/uploads/raw-item/152c13e8…/file` | Analyste navigateur | `200` | `application/pdf` |

### 5.5 Captures

Toutes dans `docs/audit_e2e_captures/` :

- `01-login.png` — page de connexion ;
- `02-upload.png` — 4 PDF importés et texte extrait ;
- `03-processed.png` — processing terminé (4 traités) ;
- `04-qualifications-before.png` — décisions automatiques KEEP/REVIEW/EXCLUDE ;
- `05-review-queue.png` — file des 2 `REVIEW` ;
- `06-review-detail-before.png` — détail avant décision ;
- `07-review-approved.png` — `audit review 1` approuvé, décision auto toujours `REVIEW` ;
- `08-review-rejected.png` — `audit review 2` refusé, décision auto toujours `REVIEW` ;
- `09-enrichment-review.png` — file après enrichissement (`1 approuvé`, `1 refusé`), notification `2 ignorés, 2 erreurs` ;
- `10-enriched-page.png` — page enrichissement vide (`0` item enrichi) ;
- `11-lecteur.png` — vue `LECTEUR` sans boutons de décision, message lecture seule ;
- `12-etranger.png` — état `Accès refusé à ce projet`.

## 6. Anomalies et observations

| Priorité | Anomalie / observation | Fichier / route concerné | Impact |
|---|---|---|---|
| **BLOQUANT (environnement)** | Enrichissement effectif impossible : Mistral HTTP 403 (« model is not available in your subscription tier »), Groq HTTP 404 (modèle `llama-3.3-70b-versatile` absent/inaccessible), Ollama `EAI_AGAIN` (hôte `ollama` non résolu / service non lancé) | `backend/src/ai-enrichment/llm-provider.service.ts` ; `POST /projects/:projectId/enrich` | `processed=0`, `failed=2`, aucun `EnrichedItem`, aucune `Evidence`, QCV non vérifiable. Cause externe/configuration locale, pas régression du workflow `REVIEW`. |
| **P3 — UX** | Un `LECTEUR` voit encore le bouton « Lancer l’analyse IA des documents autorisés » sur `/review` ; le backend le refuse correctement en `403` | `frontend/src/pages/projects/ProjectReviewPage.tsx` (bouton d'enrichissement non conditionné à `canDecide`) | Confusion possible ; aucune faille d'accès. |
| **P3 — UX** | Pour un utilisateur hors projet, l'état « Accès refusé à ce projet » n'apparaît qu'après environ **6,6 s** (plusieurs tentatives automatiques de la requête) ; la page reste sur « Chargement… » entre-temps | `frontend/src/pages/projects/ProjectReviewPage.tsx` (requête React Query sans désactivation des tentatives sur `403`) | Retour utilisateur lent, pas de blocage fonctionnel. |
| **P3 — UX / configuration** | `auto_exclude` (et plus généralement `qualification_config`) n'a pas d'API/UI d'écriture ; il a fallu l'écrire directement en base locale pour tester `EXCLUDE` | Configuration qualification projet | Limite de configuration connue ; non liée à la validation humaine. |
| **Observation** | Deux messages console `401 /api/auth/me` au chargement de `/login` non authentifié | Amorçage de session frontend | Comportement attendu, non bloquant. Aucun `pageerror` sur le parcours. |

## 7. Corrections minimales appliquées

**Aucune.** Aucun code applicatif, schéma Prisma, migration ou configuration d'environnement n'a été modifié pendant cet audit.

Changements hors code pendant l'audit :
- génération locale du client Prisma (`npx prisma generate`, sortie `backend/generated/prisma`) et build local `dist` déjà ignoré par Git ;
- création de données de test dans la base locale (organisation, comptes, projet, plan, qualifications, reviews, job/attempts) ;
- dépôt de 4 PDF de test dans `backend/uploads/pdfs/` (stockage local) ;
- ajout du présent rapport et des captures `docs/audit_e2e_captures/`.

## 8. Limites de l'audit

- La chaîne `Enrichissement effectif → Preuves → QCV` n'a pas pu être démontrée à cause de l'indisponibilité des fournisseurs LLM configurés. Aucun `EnrichedItem` ni `Evidence` n'existe pour ce projet.
- Un seul fournisseur de stockage local a été utilisé ; MinIO n'a pas été testé dans ce parcours.
- Un seul rôle en lecture seule (`LECTEUR`) et un seul utilisateur externe ont été testés ; les rôles `MANAGER` et `EQUIPE_VEILLE` n'ont pas été rejoués dans le navigateur.
- Le verrou anti-concurrence (`409` si job `RUNNING`) et l'idempotence d'une double approbation ne sont couverts que par les tests automatisés existants, pas par une manipulation simultanée réelle dans ce parcours.
- Les états vides/erreur n'ont été vérifiés que pour la file `REVIEW` et la page enrichissement ; pas pour tous les écrans.
- Aucun PDF scanné / OCR n'a été testé.
- Le script Playwright utilisé est un script auditeur ponctuel non ajouté comme infrastructure de test frontend.
- Les données locales de test et les PDF importés n'ont pas été supprimés (aucune suppression destructive).

## 9. Confirmation finale

- **Aucun commit, aucun push, aucun déploiement, aucune connexion SSH, aucune action sur la production.**
- `backend/.env` et `backend/.env.dev` **non modifiés** (`git diff` vide sur ces fichiers) ; aucun secret affiché dans le rapport.
- **Aucune migration, aucun changement de schéma Prisma.**
- **Lot 4a non commencé.**
- Les changements locaux antérieurs ont été préservés.
- État Git final : uniquement les changements antérieurs non commités, plus ce rapport et le dossier `docs/audit_e2e_captures/` ; les artefacts d'exécution locaux (`backend/uploads/`, `backend/dist/`, client Prisma généré) restent locaux.
