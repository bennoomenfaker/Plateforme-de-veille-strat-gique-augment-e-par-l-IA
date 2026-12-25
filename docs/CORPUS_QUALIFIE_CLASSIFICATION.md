# Corpus qualifié et classification stratégique

## Parcours analyste

Dans le panneau de classification du corpus, l'analyste peut rechercher et filtrer les documents par décision de qualification, nature stratégique, statut de classification, langue, dates de publication, axe, hypothèse et question. Les résultats sont paginés côté serveur. La fiche document expose séparément le contenu brut et le contenu nettoyé, les informations de source, la dernière qualification et ses raisons, ainsi que les dimensions de pertinence déjà calculées.

Les propositions de rattachement aux objectifs, axes, hypothèses et questions peuvent être corrigées en sélection multiple, puis enregistrées comme validation humaine. Les filtres et options sont limités au projet demandé et passent par les contrôles d'accès existants.

## API

- `GET /projects/:projectId/classification-options` retourne les objectifs, axes, hypothèses et questions du projet avec leurs codes d'affichage.
- `GET /projects/:projectId/corpus` accepte `decision`, `nature`, `classification_status`, `language`, `search`, `axis_id`, `hypothesis_id`, `question_id`, `date_from`, `date_to`, `page` et `limit`.
- La réponse du corpus contient `page`, `page_size`, `total`, `total_pages` et `data`. Les dates doivent être valides; les filtres de décision acceptent `KEEP`, `REVIEW` ou `EXCLUDE`.
- `GET /projects/:projectId/processed-items/:itemId/classification` fournit le détail documentaire et la qualification la plus récente, sans fusionner les dimensions de pertinence.

Les filtres de décision portent sur la qualification non remplacée la plus récente. Les filtres de rattachement lisent les identifiants stratégiques enregistrés dans la classification du document.
