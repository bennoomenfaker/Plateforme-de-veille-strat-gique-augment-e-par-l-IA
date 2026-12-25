# Évolution du filtrage avancé de collecte

Date : 2026-12-25 · Portée : moteur de collecte, aucun changement de schéma.

Cette note décrit les garde-fous ajoutés au moteur existant dans le commit
`5335b3f` (`Improve advanced query safety`). Elle complète les documents
d'architecture et d'audit antérieurs sans en réécrire les constats historiques.

## Requêtes avancées mal formées

`parseAdvancedQuery` signale désormais les principales erreurs de syntaxe :

- guillemet d'expression exacte non fermé ;
- parenthèses non équilibrées ;
- opérateur `AND` / `OR` sans opérande.

Lorsqu'une erreur est détectée, le moteur n'évalue pas l'AST partiel de la
requête. La trace ajoute `ADVANCED_QUERY_INVALID`, explique l'erreur et promeut
la décision à `REVIEW`. Les autres règles indépendantes (par exemple une
exclusion stricte ou une liste de domaines) continuent de s'appliquer ; elles
peuvent toujours conduire à `REJECT`.

Les erreurs apparaissent également dans les avertissements d'adaptation aux
connecteurs. Les décisions et leurs justifications restent consultables dans la
simulation existante des règles de collecte.

## Capacités des API REST

Le type générique `API` ne garantit pas de convention de recherche commune.
L'adaptateur ne transmet donc plus de requête simplifiée en supposant que
l'endpoint distant l'accepte. Il indique :

- `nativeQuerySupported: false` ;
- `appliedNativeQuery: null` ;
- le post-filtrage VeilleAI comme mécanisme applicable, avec un avertissement
  explicite lorsque la requête est présente.

Les connecteurs RSS, WEB, PDF, upload et documents continuent d'appliquer les
règles localement selon leurs capacités. Une prise en charge native d'une API
spécifique nécessitera une déclaration explicite de ses capacités et une
adaptation dédiée ; elle n'est pas ajoutée par cette évolution.

## Fichiers et vérification

- Moteur : `backend/src/collection-engine/filters/advanced-query.ts`
- Tests : `backend/src/collection-engine/__tests__/advanced-query.spec.ts`
- Vérifications : 11 tests ciblés réussis ; `npm run build` backend réussi.

Cette évolution ne modifie ni CRAAP, ni QCV, ni les phases Analyse et Diffusion.
