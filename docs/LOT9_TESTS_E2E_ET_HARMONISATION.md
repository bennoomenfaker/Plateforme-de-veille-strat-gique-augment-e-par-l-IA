# Lot 9 — Tests E2E et harmonisation documentaire

## Résultat du lot

Le Lot 9 ajoute un test HTTP E2E déterministe pour `GET /projects/:projectId/validation/history`. Il vérifie le routage Nest, le JWT, l’accès au projet, la réponse agrégée et la limite maximale. Le test utilise le vrai contrôleur, le vrai `DecisionService`, la vraie stratégie JWT et le vrai `OrgAccessService`. Seule la frontière Prisma est simulée. Aucune base, API tierce ou fournisseur LLM n’est requis.

Le brief qui définit les 13 cas du §12 n’est pas présent dans le checkout du dépôt. Ces cas ne peuvent pas être énumérés ni rapprochés des suites existantes. La couverture des 13 cas reste **inconnue**; elle n’est ni certifiée ni comptée comme 0/13. Le document fourni pour cette reprise décrit le cycle du projet, mais ne reproduit pas les critères détaillés du §12.

## Couverture réellement exécutée

| Vérification | Preuve | Résultat et portée |
|---|---|---|
| Authentification HTTP | `backend/test/validation-history.e2e-spec.ts` | 401 sans jeton; 403 pour un utilisateur authentifié sans accès au projet. |
| Lecture autorisée | Même suite E2E | 200; trois domaines renvoyés, tri décroissant, compteurs et limites déclarées. |
| Plafond de requête | Même suite E2E | Une demande `limit=500` est bornée à 200 par source. |
| Agrégation métier | `backend/src/decision/__tests__/decision.service.spec.ts` | Tests unitaires des trois sources, du filtrage par projet, du tri et de la borne. |
| Calculs de métriques | `backend/src/evaluation/classification-metrics.spec.ts` | Tests unitaires sur données synthétiques; aucune mesure de qualité du produit. |
| Smoke test générique | `backend/test/app.e2e-spec.ts` | Test séparé de `GET /`; ne représente pas les parcours métier du §12. |
| Interface frontend | Scripts et suites du dépôt | Pas de tests automatisés frontend; build TypeScript/Vite disponible. |

La suite E2E Lot 9 n’ouvre pas PostgreSQL. Elle vérifie le câblage HTTP et l’autorisation avec des fixtures en mémoire. Elle ne teste pas les migrations, l’exécution des requêtes sur la base réelle, les parcours navigateur, ni la chaîne complète collecte → analyse → décision.

## Commandes et résultats

Depuis `backend/` :

```sh
npm run test:e2e:validation
npx jest --runInBand --runTestsByPath src/decision/__tests__/decision.service.spec.ts src/evaluation/classification-metrics.spec.ts
npm run build
```

Le test E2E ciblé a réussi : **1 suite, 4 tests**. Les tests unitaires Lot 8 ont réussi : **2 suites, 17 tests**. Les builds backend et frontend ont réussi lors de la vérification finale du Lot 9. Vite signale un avertissement de taille pour un bundle JavaScript, sans échec de compilation.

Le script global `test:e2e` sélectionne aussi le smoke test de l’application complète. Il n’a pas été exécuté dans cette vérification ciblée, car ce chemin démarre `AppModule` et peut nécessiter la configuration de base de données du dépôt.

## État des métriques de qualité

Aucun corpus de référence annoté par des analystes n’est fourni. Le corpus de mesure contient **0 item**. La précision, le rappel, le F1 et le kappa sont donc **non mesurés**. Les fixtures synthétiques testent les calculs, pas la qualité de VeilleAI.

## Suite nécessaire pour certifier les 13 cas

Récupérer et ajouter au dépôt le brief original contenant le §12 et ses critères d’acceptation. Après cette récupération, établir une table de correspondance entre chacun des cas et un test automatisé ou une preuve manuelle reproductible, exécuter les cas applicables, puis publier le résultat sans assimiler les suites de composants aux tests d’acceptation.
