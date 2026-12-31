# Guide des tableaux de bord par rôle et des KPI

Référence d’utilisation pour le tableau de bord `/dashboard`, les vues par rôle et les indicateurs MDDD réellement calculés dans VeilleAI.

## Rôles affichés

| Rôle dans l’interface | Origine des droits | Priorité du tableau de bord |
|---|---|---|
| Direction / propriétaire (`DIRECTION`) | Propriétaire de l’organisation | Risques validés, criticité, rapports prêts et actions en retard |
| Manager / responsable de veille (`RESPONSABLE_VEILLE`) | Manager d’organisation ou propriétaire individuel du projet | Validations à traiter, recommandations proposées, échéances et signaux actifs |
| Analyste (`ANALYSTE`) | Membre `EQUIPE_VEILLE` | Documents sans qualification, preuves non vérifiées, signaux et CRAAP |
| Lecteur / décisionnaire (`LECTEUR`) | Membre lecteur | Rapports, risques prioritaires, recommandations et insights validés |
| Administrateur plateforme | Session super-administrateur séparée | `/admin` : supervision plateforme, utilisateurs, organisations, logs et pipeline |

Le tableau de bord projet est construit à partir du rôle renvoyé par le backend et des données du projet sélectionné. Il ne donne aucun droit supplémentaire. Les contrôles d’accès du backend restent l’autorité.

## KPI visibles sur `/dashboard`

### Direction / propriétaire

| KPI | Calcul | Lecture |
|---|---|---|
| Risques critiques ouverts | Risques non rejetés dont `criticality ≥ 15/25` | Priorité de revue; le score P×I est un classement ordinal, pas une perte attendue. |
| Risques validés | Risques `VALIDATED` / tous les risques du projet | Affiché en pourcentage uniquement s’il existe des risques. |
| Rapports validés | Nombre de rapports au statut `VALIDATED` | Rapports prêts pour une consultation décisionnelle. |
| Actions en retard | Actions TODO ou IN_PROGRESS avec une échéance passée | Actions à relancer ou à replanifier. |

### Manager / responsable de veille

| KPI | Calcul | Lecture |
|---|---|---|
| À valider | Alertes au statut `PENDING_REVIEW` | Éléments attendant une décision du responsable. |
| Recommandations proposées | Recommandations au statut `PROPOSED` | À valider, modifier ou rejeter avant exécution. |
| Actions en retard | Actions TODO ou IN_PROGRESS avec une échéance passée | Retards opérationnels du projet. |
| Signaux faibles actifs | Signaux sans `stale_since` | Pistes encore actives; leur détection n’équivaut pas à une validation. |

### Analyste

| KPI | Calcul | Lecture |
|---|---|---|
| Documents sans qualification | Documents traités moins les identifiants document ayant une décision de qualification | File indicative à traiter dans la page Qualifications. Les requalifications d’un même document ne gonflent pas le nombre. |
| Preuves non vérifiées | Preuves avec `verified = false` | À contrôler avant de les utiliser comme faits confirmés. |
| Signaux faibles actifs | Signaux sans `stale_since` | À examiner et qualifier humainement. |
| CRAAP moyen | Moyenne des cinq dimensions CRAAP, parmi les évaluations du projet | Résumé descriptif sur 2, pas une probabilité de fiabilité. `—` signifie qu’il n’existe pas d’évaluation. |

### Lecteur / décisionnaire

| KPI | Calcul | Lecture |
|---|---|---|
| Rapports validés | Rapports au statut `VALIDATED` | Synthèses validées disponibles. |
| Risques critiques ouverts | Risques non rejetés dont `criticality ≥ 15/25` | Risques prioritaires; ouvrir l’analyse liée pour le contexte. |
| Recommandations validées | Recommandations au statut `VALIDATED` | Propositions approuvées; consulter les actions associées. |
| Insights validés | Insights au statut `VALIDATED` | Constats stratégiques examinés par une personne. |

## Pages par parcours

Les liens ci-dessous correspondent aux routes de l’application. Certaines pages sont partagées entre plusieurs rôles; l’API applique les permissions à chaque opération.

