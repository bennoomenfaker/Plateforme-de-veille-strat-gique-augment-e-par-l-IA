# Sprint 2 — Méthodes stratégiques et décisionnelles

Ce sprint ajoute quatre outils au pipeline : mise à jour bayésienne, triangulation assistée par IA, pondération MCDA/AHP et AMDEC/RPN. Ils sont complémentaires aux évaluations QCV et P×I déjà en place.

## Bayésien

- `POST /projects/:projectId/guided-analysis/hypotheses/:hypothesisId/bayesian-update` intègre les preuves vérifiées qui n’ont pas encore été traitées.
- `GET .../bayesian-history` restitue la série affichée dans l’analyse guidée.
- Le prior initial vaut 0,5. Chaque preuve est traitée une seule fois grâce à la contrainte unique `hypothesis_id + evidence_id`.
- `estimateLikelihood()` mappe polarité et produit fiabilité × pertinence vers des vraisemblances. Ces paramètres ne proviennent pas d’un corpus étalon : l’interface affiche donc que le résultat est non calibré.
- Le calcul ne modifie ni le verdict QCV ni l’état de l’hypothèse.

## Triangulation

- `POST /projects/:projectId/triangulation/detect` compare jusqu’à 80 preuves et traite au maximum 50 paires issues de domaines différents pour la même hypothèse.
- Le LLM estime la similarité, le sujet et les postures SUPPORT/OPPOSITION/NEUTRAL. Les résultats persistés sont à vérifier par une personne; une nouvelle détection ne remplace pas un statut déjà confirmé ou écarté.
- `GET /projects/:projectId/triangulation` renvoie les affirmations et citations d’origine.
- `PATCH /projects/:projectId/triangulation/:id` enregistre CONFIRMED ou DISMISSED. Confirmer une contradiction ne modifie pas les preuves ni le verdict QCV.

## MCDA / AHP

- `GET/PUT /projects/:projectId/ahp` lit et enregistre les poids projet des dimensions financière, juridique, réputationnelle, opérationnelle et stratégique.
- Les notes d’impact vont de 1 à 5. `ahpImpact()` calcule la somme pondérée. L’impact arrondi continue d’alimenter la matrice P×I; le score décimal et la décomposition sont stockés à part.
- Les curseurs définissent le vecteur de poids directement. La matrice de comparaisons implicite est construite comme `aᵢⱼ = wᵢ / wⱼ`, donc son CR est nul par construction. Ce CR ne mesure pas l’accord réel entre décideurs et ne remplace pas une collecte de jugements pairwise.

## AMDEC

- `PATCH /projects/:projectId/risks/:riskId/amdec` enregistre gravité, occurrence et difficulté de détection, toutes de 1 à 10.
- `rpn = gravité × occurrence × détection`; le RPN maximal est 1000. La sensibilité UI montre l’effet d’une variation de ±1, avec bornes 1–10.
- Le RPN complète P×I. Il ne change pas automatiquement la classe du risque ni les seuils métier.

## Persistance et sécurité

La migration `20261231170000_strategic_methods_sprint2` ajoute poids AHP, historique bayésien, revues de contradictions et champs AMDEC/impact pondéré. Les routes de lecture vérifient l’accès projet en lecture et les opérations d’écriture vérifient l’accès projet en écriture.

## Parcours interface

- Analyse guidée : bouton « Intégrer les nouvelles preuves » et graphique d’évolution bayésienne par hypothèse.
- Risques : curseurs de poids projet, dimensions d’impact à la création, onglet AMDEC dans le détail d’un risque.
- Triangulation : page `/projects/:id/triangulation`, comparaison à la demande, visualisation des deux citations et revue humaine.
