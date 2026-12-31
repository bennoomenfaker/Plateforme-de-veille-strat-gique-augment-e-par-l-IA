# Sprints 3 et 4 — Fiabilité, décisions et cartographie

## Sprint 3 — CRAAP, scénarios et pré-mortem

### Accord inter-juges CRAAP

`GET /projects/:projectId/craap/reliability` calcule un kappa de Cohen pondéré linéairement pour chacune des cinq dimensions ordinales CRAAP (notes 0, 1, 2). Le service ne forme une paire que lorsque le même document a des annotations `HUMAN_CORRECTION` attribuées à deux comptes distincts. Les documents sans paire exploitable ne sont pas transformés en accord nul; le kappa est renvoyé comme indisponible.

### Brier et péremption

Le Brier utilise la moyenne des dimensions CRAAP connues, normalisée en [0,1], comme prédiction de l’acceptation en revue humaine. Seuls les avis finaux `VALIDATED` ou `REJECTED` sont des résultats. Ce calibrage mesure l’accord avec la revue CRAAP, pas la vérité des informations. La page affiche n, Brier et les classes de calibration.

Les courbes de péremption sont des hypothèses de demi-vie par type d’information. Elles affichent la rétention `exp(-ln(2) × âge / demi-vie)` à des âges repères. Les valeurs proposées doivent être ajustées au domaine et ne sont pas apprises automatiquement.

### Arbre de décision

`GET/PUT /projects/:projectId/recommendations/:recommendationId/decision-tree` persiste les options par recommandation. Chaque option comporte les scénarios optimiste, central et pessimiste, une probabilité et une valeur. Le backend exige que les trois probabilités totalisent 1 et calcule `EV = Σ(probabilité × valeur)`. La plus forte valeur attendue est indiquée; elle ne valide ni n’exécute la recommandation.

### Pré-mortem et alertes

`GET/PUT /projects/:projectId/action-plans/:planId/pre-mortem` persiste les modes d’échec, mitigations, critères et date de revue. `PUT .../pre-mortem/generate` demande des propositions à l’IA, modifiables avant sauvegarde.

Les métriques actuellement surveillées sont `OVERDUE_ACTIONS`, `BLOCKED_ACTIONS` et `COMPLETION_RATIO`. Une tâche planifiée quotidienne vérifie les critères et envoie une notification in-app aux créateurs et propriétaires disponibles, au plus une fois par 24 heures et par pré-mortem. Ce mécanisme n’exécute pas l’arrêt du plan : il signale qu’un humain doit examiner la situation.

## Sprint 4 — PESTEL, Porter et SWOT

- `POST /projects/:projectId/strategic-map/classify` demande au LLM de classer jusqu’à 20 signaux faibles, 20 risques et 20 insights récents.
- `GET /projects/:projectId/strategic-map` regroupe les propositions par PESTEL, cinq forces de Porter et SWOT.
- Le modèle `StrategicClassification` conserve les rattachements, la justification et la confiance fournie par le modèle. Les catégories peuvent se chevaucher.
- La confiance LLM n’est pas calibrée. Les classifications restent consultatives et doivent être revues avant une décision.

## Interface

- La page CRAAP contient les indicateurs d’accord, Brier et courbes de péremption.
- « Recommandations & Plans » mène aux arbres de décision et pré-mortems.
- « Cartographie stratégique » ouvre trois vues PESTEL, Porter et SWOT avec déclenchement de classification IA.

## Migration

`20261231180000_craap_decision_and_strategy` crée DecisionTree, PreMortem et StrategicClassification. Les calculs CRAAP se basent sur les évaluations et revues déjà persistées.