| Phase MDDD | Pages | Parcours principal |
|---|---|---|
| Accueil et compte | `/`, `/login`, `/register`, `/register/organisation`, `/invitation/:token`, `/forgot-password`, `/reset-password/:token` | Découvrir VeilleAI, ouvrir ou créer un compte, rejoindre une organisation et gérer l’accès. |
| Administration | `/admin` | Super-administrateur plateforme : vue globale, gestion des comptes/organisations et supervision. Session séparée des rôles projet. |
| Pilotage transversal | `/dashboard`, `/alertes`, `/graph`, `/analyse/:projectId` | Lire les KPI selon son rôle, traiter les alertes, explorer le cadrage ou consulter une synthèse. |
| Cadrage | `/projects`, `/projects/new`, `/projects/:id`, `/projects/:id/workflow` | Créer le projet, préciser objectifs/hypothèses/questions, puis vérifier les étapes et accès. |
| Collecte | `/projects/:id/raw-items`, `/projects/:id/plans/:planId`, `/projects/:id/sources` | Configurer les sources et plans, lancer une collecte et contrôler les documents bruts reçus. |
| Traitement | `/projects/:id/processed`, `/projects/:id/noise`, `/projects/:id/enriched` | Examiner nettoyage, doublons, bruit, enrichissement, entités et documents en erreur. |
| Qualification | `/projects/:id/qualifications`, `/projects/:id/review`, `/projects/:id/qualification-config`, `/projects/:id/tags` | Appliquer ou contrôler KEEP/REVIEW/EXCLUDE, ajuster les règles et organiser les documents. |
| Qualité des preuves | `/projects/:id/craap`, `/projects/:id/craap/evaluations/:evaluationId`, `/projects/:id/triangulation` | Lire la grille CRAAP, vérifier les évaluations et traiter les contradictions entre sources. |
| Analyse | `/projects/:id/guided`, `/projects/:id/synthesis`, `/projects/:id/insights`, `/projects/:id/strategic-map` | Relier les preuves aux hypothèses/QCV, examiner les signaux et cartographier PESTEL/Porter/SWOT. |
| Criticité et décision | `/projects/:id/criticality`, `/projects/:id/risks`, `/projects/:id/decisions`, `/projects/:id/decision-tools`, `/projects/:id/validation` | Prioriser, documenter et valider les risques, recommandations, actions et critères de revue. |
| Diffusion | `/projects/:id/report` | Lire et diffuser un rapport validé. |

## KPI de phase et limites de mesure

| Phase | Indicateur calculable | Formule / source | Interprétation |
|---|---|---|---|
| Collecte | Documents bruts reçus | Nombre de `RawItem` du projet | Volume reçu; ne mesure pas à lui seul la couverture de toutes les sources possibles. |
| Traitement | Documents traités | Nombre de `ProcessedItem` | Volume pris en charge par le traitement. |
| Qualification | Documents avec décision enregistrée | Nombre distinct de `processed_item_id` qualifiés | Évite de compter les révisions comme de nouveaux documents. |
| Preuves | Preuves vérifiées / non vérifiées | `Evidence.verified` vrai/faux | Distingue les citations vérifiées des éléments qui demandent une revue. |
| CRAAP | Moyenne par dimension et nombre d’évaluations | Champs score des cinq dimensions | Les scores sont descriptifs; les résultats Brier/kappa doivent être interprétés selon leur échantillon et leurs annotateurs. |
| Signaux | Signaux actifs | `stale_since IS NULL` | Nombre de pistes actives, pas nombre de menaces confirmées. |
| Criticité | Risques critiques | `criticality ≥ 15`, hors rejet | Priorisation P×I; ne représente pas une probabilité statistique de perte. |
| Décision | Recommandations par statut et actions par statut | Agrégats `Recommendation.status` et `ActionItem.status` | Sépare propositions, validations et exécution. |
| Diffusion | Échecs de livraison | `DeliveryHistory.status = FAILED` | Échec connu du transport; un statut envoyé au fournisseur ne confirme pas la réception. |

Les KPI qui nécessitent des événements non collectés — temps passé, clics, taux de rebond, acceptation d’invitation, temps de réaction, précision analyste-IA, couverture réelle du marché ou lecture d’un rapport — ne sont pas inventés ni affichés comme mesurés. Ils exigent une instrumentation et une définition de dénominateur avant publication.

## Portée des données

Les KPI du bloc rôle sont agrégés sur le projet sélectionné. À défaut d’une fenêtre fournie, les compteurs couvrent les enregistrements disponibles pour ce projet; ils ne sont pas des taux hebdomadaires. Les widgets globaux de `/dashboard` peuvent avoir leur propre sélecteur de période. Les deux périmètres doivent être lus séparément.

