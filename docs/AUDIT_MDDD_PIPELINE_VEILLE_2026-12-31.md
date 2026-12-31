# Audit MDDD du pipeline de veille — 31 décembre 2026

## Conclusion

Le pipeline est structuré et plusieurs fondations sont déjà en place : collecte multi-connecteurs, déduplication, qualification explicable, traitement, enrichissement avec contexte projet, preuves vérifiées, tendances/signaux, décision risques et rapports HTML/PDF. La chaîne n’est toutefois pas entièrement validée en conditions réelles : les validations citées dans l’état d’avancement portent surtout sur des lots locaux contrôlés et les tests ne prouvent ni la couverture réelle des sources configurées ni la précision métier.

Le principe MDDD à conserver est une chaîne de traçabilité : **cadrage → requête/collecte → qualification → faits/proofs → analyse temporelle et croisée → risque/opportunité → décision validée → rapport**. Chaque conclusion doit garder les identifiants de ses preuves, leur date/source, les hypothèses, les calculs, les incertitudes et la version des règles.

## Vérification des phases

| Phase | État constaté dans le code et les docs | Limite / prochain contrôle |
|---|---|---|
| Cadrage projet | `ProjectContextService` assemble description, problématique, type, périmètres, objectifs, axes, hypothèses, questions, mots-clés et concurrents. | L’évaluation SMART et la qualité du cadrage ne sont pas des mesures validées. Ajouter un contrôle de complétude/cohérence avant lancement de veille. |
| Collecte | Connecteurs RSS, web, PDF et API; sync incrémentale, compteurs doublons/mises à jour, reprises des sources échouées et simulation/versionnement de règles documentés. | La réussite d’un connecteur ne mesure pas la couverture de l’écosystème informationnel. Il faut suivre succès/échec par source, fraîcheur, volume attendu/reçu, langue, redirections et périodes sans collecte. Réseau de production non vérifié par cet audit. |
| Requête et qualification | La collecte combine les mots-clés du plan, du contexte (périmètres/objectifs) et `ProjectKeyword`; exclusions plan/projet sont appliquées. Le moteur de qualification conserve des traces et distingue `KEEP`/`REVIEW`/`EXCLUDE`. | Les mots-clés ne sont pas la seule logique : ils structurent le rappel et le tri, mais les mots-clés seuls ne comprennent pas une reformulation, un contexte implicite ou une relation causale. Les conflits d’exclusion demeurent en revue humaine; les faux négatifs ne sont mesurables qu’avec corpus annoté. |
| Traitement / enrichissement | Nettoyage versionné, langue détectée, déduplication, citations vérifiées et contexte projet fourni à l’enrichissement. | Les scores de pertinence et certaines interprétations restent des jugements LLM; citations exactes ne garantissent pas la fidélité du raisonnement. Mesurer précision/rappel et faux positifs sur un corpus doré. |
| Analyse / tendances | Séries temporelles, tendances, anomalies, signaux faibles et croisement de preuves existent avec garde-fous contre certains pourcentages artificiels. | Les seuils sont heuristiques et sensibles aux faibles volumes, à la saisonnalité et aux changements de collecte. Ajouter volume/minimum de fenêtres, baseline saisonnière, intervalles/incertitude et tests de robustesse avant d’affirmer une rupture. |
| Décision | Risques P×I calculés côté backend; justifications P et I obligatoires; explication des seuils; validation humaine; recommandations et alertes expliquées. | P×I est une échelle ordinale de priorisation, pas une probabilité de perte ni une espérance mathématique. L’importance, la nouveauté et l’urgence ne sont pas encore réunies dans une priorisation multi-critères calibrée. Éviter de fusionner ces dimensions en score opaque. |
| Diffusion / rapport | Rapport projet HTML/PDF, brief décisionnel, snapshots et validation humaine existent. | Contrôler que les rapports séparent faits, interprétations, propositions, risques validés et données manquantes; afficher fenêtre, dénominateurs, version de collecte/analyse et dates de dernière mise à jour. |

## Logique de collecte : réponse directe

