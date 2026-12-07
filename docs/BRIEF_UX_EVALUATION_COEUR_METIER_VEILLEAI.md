# Brief — UX/UI du module d'évaluation et d'analyse stratégique VeilleAI

> **Statut** : brief de référence conservé pour cadrage (reçu 2026-12-04).  
> **Aucun développement UI/backend lancé à partir de ce brief sans audit préalable.**  
> **Contraintes** : local uniquement, pas de commit/push, pas de modif prod, pas de suppression de données, pas de données fictives présentées comme réelles, pas de seuils métier codés en dur dans le frontend.

Ce document conserve l'analyse transmise pour guider la conception du cœur métier VeilleAI : tri, qualification, évaluation, analyse et traitement stratégique de l'information. VeilleAI n'est pas un simple agrégateur RSS/LLM ; il doit produire de la connaissance exploitable et traçable.

---

## Objectif

Améliorer la présentation graphique du cœur métier de VeilleAI avec Next.js, React, TypeScript et Tailwind CSS.

Rendre compréhensibles et exploitables visuellement les étapes du traitement de l'information :
- Fiabilité et crédibilité des informations.
- Évaluation de la pertinence stratégique.
- Niveau de preuve et recoupement des sources.
- Détection du bruit informationnel et des redondances.
- Analyse des informations par rapport aux questions de veille et aux hypothèses.
- Évaluation des opportunités, menaces et signaux.
- Calcul de la criticité.
- Mesure de l'efficacité du dispositif de veille.

Interface cible : plateforme d'intelligence économique et stratégique (pas un simple dashboard administratif).

## 1. Principes de conception

- Next.js, React, TypeScript strict, Tailwind CSS.
- Utiliser les composants UI et bibliothèques de graphiques déjà présents ; vérifier avant d'ajouter une dépendance.
- Composants réutilisables, graphiques interactifs, tableaux filtrables/triables, vues détaillées au clic.
- Indicateurs accompagnés de définitions et méthodes de calcul.
- Couleurs cohérentes selon risque/statut, responsive, bonne lisibilité.
- Pas de cartes KPI sans utilité métier. Chaque visualisation répond à une question précise de l'analyste.

## 2. Vue générale : qualité du traitement de l'information

Indicateurs (uniquement si données existent) : documents collectés, informations distinctes, pertinentes, non vérifiées, corroborées, contradictoires, redondantes, exploitables, en attente de validation humaine.

### A. Funnel de traitement
Documents collectés → dédoublonnés → informations extraites → qualifiées → évaluées → exploitables. Afficher volumes et taux de passage. Ne pas inventer les volumes ni présenter des étapes non implémentées comme réelles.

### B. Répartition des décisions de qualification
Barres/donut : KEEP / REVIEW / EXCLUDE. Filtres projet/période.

### C. Évolution de la qualité informationnelle
Séries temporelles activables : pertinentes, non vérifiées, redondantes, exploitables.

## 3. Matrice OTAN A1–F6 : fiabilité source / crédibilité information

### A. Matrice 6 × 6
- Axe vertical : fiabilité source A, B, C, D, E, F.
- Axe horizontal : crédibilité information 1, 2, 3, 4, 5, 6.
- Cellules A1–F6 : nombre d'informations évaluées. Les chiffres de démonstration ne sont jamais des données réelles.

### B. Interactions
Survol : description, nombre, pourcentage. Clic : liste (titre, source, date, justification, preuves, statut validation).

### C. Valeurs inconnues
UNKNOWN affiché séparément. Ne pas confondre F6 (cotation) avec UNKNOWN (absence/non réalisation).

### D. Vue détaillée
Répartitions A–F et 1–6 séparées. Ne pas créer de score numérique arbitraire A1–F6.

## 4. Matrice de pertinence stratégique

Relations avec : problématique, objectifs, axes, hypothèses, questions de veille. Matrice de correspondance (Forte/Moyenne/Faible/Nulle) issue des évaluations métier réelles. Clic = justification + preuves.

Question clé : « Quelles questions de veille sont suffisamment documentées et lesquelles manquent encore de preuves ? »
États : bien documentées / partiellement / insuffisamment / sans information exploitable. Le nombre d'articles n'est jamais une preuve suffisante.

## 5. Niveau de preuve et corroboration

États : vérifiées, corroborées, partiellement étayées, non vérifiées, contradictoires, réfutées.

Graphe de relations : affirmation — document source — source d'origine — sources indépendantes — éléments confirmants/contredisants. Rendre visible la différence entre 4 articles et 4 preuves indépendantes. Clic = documents et provenance.

## 6. Bruit et redondances

Visualiser : documents collectés, doublons exacts, groupes similaires, informations réellement distinctes, déjà connues, sans lien question de veille, apportant nouvelle preuve. Graphique avant/après qualification.

Groupes similaires : affirmation principale, nb documents, nb sources indépendantes (si connu), première/dernière date, contradictions, valeur ajoutée. Ne pas supprimer les documents sources.

