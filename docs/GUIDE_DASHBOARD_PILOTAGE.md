# Guide du tableau de bord VeilleAI

## Pilotage

Le sélecteur **Projet** est global. **Tous les projets** agrège les statistiques d’activité des projets auxquels l’utilisateur a accès. Choisir un projet applique ce périmètre aux statistiques temporelles et aux cartes de rôle. Aucun projet n’est sélectionné automatiquement.

Le filtre **Période** (7, 30, 90 jours ou dates personnalisées) et la comparaison s’appliquent aux indicateurs calculés à partir des items enrichis : volume, pertinence moyenne, entités, sentiments, séries temporelles et nuage/réseau. La plage effective retournée par le serveur est affichée en tête de page. En mode personnalisé, les deux dates sont requises.

La section **À traiter maintenant** montre les comptes d’état courant du projet : alertes en attente de revue, actions échues encore ouvertes, risques critiques et documents sans décision de qualification. Ces cartes renvoient à la page où l’utilisateur peut traiter les éléments. Elles ne sont pas filtrées par dates.

Les cartes spécifiques au rôle donnent accès à leur méthode de calcul via **Comment est-ce calculé ?**. Les comptes et taux sont calculés par le backend à partir des objets enregistrés; une valeur inconnue ou sans dénominateur n’est pas remplacée par une estimation.

## Exploration

Cette vue contient les séries temporelles, le nuage de thèmes et d’entités, le réseau de cooccurrences, les signaux faibles, les tendances et le flux d’insights. Les statistiques du nuage et du réseau suivent le projet et les dates du filtre global.

Les signaux faibles, tendances et insights listés sont des instantanés des analyses enregistrées pour le projet. Les endpoints actuels ne prennent pas tous de plage de dates; l’interface les désigne comme instantanés et ne prétend pas que le filtre les limite. La génération d’insights nécessite un projet choisi et des droits d’écriture; elle reste une action manuelle. Les anomalies affichent leur niveau de gravité. Aucun pourcentage de confiance n’est déduit de cette gravité.

La personnalisation permet de masquer et réordonner les widgets de l’onglet Exploration. **Réinitialiser la disposition** restaure l’ordre et la visibilité d’origine dans le navigateur courant.

## Sources et calculs

- Les métriques de volume et de sentiment sont des comptes calculés sur les items enrichis dans l’intervalle inclusif retourné par l’API.
- Le score moyen de pertinence est une moyenne des scores de pertinence des items enrichis disponibles dans cet intervalle.
- Les entités uniques sont normalisées puis dédupliquées dans les items filtrés.
- Les alertes à valider, risques, actions en retard et documents en attente sont des états courants du projet, calculés par le service de tableau de bord des notifications.
- Les niveaux de gravité d’anomalie proviennent du détecteur d’anomalies. Ils ne représentent pas une probabilité.

## Erreur et actualisation

Le bouton **Actualiser** relance les statistiques. En cas d’échec de l’API, un message d’erreur propose **Réessayer**. La date/heure près du titre correspond à la dernière mise à jour des statistiques temporelles.