La collecte n’est **pas limitée** à des mots-clés inclus/exclus. Dans `collection.manager.ts`, les termes du plan (include/principal et exclude), les termes dérivés du contexte du plan et les mots-clés projet `REQUIRED`/`CONTEXT`/`EXCLUDED` sont combinés pour construire des règles de collecte. En aval, le moteur de qualification consomme ces signaux avec les compétiteurs et le périmètre géographique, garde les raisons de décision et applique une politique prudente de revue.

Le cadrage projet complet est transmis à l’enrichissement IA via `ProjectContextService`. Avant cette modification, l’analyse guidée des hypothèses vers risques/recommandations utilisait surtout hypothèse, objectif, axe et question, sans sérialiser la description, problématique, type de veille, périmètres et concurrents. Elle reçoit maintenant le contexte projet complet et focalisé sur l’hypothèse, avec une nouvelle version de prompt `guided-analysis-v2`.

Le contexte sert à **interpréter et prioriser** les documents; il ne doit pas se substituer aux preuves. Les descriptions d’entreprise/projet et les objectifs influencent la pertinence stratégique, tandis que les preuves sourcées déterminent ce qui peut être affirmé. Une information hors périmètre ou contradictoire doit rester traçable, pas disparaître silencieusement.

## Criticité, opportunités, menaces et recommandations

- **Risque** : enregistrer l’événement, horizon, probabilité (1–5) et justification, impact (1–5) et justification, conséquences, mesures, preuves et hypothèses. Calculer `criticité = P × I` de façon déterministe et afficher les deux axes ainsi que le seuil de classe.
- **Matrice** : la valeur 1–25 est ordinale. Ne pas comparer deux risques uniquement par le produit lorsque leurs profils diffèrent (P5×I2 et P2×I5 valent tous deux 10); montrer les coordonnées (P,I) et les conséquences.
- **Opportunité / menace** : ce sont des interprétations distinctes à relier à des faits. Une opportunité ne doit pas être transformée mécaniquement en risque.
- **Recommandation** : proposer constat, interprétation, action, horizon, responsable fonctionnel, ressources, KPI et risque d’inaction. Statut `PROPOSED` jusqu’à validation humaine; conserver aussi les propositions rejetées et leur motif si disponible.
- **Tendances** : distinguer variation de volume, intensité du signal et importance stratégique. Avec un historique insuffisant, rendre le résultat « données insuffisantes » plutôt qu’une tendance certaine.

## Amélioration appliquée

`GuidedAnalysisService` construit désormais le `ProjectContext` du projet et le sérialise dans le prompt focalisé sur l’hypothèse. La version de prompt passe de `guided-analysis-v1` à `guided-analysis-v2`; les propositions restent liées aux preuves fournies et leur acceptation demeure une action humaine. Cette modification complète le passage du cadrage à la phase de décision sans changer la formule P×I.

### Phase 1 — collecte et qualification, première itération

Le mode de règles avancées conservait déjà les traces détaillées par document. Le mode historique mots-clés ne conservait jusque-là que les compteurs KEEP/REJECT. Il enregistre maintenant, pour chaque document retenu, les termes d’inclusion/exclusion déclenchés et la décision; le job garde aussi la liste des termes configurés et un échantillon borné des rejets avec leurs raisons. `KeywordFilter.evaluateItem` fournit la même règle d’inclusion (OR), puis exclusion, avec normalisation existante. Cela rend les décisions de collecte contrôlables sans changer leur comportement.

Limite maintenue : une règle par mots-clés est un filtre lexical. Le cadrage narratif sert à l’analyse en aval; il n’est pas injecté comme prose brute dans une requête booléenne, car cela ferait dériver la recherche avec des mots fonctionnels et des faux positifs. Les termes concrets de recherche restent configurés dans les mots-clés, alias, requêtes avancées et périmètres.

### Phase 7 — diffusion, correction de contrat

Le build backend révélait que l’explication de diffusion sélectionnait `Notification.status`, absent du modèle Prisma. Le champ correspondant réellement stocké est `Notification.isRead`; la sélection a été alignée sur le schéma. Cela rétablit la compilation backend sans migration ni changement de données.

### Phase 2 — traitement et mesure du bruit, revue

