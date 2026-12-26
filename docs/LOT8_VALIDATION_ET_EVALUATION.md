# Lot 8 — Validation transversale et évaluation

## Périmètre livré

Le parcours `/projects/:id/validation` rassemble les journaux humains déjà persistés pour les qualifications `REVIEW`, les évaluations CRAAP et les changements de risques. Il s’agit d’une lecture transversale, protégée par le contrôle d’accès projet existant. L’écran renvoie vers les modules où l’analyste prend une décision.

La réponse de l’API indique les domaines couverts et les limites des données disponibles. Les transitions de recommandations ne disposent pas d’un journal append-only dédié. L’historique des insights est conservé dans des métadonnées séparées et n’est pas inclus dans la chronologie de ce lot.

Le calcul des métriques est fourni sous forme de fonctions pures dans `backend/src/evaluation/classification-metrics.ts`. Il accepte les labels de référence `KEEP`, `REVIEW` et `EXCLUDE`, produit une matrice de confusion, les supports et dénominateurs de chaque classe, la précision, le rappel, le F1 et le F1 macro. Le kappa de Cohen exige deux séries d’annotations appariées par identifiant.

Les métriques nulles ne sont pas remplacées par zéro. Un corpus vide retourne `NOT_MEASURED`; une précision sans prédiction pour une classe reste `null`; un kappa sans variance est déclaré indéfini.

## Statut du corpus

Aucun corpus de référence annoté par des analystes n’est inclus dans ce dépôt. Le nombre d’articles annotés est donc **0**, la précision, le rappel, le F1 et le kappa sont **non mesurés**. Les fixtures unitaires utilisent des identifiants `synthetic-*` et vérifient uniquement les formules. Elles ne constituent pas un échantillon de VeilleAI et ne doivent pas être citées comme résultat de qualité.

Le premier corpus réel doit être versionné et contenir au minimum :

```json
{"item_id":"<identifiant stable anonymisé>","reference":"KEEP|REVIEW|EXCLUDE","annotator_id":"<analyste>","adjudicated":false,"corpus_version":"<version>","protocol_version":"<version>"}
```

Chaque item est annoté indépendamment par deux analystes. Les désaccords sont conservés puis arbitrés par adjudication. L’export d’évaluation doit figer le corpus, le hash de configuration, la version du modèle et la version de protocole. Les métriques ne sont publiées qu’avec le nombre d’items, le nombre par classe et les dénominateurs affichés.

## Vérification

Depuis `backend` :

```sh
npx jest --runInBand --runTestsByPath src/evaluation/classification-metrics.spec.ts src/decision/__tests__/decision.service.spec.ts
```

Cette suite n’accède ni à une base de données ni à un fournisseur LLM. Elle ne mesure pas la qualité du modèle.
