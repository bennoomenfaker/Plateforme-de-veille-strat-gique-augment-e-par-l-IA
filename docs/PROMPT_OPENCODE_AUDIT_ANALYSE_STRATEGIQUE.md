# Mission OpenCode — Audit en lecture seule des modules d'analyse stratégique

Date : 2026-12-17
Objet : cartographier l'existant (`insight-engine`, `alertes`, `reports`, `analyse`, `ai-copilot`, `hypotheses`)
avant de cadrer un lot « analyse stratégique : signaux faibles, opportunités, menaces, alertes,
recommandations, plans d'action ».
Type : audit uniquement. **Aucune implémentation, aucune migration, aucun nouveau moteur.**

## 1. Règles absolues

- Travail local uniquement.
- Aucun déploiement, aucune connexion SSH, aucune modification de production.
- Ne jamais modifier `backend/.env`, `.env.dev`, `.env` ou `JWT_SECRET`.
- Ne jamais afficher ni journaliser de secret.
- Aucun commit, aucun push, aucune réinitialisation Git.
- Ne modifier aucun fichier backend, frontend, schéma Prisma, migration ou donnée.
- Ne rien supprimer. Ne pas modifier les données de test existantes.
- Ne lancer aucun serveur, aucun test, aucun appel LLM, aucun accès réseau.
- Interdiction d'ajouter LangChain, LangGraph, Hexabot ou tout autre framework.
- Seule création autorisée : un document d'audit dans `docs/`.
- Ne rien décider à la place de l'utilisateur : remonter les arbitrages.

## 2.État Git : preuve de préservation

- Exécuter `git status --short` et `git diff --stat` AVANT toute lecture ou création.
- Conserver la sortie complète (fichier temporaire ou section du livrable).
- À la fin de l'audit, exécuter à nouveau `git status --short` et `git diff --stat`.
- Comparer les deux états fichier par fichier.
- Distinguer explicitement :
  - les modifications préexistantes (non produites par l'audit) ;
  - le ou les fichiers créés par l'audit (uniquement dans `docs/`) ;
  - toute modification inattendue, qui doit être signalée comme incident.
- Le livrable doit contenir la liste avant/après et la conclusion : « aucun fichier applicatif modifié » ou l'écart constaté.

## 3. Base locale : lecture minimale

- Privilégier l'inspection du schéma Prisma et du code source.
- La lecture SQL n'est autorisée que si elle est indispensable pour répondre à une question.
- Dans ce cas : lecture seule (`SELECT` uniquement), aucune écriture, aucune création de table.
- Ne pas exposer de données sensibles (emails, noms, secrets, jetons, contenu personnel).
- Fournir des comptages ou des exemples anonymisés, pas des lignes brutes identifiantes.

## 4. Contexte technique

- Backend : NestJS + TypeScript + Prisma + PostgreSQL (`veille-db-1`).
- Frontend : React + Vite + TypeScript.
- Modules concernés : `backend/src/insight-engine`, `alertes`, `reports`, `analyse`, `ai-copilot`, `hypotheses`.
- Existant à réutiliser : `llm-provider.service.ts`, `quote-verification.ts`, `Evidence`,
  `DocumentQualification`, `HypothesisEvaluation`, `SourceRegistry`.
- Lot 4a-2 CRAAP : cadré dans `docs/AUDIT_CRAAP_LOT_4A_2.md`, `docs/CADRAGE_FONCTIONNEL_LOT_4A_2.md`,
  `docs/PROPOSITION_TECHNIQUE_LOT_4A_2.md`, `docs/PLAN_IMPLEMENTATION_LOT_4A_2.md`.
  Non implémenté, prioritaire. L'audit stratégique ne doit pas le retarder.

## 5. Documents de référence à lire avant de commencer

- `docs/ROADMAP_ANALYTIQUE_VEILLEAI.md`
- `docs/METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- `docs/FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- `docs/AUDIT_CADRAGE_LOT_4A_PIPELINE_ANALYTIQUE.md`
- `docs/AUDIT_CRAAP_LOT_4A_2.md`
- `docs/PROPOSITION_TECHNIQUE_LOT_4A_2.md`
- `docs/ARCHITECTURE_CIBLE_VEILLEAI.md`

## 6. Questions à traiter

1. Inventaire réel : fichiers, contrôleurs, routes, services et specs des modules
   `insight-engine`, `alertes`, `reports`, `analyse`, `ai-copilot`, `hypotheses`.
2. Quels services sont réellement appelés par les contrôleurs ?
   Quels services ne sont jamais invoqués ? Fournir les preuves (fichier + ligne).
3. Modèles Prisma lus et écrits par chaque module.
4. Méthodes actuelles de détection : `weak-signal`, `trend-detection`, `anomaly-detection`,
   `hypothesis-insight`. Décrire les formules et seuils réellement codés.
5. Séparation réel vs proposé : ce qui est déterministe, ce qui passe par le LLM
   (`llm-provider.service.ts`), ce qui est absent.
6. Dépendances entre modules : qui appelle qui, entrées, sorties, effets de bord.
7. Liens avec qualification, CRAAP (absent aujourd'hui), `Evidence` et QCV.
8. Doublons ou moteurs concurrents. Risque de créer un second moteur si on ajoute
   LangChain, LangGraph, Hexabot ou un nouveau module.
9. Ce qui manque pour la chaîne cible : signaux → hypothèse → opportunité/menace
   → alerte → rapport/recommandation/plan d'action → validation humaine.
10. Risques : sécurité, multi-tenant, permissions (rôles `PROPRIETAIRE`, `MANAGER`,
    `EQUIPE_VEILLE`, `LECTEUR`), concurrence, données manquantes.
11. Points d'arbitrage à remonter à l'utilisateur. Ne rien décider à sa place.

## 7. Livrable

Créer `docs/AUDIT_ANALYSE_STRATEGIQUE_MODULES_EXISTANTS.md` avec :

- état Git avant/après, fichier par fichier ;
- résultats de lecture base locale (ou mention « non nécessaire ») ;
- inventaire et cartographie ;
- preuves fichier + ligne ;
- écarts avec l'architecture cible ;
- recommandation de réutilisation, sans développement ;
- questions ouvertes.

## 8. Interdits

- Aucune implémentation, migration, correction de code ou new feature.
- Aucun framework agentique ajouté.
- Aucune alerte déclenchée par un LLM.
- Aucune modification hors du livrable dans `docs/`.
