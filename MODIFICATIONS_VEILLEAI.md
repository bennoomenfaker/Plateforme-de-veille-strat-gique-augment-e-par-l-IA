# Modifications VeilleAI

Ce fichier trace les modifications réalisées sur VeilleAI (UI, démos, déploiement) afin de garder un historique lisible dans le dépôt.

## 2026-11-29 — Réorganisation fiche projet

- **Fichier** : `frontend/src/pages/projects/ProjectDetailPage.tsx`
- **Changement** : réorganisation des boutons du haut de la fiche projet en deux groupes compacts :
  - `Explorer` : Arborescence, Données brutes, Données nettoyées, Enrichissement IA, Dashboard insights, Analyse stratégique.
  - `Gérer` : Modifier, Dupliquer, Clôturer/Rouvrir, Export CSV, + Nouveau projet, Vérifier pipeline IA, séparateur, Supprimer.
- **Style** : boutons densifiés (`text-xs px-2.5 py-1.5 rounded-lg`, `gap-1.5`), navigation neutre, actions destructives isolées.
- **Déploiement** : commit poussé sur `main`, frontend reconstruit sur `/srv/veille` avec `docker compose up -d --build frontend`. Asset vérifié : `index-DBY5QJ4i.js`.

## 2026-11-29 — Projet de démonstration réel : Tunisair

Projet créé dans VeilleAI pour une démo B2B réaliste (entreprise réelle, sources publiques, aucune donnée interne inventée).

- **Nom** : `Tunisair — Hub Tunisie–Afrique & veille concurrentielle`
- **ID** : `49fe150e-f389-4b45-bb9f-33eccee73da2`
- **Type de veille** : `STRATEGIC`
- **Description** : Projet de veille stratégique pour Tunisair visant à évaluer et renforcer le positionnement de Tunis comme hub aérien entre l’Europe, la Tunisie et l’Afrique subsaharienne, tout en surveillant les signaux publics de concurrence, connectivité, partenariats et expérience passager.
- **Problématique** : Comment Tunisair peut-elle renforcer son rôle de hub en Tunisie vers l’Afrique subsaharienne, en s’appuyant sur des signaux publics fiables, tout en surveillant les mouvements de concurrents comme Royal Air Maroc et Turkish Airlines, sans confondre signaux médiatiques et performances internes non publiques ?
- **Mots-clés projet** : Tunisair, hub aérien, Afrique subsaharienne, connectivité, Royal Air Maroc, Turkish Airlines.

### Cadrage

| Objectif | Axe | Hypothèses |
|---|---|---|
| Évaluer le potentiel du hub Tunisie–Afrique subsaharienne | Connectivité et réseau — Routes, fréquences, capacités et liaisons Afrique–Europe via Tunis. | H1. La demande de connectivité entre l’Europe, Tunis et l’Afrique subsaharienne crée une opportunité de hub pour Tunisair. H2. Les contraintes de capacité, de ponctualité ou de flotte peuvent limiter la crédibilité du hub tunisien. |
| Surveiller la pression concurrentielle et les partenariats | Concurrence Maghreb/Turquie — Mouvements publics de Royal Air Maroc, Turkish Airlines et autres acteurs. | H3. Royal Air Maroc renforce son avantage hub Afrique via Casablanca sur des routes et partenariats ciblés. H4. Turkish Airlines capte des flux Afrique–Europe/Asie via Istanbul au détriment des hubs maghrébins. |
| Améliorer la proposition de valeur passager et cargo | Expérience, partenariats et cargo — Services passagers, accords interline/codeshare, cargo et fiabilité perçue. | H5. Des partenariats codeshare/interline et une offre cargo ciblée améliorent la compétitivité de Tunisair en Afrique. |

### Plans de collecte

| Hypothèse | Question | Fréquence | Période | Sources RSS | Mots-clés INCLUDE | Mots-clés EXCLUDE |
|---|---|---|---|---|---|---|
| H1 | Quels signaux publics indiquent une opportunité de hub aérien entre Tunis et l’Afrique subsaharienne ? | DAILY | 2026-11-29 → 2027-11-29 | Air Journal `https://www.air-journal.fr/feed` ; Business News Tunisie `https://businessnews.com.tn/feed/` ; Webdo Tunisie `https://www.webdo.tn/fr/feed/` | Tunisair, hub aérien, Afrique subsaharienne, connectivité, route aérienne, Tunis | tourisme balnéaire, football, météo, promotion hôtelière |
| H3 | Quels mouvements publics de Royal Air Maroc, Turkish Airlines ou autres concurrents affectent le hub Tunisie–Afrique ? | WEEKLY | 2026-11-29 → 2027-11-29 | Air Journal `https://www.air-journal.fr/feed` ; Kapitalis `https://kapitalis.com/tunisie/feed/` ; African Manager `https://africanmanager.com/feed/` | Royal Air Maroc, Turkish Airlines, Casablanca, Istanbul, codeshare, hub Afrique | football, people, météo, cinéma |
| H5 | Quels signaux publics concernent les partenariats, le cargo, la ponctualité ou l’expérience passager de Tunisair ? | MONTHLY | 2026-11-29 → 2027-11-29 | Business News Tunisie `https://businessnews.com.tn/feed/` ; Webdo Tunisie `https://www.webdo.tn/fr/feed/` ; Air Journal `https://www.air-journal.fr/feed` | Tunisair, ponctualité, cargo, partenariat, expérience passager, service client | football, people, météo |

### Notes de prudence

- Projet de démonstration basé sur **sources publiques** ; ne pas présenter de performances internes Tunisair comme observées.
- Les concurrents surveillés sont des entreprises réelles : Royal Air Maroc et Turkish Airlines. L’analyse doit rester factuelle et sourcée.
- Les plans sont actifs ; la collecte automatique dépend du cron horaire et de `next_run_at`. Nettoyage et enrichissement IA restent des déclenchements manuels dans l’état actuel du produit.

## 2026-11-29 — Refonte style eco-tourism annulée

- Demande utilisateur : annuler la refonte style inspirée d’eco-tourism (fond clair importé non souhaité) et récupérer l’ancien style violet/sombre.
- Action : restauration des fichiers frontend modifiés par le commit `30e958e` à l’état `265f074` (sauf `ProjectDetailPage.tsx` conservé pour la gestion des périmètres).
- Résultat attendu : retour au style précédent VeilleAI.

## 2026-11-29 — Périmètres & projets démo

- **Données démo nettoyées** : suppression des 20 `RawItem` et du `CollectionJob` du plan `ac6bb0d1-b6ea-4b2f-a40a-ab8397647db7` (Tunisair, concurrentiel WEEKLY) pour permettre une démonstration propre.
- **Périmètres Tunisair** (`49fe150e-f389-4b45-bb9f-33eccee73da2`) ajoutés : `Afrique subsaharienne` (GEOGRAPHIC), `Maghreb / Turquie (concurrence)` (GEOGRAPHIC), `Transport aérien & hub` (SECTORAL).
- **UI Modifier projet** : ajout d’une section “Périmètres” dans le modal (ajout/suppression via `/projects/:id/perimeters` et `/perimeters/:id`).
- **Nouveau projet réel** : `Land’Or — Export agroalimentaire vers l’Afrique subsaharienne` (`c2a2c671-308f-4c48-a292-576fa113cfef`, COMMERCIAL), 3 objectifs, 3 axes, 5 hypothèses, 3 plans DAILY/WEEKLY/MONTHLY, sources RSS publiques (African Manager, Webmanagercenter, Business News, Kapitalis), périmètres géographique/sectoriel. Sources publiques uniquement ; aucune donnée interne inventée.