## 7. Matrice de criticité Probabilité × Impact (5 × 5)

- Axes : Impact 1–5, Probabilité 1–5. Score = P×I (1–25).
- Cellules : nombre de risques/opportunités. Seuils de criticité configurables par projet (pas figés en frontend).
- Clic : informations, justification probabilité/impact, horizon temporel, conséquences, statut validation.
- Distinguer graphiquement menaces / opportunités / risques.
- Ne pas confondre criticité et pertinence.

## 8. Hypothèses et questions de veille

Par hypothèse : nb informations associées, preuves favorables/défavorables/contradictoires, suffisance des preuves, dernière évolution, statut actuel.

Statuts (issus du moteur, justifiés) : CONFIRMÉE / INFIRMÉE / NUANCÉE / INSUFFISAMMENT DOCUMENTÉE / INDÉTERMINÉE.

Timeline : date, nouvelle information, preuve ajoutée, contradiction, modification d'évaluation, justification. Ne pas écraser l'historique.

## 9. Matrice de confusion et performances du système

Section d'évaluation scientifique des performances des modèles de qualification/classification (vérité terrain annotée requise).

### A. Binaire
TP/FN/FP/TN. Métriques : Accuracy, Precision, Recall/Sensibilité, Spécificité, F1, faux positifs/négatifs.
Formules :
- Accuracy = (TP + TN) / (TP + TN + FP + FN)
- Precision = TP / (TP + FP)
- Recall = TP / (TP + FN)
- Specificity = TN / (TN + FP)
- F1 = 2 × (Precision × Recall) / (Precision + Recall)

Options : valeurs absolues/%, normalisation ligne/brutes, explications au survol.

### B. Multiclasse
Matrice N×N (ex. KEEP/REVIEW/EXCLUDE), confusions entre catégories, performances par classe.

### C. Courbes/indicateurs complémentaires (si données existent)
ROC/AUC, Precision-Recall, évolution selon seuil, comparaison modèles, validation croisée, test indépendant. Afficher clairement le jeu (train/validation/test/cross-validation). Ne jamais mélanger entraînement et test. Ne jamais afficher de métriques fictives.

Si pas de vérité terrain : afficher « Évaluation non disponible » + données nécessaires. La matrice de confusion n'évalue pas la véracité sans référence humaine/vérification indépendante.

## 10. Mesure de l'efficacité de la veille

### Efficacité informationnelle
Taux pertinence, corroboration, redondance, bruit, exploitables ; couverture questions ; délai moyen qualification ; fausses alertes.

### Efficacité décisionnelle
Décisions, actions, KPI, résultats mesurés, coût action, coût estimé inaction, économies réellement réalisées, écarts prévisions/résultats.

Distinguer : données mesurées / estimations / objectifs / valeurs indisponibles.

## 11. Organisation de l'interface (par projet)

1. Vue d'ensemble
2. Qualification des informations
3. Fiabilité et preuves
4. Pertinence stratégique
5. Bruit et redondance
6. Criticité et signaux
7. Questions et hypothèses
8. Performance des modèles
9. Efficacité de la veille

Sélecteur de projet global ; toutes les visualisations isolées par projet.

## 12. Composants réutilisables à étudier

`InformationProcessingFunnel`, `QualificationDistributionChart`, `NatoReliabilityMatrix`, `SourceReliabilityChart`, `InformationCredibilityChart`, `StrategicRelevanceMatrix`, `EvidenceStatusChart`, `EvidenceRelationshipGraph`, `InformationDeduplicationChart`, `CriticalityMatrix`, `HypothesisEvidencePanel`, `HypothesisEvolutionTimeline`, `ConfusionMatrix`, `ClassificationMetrics`, `RocCurve`, `PrecisionRecallCurve`, `ThresholdAnalysisChart`, `WatchEfficiencyDashboard`.

Contraintes composants : typés TS, données par props, loading/erreur/vide, responsive, accessibles, définitions métriques, aucune donnée métier codée en dur.

## 13. Règles d'intégration backend

- Frontend ne recalcule pas arbitrairement les évaluations métier.
- Utiliser API/services/DTO existants, données persistées réelles.
- Agrégations de présentation frontend uniquement si clairement définies.
- Règles de notation/seuils métier depuis backend.
- Filtres respectent le périmètre projet ; préserver historique.
- Données de démo explicitement étiquetées.
- Donnée absente = état vide pédagogique (pas de résultat fabriqué).

## 14. Déroulement du travail (imposé)

- **Phase 1 — Audit frontend/backend** : pages, composants, API, modèles, libs graphiques existants.
- **Phase 2 — Proposition UX/UI** : organisation, visualisations, composants à réutiliser, données nécessaires, lacunes backend.
- **Phase 3 — Prototype** (3 composants prioritaires) : 1. Matrice OTAN A1–F6, 2. Matrice criticité 5×5, 3. Matrice confusion binaire/multiclasse. Données démo étiquetées puis connexion API réelles.
- **Phase 4 — Intégration progressive**.
- **Phase 5 — Vérification** : responsive, nulls, filtres projet/période, interactions, cohérence calculs, erreurs API, pas de données fictives présentées comme réelles, TS + tests frontend.

