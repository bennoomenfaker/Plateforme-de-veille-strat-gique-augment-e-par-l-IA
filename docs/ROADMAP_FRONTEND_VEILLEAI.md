# Roadmap frontend VeilleAI

Date : 2026-12-16
Base : audit fonctionnel `docs/AUDIT_FRONTEND_FONCTIONNEL_VEILLEAI.md`.

## 1. Fonctionnalités terminées (vérifiées ou corrigées)

- Authentification, session, profil, organisations, invitations, rôles de membres.
- Projets : création, modification, clôture, duplication, suppression, cadrage (objectifs, axes, hypothèses), plans de collecte, périmètres.
- Collecte : sources RSS/WEB/PDF/API/Document, fréquences, lancement manuel, suivi des jobs, bruit/doublons.
- Upload documentaire, traitement, qualification automatique, configuration des mots-clés/concurrents, étiquettes.
- **Validation humaine REVIEW** : file, détail, approbation/refus motivés, historique, contrôle d'accès.
- Enrichissement IA : lancement, progression, annulation, relance des échecs, synthèse.
- Preuves, QCV, analyses, insights, tendances, signaux faibles, anomalies, dashboards.
- Rapports HTML (affichage/téléchargement), alertes avec étiquetage non QCV.
- Copilote IA : suggestions, reformulation avec erreurs visibles, génération, chat, `projectId` contrôlé.
- Registre de fiabilité des sources avec overrides projet.
- Administration (utilisateurs, organisations, logs, pipeline).

## 2. Fonctionnalités restantes et dépendances backend

| Priorité | Fonctionnalité | Dépendance backend | Action |
|---|---|---|---|
| P1 | Parties prenantes (stakeholders) | API CRUD existante | Ajouter un écran/section dans la fiche projet ; retirer la promesse du wizard |
| P1 | Enrichissement par plan | Route `POST /collection-plans/:planId/enrich` existante | Ajouter un bouton dans la page plan de collecte |
| P1 | Aperçu PDF depuis les données brutes | Route `GET /uploads/raw-item/:id/file` existante | Ajouter un lien « Ouvrir » dans `ProjectRawItemsPage` |
| P1 | Configuration QCV (`Project.qcv_config`) | Aucune route de lecture/écriture | Décision métier sur les champs éditables, puis API + écran |
| P2 | Statut de membre (`PATCH .../status`) et régénération des codes d'organisation | Routes existantes | Ajouter des actions dans `OrganisationPage` |
| P2 | Synthèse des tentatives d'enrichissement | Route `enrichment-attempts` existante | Ajouter un panneau ou un onglet dans l'écran d'enrichissement |
| P2 | Édition d'un plan/source existant | Routes `PUT plan`, `PATCH source` existantes | Exposer la modification dans `CollectionPlanDetailPage` |
| P2 | Liens alerte → document concerné | `Alert` ne stocke pas de document | Décision + migration additive éventuelle, puis lien frontend |
| P2 | Libellé « Confiance » de la fiche enrichie | Aucun | Renommer en « Confiance de génération (LLM) » pour éviter la confusion QCV |
| P2 | Lien vers les concurrents depuis la fiche projet | API existante | Raccourci vers la configuration de qualification |
| P3 | Historique des rapports | Aucun modèle de persistance | Décision métier puis schéma/API/écran |
| P3 | Validation REVIEW en masse, notifications, tâches planifiées | Non implémenté | Décision métier avant développement |
| P3 | Nettoyage lint frontend (228 problèmes, surtout `no-explicit-any`) | Aucun | Chantier séparé de typage progressif |
| P3 | Tests frontend automatisés | Aucun runner installé | Choisir un outil (Vitest/Testing Library) puis couvrir les parcours critiques |

## 3. Dépendances transverses

- Toute évolution de `DocumentQualificationReview` ou de la règle d'éligibilité doit rester centralisée dans `qualification-review.policy.ts` et `AiEnrichmentService`.
- Toute nouvelle route devra appeler `OrgAccessService` côté backend et rester scopée projet.
- Aucun faux paramètre frontend ne doit être ajouté sans route backend réelle.
