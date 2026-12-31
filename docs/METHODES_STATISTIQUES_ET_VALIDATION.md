# Méthodes statistiques et validation — VeilleAI

> Document maintenu (fusion des anciens `LOT4_METHODES_TENDANCES_RUPTURES.md`,
> `LOT4_NORMALISATION_CORPUS_20261227.md`, `LOT8_VALIDATION_ET_EVALUATION.md`
> et `LOT9_TESTS_E2E_ET_HARMONISATION.md`, mis à jour le 2026-12-31).
> L'ancien `LOT0_AUDIT_20261227.md` (audit d'état daté, superseded par les
> documents maintenus) a été supprimé ; son historique reste dans Git.

## 1. Tendances normalisées par le volume du corpus

Pour un sujet `a` dans une fenêtre `t`, la fréquence comparable est enregistrée
comme une part du corpus :

`f(a,t) = mentions(a,t) / volume_du_corpus(t)`

Le volume du corpus est le nombre de documents traités distincts observés dans
la fenêtre. Le classement des tendances utilise la variation relative des parts
lorsque les deux fenêtres ont un volume non nul :

`G(a) = 100 × (f(a,t) − f(a,t−1)) / f(a,t−1)`

Si la part de référence est nulle, `G` reste indéterminé (`null`) : le sujet est
présenté comme émergent et non comme une hausse chiffrée artificielle.

Implémentation :
- `TrendPoint.corpus_volume` conserve le dénominateur du snapshot ;
- `TrendPoint.normalized_frequency` conserve `frequency / corpus_volume` ;
- `TrendDetectionService` conserve `currentFreq`, `previousFreq` et
  `variationPercent` pour compatibilité ;
- `normalizedVariationPercent` sert au classement quand il est calculable ;
- les snapshots historiques sans ces colonnes utilisent `frequency` en repli
  pour l'analyse statistique.

Limites : la normalisation porte sur les documents enrichis observés, pas sur
une couverture parfaite de l'environnement externe. Les seuils `±20 %` restent
des règles heuristiques non calibrées. Les snapshots irréguliers et les volumes
manquants doivent rester visibles à l'analyste.

## 2. Mann–Kendall, pente de Sen et ruptures CUSUM

Ces diagnostics lisent les `TrendPoint` déjà persistés. Ils ne remplacent pas
la détection heuristique, ne créent aucun score de menace/opportunité et ne
déclenchent aucune alerte décisionnelle.