## 15. Contraintes impératives

- Respecter l'architecture existante ; ne pas réécrire composants fonctionnels.
- Réutiliser libs installées. Pas de données fictives en prod. Pas de seuils métier codés en dur frontend.
- Pas de mélange fiabilité/pertinence/preuve/criticité. Pas de confusion métriques ML / qualité réelle information.
- Aucun changement destructif DB. Travail local uniquement. Aucun commit/push sans autorisation.

## Audit cœur métier demandé (à réaliser avant code)

### Dimensions à distinguer
- **Fiabilité/crédibilité (OTAN A1–F6)** : source et information séparées, justification, indépendance, syndication détectée, UNKNOWN, pas de confiance LLM comme preuve.
- **Pertinence stratégique** : alignement problématique/objectif/axe/hypothèse/question, impact potentiel, géo/sectoriel, nouveauté, signal faible ; indépendante par projet.
- **Niveau de preuve** : vérifiée/corroborée/partiellement étayée/non vérifiée/contradictoire/réfutée ; preuves/provenance/relation.
- **Bruit/redondance** : doublons exacts, reformulations, même dépêche, déjà connu, sans valeur ajoutée ; distinguer nb articles vs nb informations/preuves indépendantes ; ne pas supprimer sources.
- **Criticité** : Probabilité×Impact (1–5), justification, horizon, conséquences, menace/opportunité, seuils paramétrables, versionnée ; distincte de pertinence/OTAN.
- **Rôle LLM** : relier aux questions/hypothèses, expliquer réponse, confirmer/infirmer/nuancer/indéterminé, preuves/contradictions, incertitudes, questions complémentaires ; répondre explicitement si preuves suffisantes ; ne pas inventer.
- **Connaissance stratégique** : faits, tendances, signaux faibles, opportunités, menaces, risques, contradictions, évolutions, état hypothèses ; pas de conclusions artificielles ; historique conservé.
- **Efficacité** : traitement info + efficacité décisionnelle ; distinguer mesuré/estimé/objectif/indisponible ; boucle de rétroaction.

### Processus fonctionnel cible (traçable)
1. Collecte documents
2. Doublons/regroupement similaires
3. Extraction affirmations factuelles
4. Qualification contextuelle par projet
5. Évaluation source/crédibilité (OTAN A1–F6)
6. Niveau de preuve/recoupement
7. Pertinence stratégique
8. Nouveauté/valeur ajoutée
9. Signaux/contradictions/opportunités/menaces
10. Analyse questions/hypothèses
11. Criticité si pertinent
12. Validation humaine/capitalisation
13. Résultats exploitables (rapports/décisions)

### Livrables d'audit attendus (avant code)
- **Phase 1** : audit réel (schéma Prisma, services, prompts, API, UI, migrations, données locales, tests). Statut par fonctionnalité : implémentée fonctionnelle / partielle / présente non exploitée / absente / non vérifiable.
- **Phase 2** : matrice diagnostic `Fonctionnalité | État actuel | Preuve dans le code | Limite | Amélioration nécessaire`.
- **Phase 3** : architecture cible + évolutions modèle sans doublons.
- **Phase 4** : plan priorisé (1. fiabilité/crédibilité 2. preuve/indépendance 3. pertinence stratégique 4. bruit/redondance 5. analyse questions/hypothèses 6. criticité/signaux 7. mesure efficacité 8. rapport/recommandations) avec dépendances.

## Priorisation visuelle recommandée (à conserver)

1. **Matrice OTAN A1–F6** (fiabilité source + crédibilité info, indépendamment).
2. **Matrice de criticité 5 × 5** (probabilité × impact).
3. **Matrice de confusion** (performance classification vs vérité terrain annotée) — après disponibilité d'annotations humaines.
4. **Graphe des preuves** (sources soutenant/contredisant, reprises même source).

Ordre de développement recommandé : OTAN, criticité, graphe des preuves d'abord ; matrice de confusion ensuite (nécessite jeu annoté humain).

## Les 4 dimensions à ne jamais mélanger

1. **Fiabilité** — Puis-je croire cette information ? (OTAN A1–F6, preuves, recoupement, indépendance, contradictions)
2. **Pertinence stratégique** — Répond-elle à mon besoin de veille ? (problématique/objectif/axe/hypothèse/question, nouveauté, valeur ajoutée)
3. **Criticité** — Peut-elle influencer une décision ? (Probabilité × Impact, horizon, opportunité/menace)
4. **Suffisance des preuves** (transversale) — Les preuves sont-elles assez nombreuses/indépendantes pour conclure ? Deux reprises d'un même communiqué ≠ deux confirmations indépendantes.
