# Roadmap frontend VeilleAI

Date : 2026-12-24 (mise à jour)
Base : audit fonctionnel `docs/AUDIT_FRONTEND_FONCTIONNEL_VEILLEAI.md`.

## 1. Fonctionnalités terminées (vérifiées ou implémentées)

- Authentification, session (cookies `HttpOnly` + CSRF), profil, organisations, invitations, rôles de membres.
- **Organisation (`OrganisationPage`)** : changement de statut membre (`ACTIF` / `EN_ATTENTE` / `DESACTIVE`) et régénération des codes confidentiels d'adhésion.
- Projets : création, modification, clôture, duplication, suppression, cadrage (objectifs, axes, hypothèses), plans de collecte, périmètres.
- **Parties prenantes (stakeholders)** : panneau `StakeholdersPanel` intégré à la fiche projet (`cadrage`) relié au CRUD backend existant, plus raccourci vers les concurrents/seuils QCV.
- Collecte : sources RSS/WEB/PDF/API/Document, fréquences, lancement manuel, suivi des jobs, bruit/doublons.
- **Plans de collecte (`CollectionPlanDetailPage`)** : bouton « Enrichir ce plan (IA) » (`POST /collection-plans/:planId/enrich`), édition inline d'un plan (`PUT /collection-plans/:planId`) et d'une source (`PATCH /collection-plans/:planId/sources/:sourceId`).
- **Données brutes (`ProjectRawItemsPage`)** : aperçu authentifié des documents stockés (`GET /uploads/raw-item/:rawItemId/file`) via blob et correction des libellés accentués.
- Upload documentaire, traitement, qualification automatique, configuration des mots-clés/concurrents/QCV, étiquettes.
- **Validation humaine REVIEW** : file, détail, approbation/refus motivés, historique, contrôle d'accès.
- **Évaluation CRAAP V1** : liste, détail, revue humaine intégrée aux documents traités.
- **Enrichissement IA (`ProjectEnrichedItemsPage`)** : lancement, progression, annulation, relance des échecs, libellé « Confiance LLM » clarifié (≠ QCV), et panneau de synthèse des tentatives (`GET /projects/:projectId/enrichment-attempts`).
- **Synthèse stratégique (`StrategicInsightsPanel`)** : cartes de synthèse 2×2/4 colonnes (Opportunités, Menaces, Risques, Avantages) et arbitrage humain (`PROPOSED` / `VALIDATED` / `REJECTED` via `PATCH /insight-engine/strategic/:projectId/:insightId/status`).
- **Signaux faibles & tendances (`WeakSignalsPanel`)** : onglet dédié dans le dashboard insights avec décomposition des 4 sous-scores (nouveauté, croissance, multi-sources, fréquence) et bouton de détection.
- **Rapport décisionnel & cadrage (`ProjectDecisionReportPage`, `/projects/:id/report`)** : dossier complet connecté à `GET /reports/project/:projectId/decision-brief` (cadrage, SWOT sourcé, signaux faibles + graphique, tendances, QCV, CRAAP/bruit séparés, plan d'actions déterministe, impression PDF et export HTML).
- Design tokens CSS (`frontend/src/index.css`), styles d'impression `@media print`, sidebar harmonisée (`Layout.tsx`).
- Preuves, QCV, analyses, insights, dashboards, alertes avec étiquetage non QCV, copilote IA, registre de fiabilité des sources, administration.

## 2. Fonctionnalités restantes et dépendances backend

| Priorité | Fonctionnalité | Dépendance backend | Action |
|---|---|---|---|
| P2 | Liens alerte → document concerné | `Alert` ne stocke pas de document | Décision + migration additive éventuelle, puis lien frontend |
| P3 | Historique des rapports | Aucun modèle de persistance (`Report` à câbler) | Décision métier puis schéma/API/écran |
| P3 | Validation REVIEW en masse, notifications, tâches planifiées | Non implémenté | Décision métier avant développement |
| P3 | Nettoyage lint frontend (surtout `no-explicit-any`) | Aucun | Chantier séparé de typage progressif |
| P3 | Tests frontend automatisés | Aucun runner installé | Choisir un outil (Vitest/Testing Library) puis couvrir les parcours critiques |

## 3. Dépendances transverses

- Toute évolution de `DocumentQualificationReview` ou de la règle d'éligibilité doit rester centralisée dans `qualification-review.policy.ts` et `AiEnrichmentService`.
- Toute nouvelle route devra appeler `OrgAccessService` côté backend et rester scopée projet.
- Aucun faux paramètre frontend ne doit être ajouté sans route backend réelle.
- Les indicateurs restent strictement séparés (Qualification ≠ QCV ≠ CRAAP ≠ Signaux faibles ≠ Bruit).