Le traitement conserve les documents non exploitables en `SKIPPED` avec un motif, versionne le nettoyage, détecte la langue, mesure les publicités sans les supprimer et marque les quasi-doublons comme suspects. Le calcul du bruit déduplique les motifs au niveau document pour son total, ajoute les doublons exacts observés dans les jobs, et expose séparément le taux d’échec technique. C’est une séparation méthodologique utile : panne technique et contenu inutile n’ont pas le même dénominateur.

Le taux reste descriptif des éléments vus dans le lot/période : il ne mesure pas les articles pertinents jamais découverts par les sources. Les détecteurs lexicaux (publicité, boilerplate, quasi-doublon) peuvent produire des faux positifs/faux négatifs; leur précision exige une revue humaine stratifiée.

### Phase 3 — tendances, première amélioration

Le compte brut `sourceCount` est conservé pour compatibilité. La réponse de tendance inclut maintenant `distinctSourceDomainCount` (domaines distincts des URLs d’articles/sources) et `sourceDomainCoverage` (part des documents mentionnant le sujet avec un domaine exploitable). Cela rend visible la différence entre volume de médias nommés et diversité de domaines. La diversité de domaines n’est pas une preuve d’indépendance éditoriale : le système ne détecte pas encore toutes les reprises syndiquées entre domaines. Les métriques sont additives et ne changent pas les seuils de tri actuels.

## Protocole de validation MDDD recommandé

1. Définir les indicateurs par étape avec numérateur, dénominateur, période et version de règles : taux de collecte réussie/source attendue; doublons/éléments reçus; KEEP pertinents/KEEP annotés; couverture des axes; preuves vérifiées; sources indépendantes; risques avec preuves; recommandations validées; délai signal→décision.
2. Annoter un corpus stratifié (langue, source, type, période, pertinence, opportunité/menace/risque) par deux analystes. Mesurer accord, précision, rappel et F1; désaccords arbitrés avant l’évaluation.
3. Rejouer les mêmes documents après modification des requêtes, prompts ou seuils et comparer résultats, erreurs, coûts et latence. Conserver snapshots de configuration et versions pour reproductibilité.
4. Tester collecte sur sources représentatives avec panne, 304, contenu modifié à URL constante, syndication, langue, bruit, exclusions contextuelles et pagination. Ne pas inférer une bonne collecte d’un simple statut `DONE`.
5. Auditer chaque rapport sur un échantillon : toute affirmation importante remonte à une preuve, et toute absence de données est explicitée.

## Arbitrages sur les 12 propositions scientifiques

