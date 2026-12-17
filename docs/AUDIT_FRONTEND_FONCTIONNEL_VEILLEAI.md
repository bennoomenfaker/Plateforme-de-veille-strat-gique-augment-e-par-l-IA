# Audit fonctionnel frontend ↔ backend — VeilleAI

Date : 2026-12-16
Méthode : lecture du code réel (contrôleurs Nest, `frontend/src/services/api.ts`, pages et composants), vérification des appels réels, des DTO et des états. Aucune fonctionnalité n'est déclarée « Fonctionnel » sur la seule base de l'existence d'un composant ou d'une route.

Valeurs de la colonne Frontend : `Fonctionnel`, `Partiel`, `Présent mais non connecté`, `Absent`, `Non vérifiable`.
Colonne « Test réel » : tests automatisés exécutés ou vérification de compilation ; aucun parcours navigateur cliqué n'est prétendu.

## 1. Matrice de diagnostic

| Fonctionnalité | Backend | API | Frontend | Test réel | Problème |
|---|---|---|---|---|---|
| **Lot A — Authentification et organisation** | | | | | |
| Connexion / déconnexion | Fonctionnel | Fonctionnel (`/auth/login`, `/auth/logout`) | Fonctionnel (LoginPage, AuthContext) | Build/tsc | — |
| Rafraîchissement de session | Fonctionnel | Fonctionnel (`/auth/refresh`) | Fonctionnel (intercepteur 401) | Build/tsc | — |
| Profil utilisateur (nom, mot de passe, avatar) | Fonctionnel | Fonctionnel | Fonctionnel (ProfilePage) | Build/tsc | — |
| Inscription / invitation / reset mot de passe | Fonctionnel | Fonctionnel | Fonctionnel (pages auth) | Build/tsc | — |
| Organisations : membres, invitation, révocation | Fonctionnel | Fonctionnel | Fonctionnel (OrganisationPage) | Build/tsc | — |
| Changer le rôle d'un membre | Fonctionnel | `PATCH /organisations/:id/membres/:memberId/role` | **Corrigé** : sélecteur de rôle ajouté | Build/tsc | Était absent de l'écran avant correction |
| Changer le statut d'un membre (`ACTIF`/`DESACTIVE`) | Fonctionnel | `PATCH /organisations/:id/membres/:memberId/status` | Absent | Lecture code | Route backend sans interface |
| Régénérer les codes d'invitation | Fonctionnel | `POST /organisations/:id/regenerate-codes` | Absent | Lecture code | Route backend sans interface |
| **Lot B — Gestion des projets** | | | | | |
| Création de projet (assistant multi-étapes) | Fonctionnel | Fonctionnel | Fonctionnel (CreateProjectWizard) | Build/tsc | — |
| Modification projet (nom, description, problématique, type, mots-clés, périmètres) | Fonctionnel | `PUT /projects/:id` + routes périmètres | Fonctionnel (ProjectDetailPage) | Build/tsc | `projectsService.update` utilise `PATCH` alors que le backend expose `PUT` ; la page utilise `api.put` directement |
| Suppression / clôture / réouverture / duplication / archivage | Fonctionnel | Fonctionnel | Fonctionnel | Build/tsc | — |
| Objectifs, axes, hypothèses | Fonctionnel | Fonctionnel | Fonctionnel (ProjectDetailPage, wizard) | Build/tsc | — |
| Questions de veille / plans de collecte | Fonctionnel | Fonctionnel | Fonctionnel | Build/tsc | — |
| Concurrents | Fonctionnel | CRUD `/projects/:id/competitors` | Partiel | Lecture code | Accessible uniquement via l'écran Configuration de qualification, pas depuis la fiche projet |
| Parties prenantes (`stakeholders`) | Fonctionnel | CRUD `/projects/:id/stakeholders` | Absent | Lecture code | Le wizard indique qu'elles sont ajoutables « depuis la page projet », mais aucun écran ne le fait |
| **Lot C — Collecte** | | | | | |
| Plans de collecte, sources RSS/WEB/PDF/API/Document, fréquence | Fonctionnel | Fonctionnel | Fonctionnel (CollectionPlanDetailPage, wizard) | Build/tsc | — |
| Activation/désactivation d'un plan ou d'une source | Fonctionnel | `PUT /collection-plans/:id`, `PATCH .../sources/:sourceId` | Partiel | Lecture code | L'édition du plan/source n'est pas exposée dans la page détail (ajout/suppression seulement) |
| Lancement manuel + polling progression | Fonctionnel | Fonctionnel | Fonctionnel | Build/tsc | — |
| Historique des collectes / jobs / erreurs | Fonctionnel | Fonctionnel | Fonctionnel (onglet Jobs) | Build/tsc | — |
| Doublons et bruit | Fonctionnel | `/projects/:id/noise-stats` | Fonctionnel (ProjectNoisePage) | Build/tsc | — |
| **Lot D — Upload et traitement documentaire** | | | | | |
| Upload PDF/DOCX/TXT/MD/CSV | Fonctionnel | `POST /uploads/pdf` | Fonctionnel (CollectionPlanDetailPage, onglet Upload) | Lecture code + build | — |
| Extraction texte, PDF invalides/sans texte, statuts | Fonctionnel | Statut retourné par upload et métadonnées | Fonctionnel | Lecture code | — |
| Aperçu / téléchargement sécurisé | Fonctionnel | `GET /uploads/raw-item/:id/file` | Partiel | Lecture code | L'écran de revue ouvre le PDF ; la page Données brutes n'affiche qu'un nom de fichier, pas de lien d'aperçu |
| Traitement (processing) | Fonctionnel | `/projects/:id/process` | Fonctionnel (ProjectProcessedItemsPage) | Build/tsc | — |
| Qualification automatique après traitement | Fonctionnel | Pipeline + `/projects/:id/qualify` | Fonctionnel (ProjectQualificationsPage) | Jest backend | — |
| Validation humaine REVIEW | Fonctionnel | **Ajouté** : file/détail/approve/reject | **Ajouté** : ProjectReviewPage | Jest 16 + build | Nouveau chantier |
| **Lot E — Qualification** | | | | | |
| Décisions KEEP/REVIEW/EXCLUDE, motifs, scores descriptifs | Fonctionnel | `/projects/:id/qualifications*` | Fonctionnel | Jest backend | — |
| Matching REQUIRED/CONTEXT/EXCLUDED, géo, concurrents | Fonctionnel | Exposé dans le détail | Fonctionnel | Jest backend | — |
| Historique de qualification | Fonctionnel | Exposé dans le détail | Fonctionnel | Jest backend | — |
| Décision humaine | Fonctionnel | Ajouté | Ajouté (ProjectReviewPage) | Jest 16 | — |
| **Lot F — Enrichissement IA** | | | | | |
| Lancement enrichissement projet + suivi/annulation | Fonctionnel | Fonctionnel | Fonctionnel (ProjectEnrichedItemsPage) | Build/tsc | — |
| Relance des échecs temporaires (`retry-failed`) | Fonctionnel | `POST /projects/:id/enrich/retry-failed` | **Corrigé** : bouton « Relancer les échecs » ajouté | Build/tsc | Route backend sans bouton avant correction |
| Synthèse des tentatives (`enrichment-attempts`) | Fonctionnel | `GET /projects/:id/enrichment-attempts` | Absent | Lecture code | Route backend sans interface dédiée |
| Résumé, entités, topics, sentiment, pertinence, impact | Fonctionnel | Exposé dans `/enriched-items` | Fonctionnel | Build/tsc | — |
| Enrichissement par plan | Fonctionnel | `POST /collection-plans/:planId/enrich` | Absent | Lecture code | Route backend sans bouton |
| **Lot G — Preuves et QCV** | | | | | |
| Liste des preuves, citation, source, fiabilité, polarité, vérification | Fonctionnel | `/projects/:id/evidence*` | Fonctionnel (onglet Preuves du dashboard insights) | Build/tsc | — |
| Synthèse QCV, statut, motif, score pondéré | Fonctionnel | `/hypothesis-evaluations`, `/evidence/summary` | Fonctionnel (AnalysePage, ProjectDetailPage, dashboard insights) | Build/tsc | — |
| Distinction fiabilité source / pertinence / QCV | — | — | Partiel | Lecture code | La page Preuves affiche les compteurs et grades ; l'affichage de `confidence_score` reste présenté « Confiance » sur la fiche enrichie, à renommer pour éviter la confusion avec le QCV |
| **Lot H — Analyse stratégique** | | | | | |
| Tendances, signaux faibles, anomalies, insights | Fonctionnel | `/insight-engine/*` | Fonctionnel (DashboardPage, ProjectInsightDashboardPage) | Build/tsc | — |
| Insights par hypothèse, historique, déduplication | Fonctionnel | Fonctionnel | Partiel | Jest backend | La déduplication est backend ; l'écran affiche les insights sans vue d'historique dédiée |
| **Lot I — Dashboard et statistiques** | | | | | |
| Indicateurs projet, volumes collectés/traités/qualifiés/enrichis | Fonctionnel | `/analyse/user-dashboard`, `/processing-stats`, `/qualifications/summary`, `/enrichment-stats` | Fonctionnel | Build/tsc | Volumes réels issus du backend |
| Preuves, QCV, tendances, signaux, alertes | Fonctionnel | Fonctionnel | Fonctionnel | Build/tsc | — |
| **Lot J — Rapports et alertes** | | | | | |
| Génération / affichage / téléchargement du rapport | Fonctionnel | `/reports/project/:id/html|download` | Fonctionnel | Build/tsc | — |
| Historique des rapports | Absent | Absent | Absent | Lecture code | Aucun modèle de persistance des rapports |
| Liste, lecture, lecture globale des alertes | Fonctionnel | `/alertes*` | Fonctionnel (AlertesPage) | Build/tsc | — |
| Étiquetage « non QCV » des alertes | Fonctionnel | Messages d'alerte explicites (P0.5) | **Corrigé** : badge « Indicateur non QCV » ajouté | Build/tsc | — |
| Liens vers les documents concernés | Partiel | Alerte sans identifiant de document (`Alert` n'a que `projectId`) | Partiel | Lecture code | Lien vers le projet uniquement ; un lien document nécessite une décision + schéma |
| **Lot K — Copilote IA** | | | | | |
| Suggestions, reformulation, génération, chat | Fonctionnel | `/ai-copilot/*` sécurisé (P0.4) | Fonctionnel | Build/tsc | — |
| Transmission du `projectId` | Fonctionnel | Optionnel, contrôlé si fourni | Corrigé en P0 | Build/tsc | Le rendre obligatoire est une décision métier en attente |
| Gestion visible des erreurs `RefineButton` | Fonctionnel (502 contrôlé) | `POST /ai-copilot/refine` | **Corrigé** : `catch` silencieux remplacé par l'affichage du message | Build/tsc | Le message d'erreur est désormais visible sous le bouton |
| **Lot L — Configuration et administration** | | | | | |
| Registre des sources, notes, overrides projet | Fonctionnel | `/source-registry*` | Fonctionnel (ProjectSourceReliabilityPage) | Build/tsc | — |
| Configuration des plans (mots-clés REQUIRED/CONTEXT/EXCLUDED, concurrents) | Fonctionnel | `/projects/:id/keywords|competitors` | Fonctionnel (ProjectQualificationConfigPage) | Build/tsc | — |
| Définitions d'étiquettes | Fonctionnel | `/projects/:id/tag-definitions` | Fonctionnel (ProjectTagDefinitionsPage) | Build/tsc | — |
| Configuration QCV (`Project.qcv_config`) | Partiel | Lecture par le service uniquement, aucune route d'écriture | Absent | Lecture code | Configuration lue en base mais non modifiable par l'API/UI : aucun faux paramètre frontend créé |
| Administration (utilisateurs, organisations, logs, pipeline) | Fonctionnel | `/admin/*` | Fonctionnel (AdminPage) | Build/tsc | — |

## 2. Écarts corrigés pendant cette mission

1. **`RefineButton`** : `catch` silencieux supprimé, message d'erreur lisible affiché sous le bouton (`formatApiError`).
2. **Relance des échecs d'enrichissement** : méthode API `retryFailed` ajoutée et bouton « Relancer les échecs » dans `ProjectEnrichedItemsPage`.
3. **Changement de rôle d'un membre** : sélecteur de rôle ajouté dans `OrganisationPage` (réservé au propriétaire), appel réel `PATCH /organisations/:id/membres/:memberId/role`.
4. **Alertes** : badge explicite « Indicateur non QCV » ajouté à chaque alerte.
5. **Écran de validation humaine REVIEW** : nouvelle page, route, liens, appels API réels.

## 3. Problèmes restants (non corrigés faute de règle ou de contrat backend)

- **Liens alerte → document** : impossible sans identifier un `processed_item_id`/`raw_item_id` dans `Alert` (décision + migration éventuelle).
- **Configuration QCV** : `qcv_config` existe en base et est lu par l'enrichissement/les preuves, mais aucune route de lecture/écriture ni écran. Décision requise sur la forme de l'édition.
- **Parties prenantes** : backend complet, aucune interface ; le texte du wizard promet une action inexistante sur la page projet.
- **Enrichissement par plan** : route backend sans bouton frontend.
- **Statut de membre / régénération des codes d'organisation** : routes backend sans interface.
- **`projectsService.update`** : méthode API en `PATCH` alors que le backend expose `PUT` ; les écrans utilisent `api.put` directement, mais la méthode exportée est trompeuse.
- **Affichage « Confiance »** sur la fiche enrichie : libellé ambigu vis-à-vis du QCV.
- **Page Données brutes** : pas de lien d'aperçu du fichier téléversé.
- **Historique des rapports** : inexistant côté backend.
- **Lint frontend** : `npm run lint` échoue avec 228 problèmes (224 erreurs, 4 avertissements), majoritairement `@typescript-eslint/no-explicit-any` préexisting ; ce n'est pas un critère de build (`vite build` passe).

## 4. Tests réalisés

- **Backend** : suite Jest complète exécutée — **83 suites passées, 4 ignorées ; 664 tests passés, 24 ignorés ; 0 échec**. Dont nouvelle suite `16-human-review.spec.ts` et tests P0 enrichissement.
- **Backend TypeScript** : `npx tsc --noEmit` sans erreur.
- **Backend build** : `npm run build` (`nest build`) réussi.
- **Frontend TypeScript** : `npx tsc -b` sans erreur.
- **Frontend build** : `npm run build` (`tsc -b && vite build`) réussi.
- **Frontend tests automatisés** : **aucun runner de test installé** dans `frontend/package.json` (ni Vitest, ni Jest, ni Playwright frontend). Aucun parcours navigateur n'a donc été exécuté ; les comportements frontend sont vérifiés par compilation et lecture du code uniquement.
