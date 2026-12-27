# Lot 4 — tendances monotones et ruptures (v1 exploratoire)

## Portée

Ce lot ajoute des diagnostics statistiques lisibles à partir des `TrendPoint` déjà persistés. Il ne remplace pas la détection heuristique existante, ne crée aucun score de menace/opportunité et ne déclenche pas d’alerte décisionnelle. Aucun modèle Prisma ni migration n’est nécessaire.

L’API de lecture `GET /insight-engine/trends/:projectId/statistics?entityName=...&entityType=TOPIC|ENTITY&days=180` est soumise au contrôle d’accès projet existant. L’analyse porte sur les instantanés `TrendPoint` observés, qui ne sont pas nécessairement quotidiens ni réguliers ; cette sémantique est renvoyée par l’API.

## Mann–Kendall et pente de Sen

Pour les observations ordonnées `(t_i, x_i)`, le statistique de Mann–Kendall est `S = Σ_{i<j} sign(x_j - x_i)`. Les égalités contribuent zéro. La variance tient compte des groupes d’égalités; un score normalisé avec correction de continuité produit une approximation bilatérale de la valeur-p. `tau-b` est renvoyé comme mesure normalisée d’association.

La pente de Sen est la médiane de toutes les pentes par paire `(x_j - x_i)/(t_j - t_i)`, exprimée ici en unités de fréquence par jour. L’intervalle à 95 % est obtenu par les rangs des pentes par paire à partir de la variance MK et de l’approximation normale ; il s’agit d’un intervalle asymptotique, pas d’un intervalle bootstrap.

Le code exige au moins 8 observations : la référence ITRC recommande en général 8 à 10 mesures au minimum et précise que MK suppose des observations indépendantes. MK vise une tendance monotone, non cyclique. Les autocorrélations, la saisonnalité et l’irrégularité de l’échantillonnage ne sont pas corrigées/testées ; elles sont signalées explicitement et les résultats ne doivent pas être interprétés comme preuve causale. En production, évaluer l’autocorrélation et un test MK modifié avant toute conclusion confirmatoire.

## Choix de rupture : CUSUM plutôt que PELT

PELT (Killick, Fearnhead & Eckley, 2012) résout une segmentation globale pénalisée et peut avoir un coût attendu linéaire sous des hypothèses et une fonction de coût adéquate ; son pire cas reste quadratique. Il nécessite le choix du modèle de coût, du nombre minimal de points par segment et d’une pénalité, qui doivent être calibrés pour les fréquences de corpus du projet.

CUSUM est retenu pour cette première intégration, car il est séquentiel, expose une trajectoire de sommes cumulées et correspond mieux à des instantanés ajoutés au fil du temps. Un baseline formé par les premières observations définit la moyenne et l’écart-type de référence. Après standardisation, les cumuls unilatéraux sont `C+_t = max(0, C+_(t-1) + z_t - k)` et `C-_t = max(0, C-_(t-1) - z_t - k)` ; une alarme candidate apparaît si l’un dépasse `h`.

Les valeurs initiales `k=0,5` et `h=5` sont des valeurs de départ conventionnelles, non des seuils scientifiquement calibrés pour VeilleAI. L’API les marque `UNVALIDATED_DEFAULTS`, ne prétend pas contrôler un taux de fausse alarme et qualifie le résultat de candidat à vérifier. Le baseline utilise les huit premières observations par défaut ; si sa variance est nulle ou si l’historique est insuffisant, aucun signal n’est inventé. Aucune alarme n’est transformée en menace ou opportunité.

## Critères vérifiés

- Cas synthétiques monotones ascendant et descendant : direction MK et pente de Sen.
- Impulsion ponctuelle, faible historique, ex-aequo temporels et valeurs invalides.
- CUSUM sur historique trop court, baseline à variance nulle et décalage soutenu.
- Intégration de la série par projet, thème, type et fenêtre de lecture.
- Aucune modification de `TrendPoint`, CRAAP, P×I ou des seuils de décision.

## Références

1. R. Killick, P. Fearnhead, I. A. Eckley (2012), “Optimal Detection of Changepoints With a Linear Computational Cost”, *Journal of the American Statistical Association*, DOI: [10.1080/01621459.2012.737745](https://doi.org/10.1080/01621459.2012.737745), prépublication [arXiv:1101.1438](https://arxiv.org/abs/1101.1438). L’article précise les conditions de coût attendu linéaire et la complexité quadratique au pire cas.
2. Interstate Technology & Regulatory Council, “Trend Tests”, sections Mann–Kendall et Theil–Sen, [guide technique](https://projects.itrcweb.org/gsmc-1/Content/GW%20Stats/5%20Methods%20in%20indiv%20Topics/5%205%20Trend%20Tests.htm). La source documente la tendance monotone, l’hypothèse d’indépendance, la recommandation de 8 à 10 mesures, la robustesse aux valeurs extrêmes et les intervalles de confiance de la pente de Sen.
3. NIST/SEMATECH, “CUSUM Control Charts”, [Engineering Statistics Handbook](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc323.htm). La source définit les cumuls supérieur et inférieur, le rôle des paramètres k et h, et les approches de conception fondées sur les probabilités d’erreur et la taille du décalage visé.

## Limites et travail futur

- Les `TrendPoint` existants sont générés par appels de détection manuels ; ils ne constituent pas nécessairement un échantillonnage régulier ou complet. L’absence d’une date observée n’est pas assimilée à une fréquence nulle.
- Les tests n’utilisent que des séries synthétiques contrôlées ; aucun corpus historique annoté ne permet de mesurer précision, rappel ou taux de fausse alarme.
- La calibration de `k`, `h`, du baseline, des fréquences d’instantané et des effets de dépendance doit être menée sur historiques par projet avant généralisation.
- PELT n’est pas implémenté ; ce choix pourra être réévalué si une segmentation rétrospective globale devient nécessaire.