API : `GET /insight-engine/trends/:projectId/statistics?entityName=...&entityType=TOPIC|ENTITY&days=180`
(contrôle d'accès projet). L'analyse porte sur les instantanés observés, pas
nécessairement quotidiens ni réguliers ; l'API renvoie cette sémantique.

### Mann–Kendall et pente de Sen

Pour les observations ordonnées `(t_i, x_i)` :

- `S = Σ_{i<j} sign(x_j − x_i)`, les égalités contribuent zéro ;
- la variance tient compte des groupes d'égalités ; un score normalisé avec
  correction de continuité produit une valeur-p bilatérale approchée ;
- `tau-b` est renvoyé comme mesure normalisée d'association ;
- la pente de Sen est la médiane des pentes par paire `(x_j − x_i)/(t_j − t_i)`,
  en unités de fréquence par jour ; l'intervalle à 95 % est asymptotique
  (variance MK, approximation normale), pas bootstrap.

Le code exige au moins 8 observations (la référence ITRC recommande 8 à 10
mesures minimum). Mann–Kendall suppose des observations indépendantes et vise
une tendance monotone. L'autocorrélation, la saisonnalité et l'échantillonnage
irrégulier ne sont pas corrigés ni testés ; ils sont signalés explicitement.
Ces résultats ne sont pas une preuve causale.

### Rupture : CUSUM plutôt que PELT

PELT (Killick, Fearnhead & Eckley, 2012) est une segmentation globale pénalisée
qui exige de calibrer fonction de coût, taille minimale de segment et pénalité.
CUSUM est retenu pour cette première intégration : il est séquentiel, expose une
trajectoire de sommes cumulées et convient à des instantanés ajoutés dans le
temps.

Un baseline formé par les premières observations (8 par défaut) définit moyenne
et écart-type. Après standardisation :

- `C+_t = max(0, C+_(t−1) + z_t − k)`
- `C−_t = max(0, C−_(t−1) − z_t − k)`

Une alarme candidate apparaît si l'un dépasse `h`. Les valeurs `k=0,5` et `h=5`
sont des valeurs de départ conventionnelles, **non calibrées** pour VeilleAI :
l'API les marque `UNVALIDATED_DEFAULTS`, ne prétend pas contrôler un taux de
fausse alarme et qualifie le résultat de candidat à vérifier. Si l'historique
est insuffisant ou si la variance du baseline est nulle, aucun signal n'est
inventé. Aucune alarme n'est transformée en menace, opportunité ou risque.

### Références

1. R. Killick, P. Fearnhead, I. A. Eckley (2012), « Optimal Detection of
   Changepoints With a Linear Computational Cost », *JASA*,
   DOI [10.1080/01621459.2012.737745](https://doi.org/10.1080/01621459.2012.737745),
   [arXiv:1101.1438](https://arxiv.org/abs/1101.1438).
2. Interstate Technology & Regulatory Council, « Trend Tests » (Mann–Kendall,
   Theil–Sen), [guide technique](https://projects.itrcweb.org/gsmc-1/Content/GW%20Stats/5%20Methods%20in%20indiv%20Topics/5%205%20Trend%20Tests.htm).
3. NIST/SEMATECH, « CUSUM Control Charts », [Engineering Statistics Handbook](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc323.htm).

### Limites et travail futur

- Les `TrendPoint` sont produits par appels de détection manuels : pas
  d'échantillonnage régulier garanti ; une date absente n'est pas une fréquence
  nulle.
- Les tests n'utilisent que des séries synthétiques contrôlées ; aucun corpus
  historique annoté ne permet de mesurer précision, rappel ou taux de fausse
  alarme.
- `k`, `h`, baseline et fréquence d'instantanés restent à calibrer par projet.
- PELT n'est pas implémenté ; le choix pourra être réévalué pour une
  segmentation rétrospective globale.

## 3. Validation transversale et métriques d'évaluation

Le parcours `/projects/:id/validation` rassemble les journaux humains déjà
persistés : qualifications `REVIEW`, évaluations CRAAP et changements de
risques. Lecture protégée par le contrôle d'accès projet ; l'écran renvoie vers
les modules de décision. Les transitions de recommandations n'ont pas encore de
journal append-only dédié ; l'historique des insights (métadonnées séparées)
n'est pas inclus dans la chronologie.

Les métriques sont des fonctions pures dans
`backend/src/evaluation/classification-metrics.ts` : labels de référence
`KEEP`, `REVIEW`, `EXCLUDE`, matrice de confusion, supports et dénominateurs par
classe, précision, rappel, F1, F1 macro. Le kappa de Cohen exige deux séries
d'annotations appariées par identifiant. Les métriques nulles ne deviennent
jamais zéro : corpus vide → `NOT_MEASURED` ; précision sans prédiction pour une
classe → `null` ; kappa sans variance → indéfini.

### Statut du corpus

Aucun corpus de référence annoté par des analystes n'est inclus dans le dépôt :
**0 article annoté**, précision / rappel / F1 / kappa **non mesurés**. Les
fixtures unitaires (`synthetic-*`) vérifient les formules et ne sont pas un
échantillon de qualité de VeilleAI.

Format attendu du premier corpus réel (versionné) :

```json
{"item_id":"<identifiant stable anonymisé>","reference":"KEEP|REVIEW|EXCLUDE","annotator_id":"<analyste>","adjudicated":false,"corpus_version":"<version>","protocol_version":"<version>"}
```

Chaque item est annoté indépendamment par deux analystes ; les désaccords sont
conservés puis arbitrés. L'export fige corpus, hash de configuration, version de
modèle et version de protocole. Aucune métrique n'est publiée sans nombre
d'items, effectifs par classe et dénominateurs.

## 4. Tests E2E et limites

Le Lot 9 ajoute un test HTTP E2E déterministe pour
`GET /projects/:projectId/validation/history` : routage Nest, JWT, accès
projet, réponse agrégée, borne maximale. Il utilise les vrais contrôleur,
`DecisionService`, stratégie JWT et `OrgAccessService` ; seule la frontière
Prisma est simulée. Aucune base, API tierce ou LLM n'est requis.

| Vérification | Preuve | Portée |
|---|---|---|
| Authentification HTTP | `backend/test/validation-history.e2e-spec.ts` | 401 sans jeton ; 403 sans accès projet. |
| Lecture autorisée | même suite | 200 ; trois domaines, tri décroissant, compteurs et limites. |
| Plafond de requête | même suite | `limit=500` borné à 200 par source. |
| Agrégation métier | `backend/src/decision/__tests__/decision.service.spec.ts` | Trois sources, filtrage, tri, borne. |
| Calculs de métriques | `backend/src/evaluation/classification-metrics.spec.ts` | Formules sur données synthétiques. |
| Smoke test générique | `backend/test/app.e2e-spec.ts` | `GET /` seulement ; pas un parcours métier. |
| Interface frontend | scripts du dépôt | Pas de tests automatisés frontend ; build TS/Vite. |

Le brief définissant les 13 cas du §12 n'est pas dans le dépôt : leur
couverture est **inconnue**, ni certifiée ni comptée 0/13. Récupérer le brief
original, établir la correspondance cas → test, exécuter, publier sans
assimiler les suites de composants à des tests d'acceptation.

La suite E2E n'ouvre pas PostgreSQL : elle ne teste ni migrations, ni requêtes
réelles, ni parcours navigateur, ni chaîne complète collecte → décision.

Commandes :

```sh
cd backend
npm run test:e2e:validation
npx jest --runInBand --runTestsByPath src/decision/__tests__/decision.service.spec.ts src/evaluation/classification-metrics.spec.ts
npm run build
```

## 5. Règles transverses

- Toute évolution du schéma est additive et rétrocompatible ; aucune donnée
  historique (CRAAP, Evidence, WeakSignal, TrendPoint, Risk) n'est réécrite.
- Les champs historiques de score des signaux faibles restent disponibles
  (`legacy_score`, version de méthode).
- Une source qui reprend une dépêche ne doit pas augmenter la corroboration.
- La confiance informationnelle ne modifie jamais la criticité `P × I`.
- Mann–Kendall et CUSUM restent des diagnostics statistiques ; ils ne créent
  aucun risque, menace ou opportunité automatiquement.