| Proposition | Décision méthodologique avant implémentation |
|---|---|
| Amirauté A–F × crédibilité 1–6 | Ajouter comme dimensions séparées et ordinales. Ne pas multiplier les rangs pour présenter une probabilité; documenter les descripteurs par grade, l’évaluateur, la date et les justifications. La note de fiabilité évalue l’émetteur, celle 1–6 une affirmation précise. |
| Triangulation / contradictions / posture | Comparer des affirmations alignées sur le même sujet, période et unité. Conserver preuves contradictoires et statut `À vérifier`; la posture SUPPORT/CONTRADICT/NEUTRAL ne prouve pas la véracité. Dédupliquer syndication avant de compter les voix. |
| Hiérarchie primaire / secondaire / tertiaire | Ajouter une classification avec provenance et justification. Ne pas inférer « primaire » à partir d’un domaine `.gov` ou de mots comme « rapport » seuls; demander une revue quand l’origine du document est ambiguë. Le niveau module le niveau de confiance, il ne doit pas effacer une preuve. |
| CRAAP et kappa | Conserver les 5 dimensions distinctes avec des descripteurs et `UNKNOWN`. Le kappa compare deux annotations catégorielles du même échantillon; pour notes ordinales, utiliser le kappa pondéré. Deux tirages d’un même LLM ne sont pas deux annotateurs indépendants. |
| Brier et péremption | Brier exige une probabilité prévisionnelle et un résultat observé défini. Une note CRAAP normalisée n’est pas une probabilité. Calibrer seulement après collecte d’issues humaines, avec calibration hors échantillon. Paramétrer la péremption par type d’information et valider les demi-vies plutôt que les coder comme vérités. |
| AHP / MCDA | Évaluer plusieurs dimensions d’impact avec poids de projet et contrôle de cohérence des comparaisons (ratio de cohérence AHP). Afficher chaque dimension et analyse de sensibilité; garder P×I à côté pour préserver la continuité historique, sans fusion en score opaque. |
| AMDEC RPN | Ajouter gravité, occurrence et détectabilité avec échelles et ancrages documentés. RPN est ordinal et plusieurs profils peuvent produire le même produit; montrer les trois axes et les seuils, à côté de P×I. La formule proposée `P×I×CRAAP` n’est pas une AMDEC et confond confiance et criticité. |
| Mise à jour bayésienne | Exiger des priors et vraisemblances justifiés, versionnés et révisables. Ne pas définir `P(E|H)` à partir de CRAAP × polarité; ne pas multiplier des preuves dépendantes. Présenter une mise à jour comme estimation de modèle et stocker l’ancienne/nouvelle valeur. |
| Arbre de décision / valeur attendue | Exiger options comparables, scénarios, probabilités qui somment à 1 et fonction d’utilité explicitée. Ne pas inventer des probabilités par défaut. Si la valeur est qualitative ou inconnue, proposer une comparaison multicritère sans valeur monétaire fictive. |
| Journal / chaîne de traçabilité | Les preuves et les risques ont déjà de la traçabilité/historique; le journal de recommandations et les transitions de décision restent à compléter. Favoriser des événements append-only avec acteur, horodatage, raison, ids de preuves et snapshots de règles. |
| Pré-mortem / arrêt | Ajouter aux plans d’action des modes d’échec, indicateurs, seuils, date de revue et responsable proposés puis validés. L’IA peut suggérer des modes d’échec; elle ne doit pas activer un arrêt automatique sans règle humaine. |
| CUSUM / cooccurrences / PESTEL-Porter-SWOT | CUSUM et Mann–Kendall existent avec limites explicites, mais paramètres non calibrés. Pour les cooccurrences, corriger l’exposition et les documents multi-entités; une cooccurrence n’est pas une causalité. Les classifications de cadre stratégique doivent garder la preuve et pouvoir être corrigées par l’analyste. |

## Intégration n8n visible dans le frontend

Le backend a déjà les comptes connectés n8n, jetons hashés et révocables, ainsi que `POST /collection-engine/ingest`. Le frontend ajoute sur le détail d’un plan un panneau de connexion et d’exploitation : création/rotation/révocation du compte, sélection d’une source du plan, URL, en-tête requis et exemple de payload. `VITE_N8N_EDITOR_URL` permet d’afficher le lien vers l’éditeur n8n déployé. L’ingestion externe exige maintenant le droit d’écriture du projet; un compte de lecture ne peut plus pousser des documents.

n8n reste un adaptateur de collecte : il ne se connecte pas directement à PostgreSQL et n’est pas autorité pour les permissions, la qualification, les preuves ou les conclusions. Le dépôt ne contient pas d’instance n8n; sans URL configurée, le panneau garde les instructions d’ingestion mais ne prétend pas embarquer un éditeur inexistant.

## Validation de cette modification

- Tests décision : `guided-analysis.service.spec.ts`, `risk-math.spec.ts`, `ch6-criticality-explanation.spec.ts` — 3 suites, 12 tests réussis.
- Tests collecte : `keyword.filter.spec.ts`, `collection-manager-lot2.spec.ts` — 2 suites, 28 tests réussis.
- Tests de règles/qualification : 4 suites, 23 tests réussis (`advanced-query`, `collection-quality-lot3`, qualification REQUIRED et audit sémantique).
- Tests traitement/bruit : 5 suites, 51 tests réussis (`content-quality`, `advertisement`, `near-duplicate`, `processing-quality-lot3`, `noise.calculator`).
- Tests tendances/analyses : `trend-detection.service.spec.ts`, `time-series-analysis.spec.ts`, `weekly-series.spec.ts` — 3 suites, 17 tests réussis.
- Build backend : réussi après alignement de `Notification.isRead` sur le schéma Prisma.
- n8n : test direct du contrôleur et tests d’ingestion externe — 2 suites, 6 tests réussis; build frontend réussi.
- Les connecteurs externes et la base de production n’ont pas été exercés dans cet audit.
