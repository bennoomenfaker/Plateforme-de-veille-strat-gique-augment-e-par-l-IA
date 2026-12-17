# Cadrage fonctionnel — Lot 4a-2 : évaluation CRAAP du contenu

> Date : 2026-12-17
> Statut : spécifications fonctionnelles uniquement. Aucune décision métier définitive imposée : les options sont explicitées et les arbitrages sont listés au §8. Aucune implémentation.

---

## 1. Objectif

Ajouter une évaluation **CRAAP du contenu** des documents collectés, distincte de la fiabilité de la source, de la pertinence de veille, du QCV et de la confiance LLM.

Finalité : rendre explicable, pour chaque document, **pourquoi** son contenu est considéré comme plus ou moins crédible, avec des éléments observables, et permettre à un analyste de valider, corriger ou rejeter la proposition.

Rappel de la distinction structurante :

- **Fiabilité de la source** = qui publie (émetteur, registre A–E, override projet, photographie sur `Evidence`).
- **Crédibilité du contenu (CRAAP)** = valeur de l'information elle-même, indépendamment de la réputation de l'émetteur.
- Une source officielle peut produire un contenu ancien, incomplet ou promotionnel.
- Une source inconnue peut produire un contenu récent, référencé et précis.

---

## 2. Utilisateurs et permissions

Rôles réellement présents dans le code (`OrgRole`) :

| Rôle | Lecture CRAAP | Configuration CRAAP | Déclencher une réévaluation | Validation / correction analyste |
|---|---|---|---|---|
| `PROPRIETAIRE` | oui | oui | oui | oui |
| `MANAGER` | oui | oui | oui | oui |
| `EQUIPE_VEILLE` | oui | oui | oui | oui |
| `LECTEUR` | oui | non (403) | non (403) | non (403) |
| Utilisateur non membre | non (403) | non (403) | non (403) | non (403) |

Aucun rôle `ANALYSTE` distinct n'existe actuellement. Si un rôle dédié devait être introduit, ce serait une décision de gouvernance hors 4a-2. L'interface ne doit jamais être seule garante de l'accès : le backend applique `OrgAccessService`.

---

## 3. Périmètre et non-périmètre

### Dans le périmètre fonctionnel

- Évaluer un **document** (`ProcessedItem`) selon les cinq critères CRAAP.
- Montrer chaque critère avec `score` ou `non évalué`, justification, ancrages textuels vérifiés et limites.
- Calculer un éventuel score global **optionnel** à partir de poids configurables par projet, avec couverture explicite.
- Conserver toutes les évaluations et toutes les décisions humaines, sans écrasement.
- Proposer une réévaluation explicite.
- Afficher la crédibilité du contenu séparément de la fiabilité source, de la pertinence, du QCV et de la confiance LLM.
- Configurer les options CRAAP par projet, sans valeurs codées en dur non documentées.

### Hors périmètre de 4a-2

- Modifier la formule QCV, ses poids ou ses seuils.
- Modifier `Evidence.weight`, la qualification ou le registre de source.
- Créer des signaux stratégiques, des risques, des recommandations ou des questions de veille (autres sous-lots).
- Mettre en place une mesure méthodologique de précision/rappel (P13).
- Lancer un appel LLM pendant la phase d'audit.
- Supprimer des données existantes.
- Ajouter LangChain ou LangGraph.

---

## 4. Définition opérationnelle des cinq critères

Chaque critère reçoit :

- `score` : nombre fini entre 0 et 1, **ou `null`** si non évaluable. `null` ne signifie jamais 0.
- `label` : libellé lisible (par exemple `FAIBLE`, `MOYEN`, `FORT`, `NON EVALUE` — seuils à valider).
- `rationale` : justification textuelle courte, sans affirmation non étayée.
- `anchors` : liste d'ancrages observables vérifiés par le backend (citation exacte + position) ou métadonnée nommée.
- `limitations` : ce qui manque ou ce qui empêche de conclure.
- `source` : `RULE`, `LLM` ou `ANALYSTE`.

### 4.1 Currency — Actualité

| Aspect | Contenu proposé |
|---|---|
| Question | L'information est-elle assez récente pour la décision de veille ? |
| Données disponibles | `published_at` (normalisée en UTC), `fetched_at`, `processed_at`, `metadata.published_date` |
| Évaluation | Règle déterministe : âge = date d'évaluation ou de collecte − date de publication, comparé à des fenêtres configurables par projet |
| Non disponible | date de mise à jour de l'article ; si elle est absente, ne pas l'inventer |
| Cas `UNKNOWN` | date de publication absente ou invalide |
| Justification attendue | date utilisée, date de référence, écart en jours, fenêtre appliquée |
| Limite | la fraîcheur dépend du sujet de veille ; les fenêtres doivent être configurables, pas universelles |

### 4.2 Relevance — Pertinence

| Aspect | Contenu proposé |
|---|---|
| Question | Le contenu répond-il au périmètre, aux axes, hypothèses ou questions du projet ? |
| Données disponibles | `DocumentQualification.relevance_score` (déterministe), `DocumentQualification` motifs/scores ; `EnrichedItem.relevance_score` (LLM, portée document) |
| Arbitrage à rendre | **ne pas créer un troisième score de pertinence** |
| Option recommandée | Réutiliser la pertinence **déterministe** de `DocumentQualification` comme valeur CRAAP `Relevance`, marquée `RULE`, lorsque la qualification existe |
| Repli | Si aucune qualification n'existe : `null` / `UNKNOWN` ; une proposition LLM peut être affichée comme proposition séparée, jamais comme mesure déterministe |
| Limite | `DocumentQualification` mesure l'adéquation de qualification (mots-clés/géo/concurrents), pas la pertinence de chaque information élémentaire ; CRAAP reste ici au niveau document |
| Alerte double comptage | La pertinence est déjà utilisée dans `Evidence.weight` puis dans le QCV ; elle ne doit pas être recomptée dans un score de crédibilité sans décision explicite |

### 4.3 Authority — Autorité du contenu

| Aspect | Contenu proposé |
|---|---|
| Question | Le document permet-il d'identifier un auteur ou un organisme compétent sur le sujet ? |
| Données disponibles | titre, texte nettoyé, acteurs/organisations extraits à l'étage 1 (`EnrichedItem.entities`), éventuelles mentions dans le texte ; `SourceRegistry.authority`/`expertise` pour le **contexte source** |
| Évaluation | Repérer les mentions d'auteur, d'organisme, de fonction ou d'expertise **dans le document**, avec citation exacte vérifiée |
| Règle | Ne jamais déduire une compétence non écrite dans le document ; une source officielle ne rend pas automatiquement le contenu « Authority = haut » |
| Cas `UNKNOWN` | aucun auteur/organisme identifiable ou aucun ancrage vérifiable |
| Limite | aucun champ auteur structuré dans `RawItem`/`ProcessedItem` ; la qualité réelle de l'auteur n'est pas vérifiable par le système |

### 4.4 Accuracy — Exactitude

| Aspect | Contenu proposé |
|---|---|
| Question | Les affirmations sont-elles vérifiables, cohérentes et étayées ? |
| Données disponibles | citations exactes vérifiées et localisées (`Evidence`, `quote-verification.ts`), chiffres/dates cités dans les faits (`raw_response.factual.facts[].figures/dateOrPeriod`), signaux de qualité de contenu, quasi-doublons |
| Évaluation | Signaux déterministes (présence de données chiffrées/urls/références repérables, citations vérifiées, qualité de contenu) + proposition LLM pour la cohérence interne et la vérifiabilité, avec ancrages exacts |
| Règle | Une affirmation sans élément justificatif n'est pas « fausse » : elle est **non étayée** ; une citation introuvable est rejetée |
| Cas `UNKNOWN` | texte trop court/incomplet, aucun élément exploitable, absence de références sans contradiction |
| Limite | la corroboration par d'autres sources indépendantes reste à construire (P10) ; ne pas la simuler dans CRAAP 4a-2 |

### 4.5 Purpose — Objectif

| Aspect | Contenu proposé |
|---|---|
| Question | Dans quel but le contenu est-il écrit ? Information, analyse, opinion, publicité, promotion, persuasion, propagande ? |
| Données disponibles | `metadata.advertisement` (`isAdvertisement`, `matches`), catégorie de source (contexte), contenu textuel |
| Évaluation | Règle déterministe pour la publicité/sponsoring déjà détectée + proposition LLM pour une catégorie d'intention (`INFORMATIVE`, `ANALYTICAL`, `OPINION`, `PROMOTIONAL`, `PERSUASIVE`, `PROPAGANDA`, `UNKNOWN`) avec ancrages |
| Règle | Ne pas confondre tonalité (`sentiment` positif/négatif) et intention ; ne pas déduire une propagande sans élément textuel |
| Cas `UNKNOWN` | contenu insuffisant ou ambigu |
| Limite | la détection d'intention est intrinsèquement probabiliste ; elle doit rester une proposition, jamais une certitude |

---

## 5. Scoring : options et règles proposées

### 5.1 Échelle

- Chaque critère : score continu `[0, 1]` ou `null`.
- Les bornes sont validées par le backend ; toute valeur hors bornes ou non finie rend la proposition invalide (pas de réparation silencieuse).
- Un score non nul pour Authority, Accuracy ou Purpose doit être justifié par au moins un ancrage textuel vérifié, sauf règle déterministe explicitement tracée.
- La justification et les ancrages sont obligatoires pour comprendre le score ; un score seul n'est pas exploitable.

### 5.2 Critères non renseignés

- `null` = non évalué / information insuffisante.
- `null` n'est **jamais** remplacé par 0 dans la moyenne.
- Le score global n'est calculé que sur les critères renseignés.
- La **couverture** (`criteria_evaluated / 5`, ou nombre de critères renseignés) est toujours affichée.
- Si la couverture est inférieure au minimum configuré, le score global vaut `null` avec motif `COVERAGE_INSUFFICIENT` ; les critères restent affichés individuellement.

### 5.3 Calcul du score global — options

| Option | Principe | Avantages | Limites | Recommandation |
|---|---|---|---|---|
| **A. Aucun score global** | Afficher uniquement les 5 critères et leurs justifications | Aucun poids arbitraire ; aucune fausse précision | Lecture moins immédiate pour comparer/trier | Acceptable si l'usage est qualitatif |
| **B. Moyenne égale** | Moyenne des critères renseignés | Simple, transparente | Poids implicites égaux non justifiés métier | Défaut provisoire possible après accord |
| **C. Poids configurables par projet** | `Σ(wᵢ × scoreᵢ) / Σ(wᵢ)` sur critères renseignés, poids lus dans la configuration | Cohérent avec QCV/qualification ; adaptable aux projets ; explicable | Nécessite un arbitrage métier des poids et seuils | **Recommandée si un score global est exigé** |
| **D. CRAAP intégré au QCV** | Modifier le poids des preuves/QCV avec la crédibilité | Une seule lecture | Change la sémantique du QCV, double comptage probable avec fiabilité/pertinence, risque de régression | **Non recommandée en 4a-2** ; à arbitrer plus tard, hors de ce lot |

Règles communes proposées pour l'option C :

- les poids sont des nombres dans `[0, 1]` ou `[0, +∞[` selon arbitrage, somme strictement positive ;
- un critère `null` est exclu du numérateur et du dénominateur ;
- le score global expose toujours `coverage` et la liste des critères manquants ;
- aucun seuil de qualité (« bon contenu ») n'est imposé sans validation métier ;
- les valeurs par défaut des poids et les seuils doivent être décidés explicitement (§8), pas codés arbitrairement.

### 5.4 Niveau de confiance / couverture

Ne pas réutiliser `confidence_score` LLM comme confiance de crédibilité. Exposer :

- `coverage` : nombre/ratio de critères évalués ;
- `evaluated_by` : `RULE`, `LLM`, `ANALYTE` mêlés ou par critère ;
- `proposal_status` : `PROPOSED`, `VALIDATED`, `CORRECTED`, `REJECTED` ;
- éventuellement `llm_confidence` stockée **pour audit uniquement**, affichée sous le libellé « Confiance LLM » et jamais présentée comme score CRAAP ou comme preuve de validité.

### 5.5 Gestion des informations contradictoires

- Une contradiction détectée dans le document est signalée dans `limitations` ou `rationale` et abaisse Accuracy ou Purpose avec justification.
- Une contradiction avec un autre document n'est **pas** inventée au niveau CRAAP 4a-2 ; elle relève du croisement des preuves (P10).
- Une information contradictoire n'est jamais supprimée : elle reste consultable.

---

## 6. Parcours utilisateur

### 6.1 Analyste / membre d'équipe (écriture)

1. Ouvre un document ou l'onglet « Preuves ».
2. Voit la section « Crédibilité du contenu (CRAAP) » séparée de « Fiabilité de la source (A–E) », « Pertinence », « QCV » et « Confiance LLM ».
3. Lit les cinq critères, leurs scores ou `Non évalué`, leurs justifications, leurs ancrages (citation localisée / métadonnée) et les limites.
4. Voit l'origine (`Règle`, `LLM`, `Analyste`), la version et la couverture.
5. Clique sur « Réévaluer » (déclenche une nouvelle version ; jamais d'écrasement des anciennes).
6. Pour une proposition : clique sur « Valider », « Corriger » ou « Rejeter » avec commentaire.
7. En cas de correction, un nouvel enregistrement analyste est créé ; l'ancienne proposition reste dans l'historique.

### 6.2 Lecteur (`LECTEUR`)

1. Consulte les mêmes évaluations et l'historique en lecture.
2. Ne peut pas configurer, réévaluer, valider, corriger ou rejeter.
3. Les actions peuvent être masquées côté UI ; le backend refuse malgré tout l'écriture (403).

### 6.3 Administrateur / propriétaire de projet

1. Ouvre la configuration du projet.
2. Règle les options CRAAP : activation de la proposition LLM, poids, seuils, fenêtres d'actualité, couverture minimale, etc. (liste exacte à arbitrer).
3. Chaque enregistrement est validé, versionné et refusé s'il est incohérent.
4. La modification de configuration ne réécrit jamais les évaluations passées ; une réévaluation explicite est requise pour en produire de nouvelles.

### 6.4 Utilisateur non membre

Toute tentative de lecture ou d'écriture est refusée (403/404 selon la route), avec message lisible ; aucune donnée d'un autre projet n'est exposée.

---

## 7. Règles métier

1. **Séparation stricte** : `SourceRegistry` ne fournit jamais directement un score CRAAP du contenu. La fiabilité source peut être affichée à côté comme contexte, jamais fondue dans CRAAP.
2. **Un document, plusieurs évaluations** : chaque évaluation est immuable et versionnée ; l'historique est conservé.
3. **Toute nouvelle proposition IA crée une nouvelle évaluation** ; elle ne remplace ni ne réécrit une validation analyste.
4. **Validation humaine prioritaire** : l'évaluation effective est la dernière évaluation validée/corrigée par un analyste ; à défaut, la dernière proposition automatique est affichée comme proposition non validée.
5. **Aucune note inventée** : une information absente donne `null`/`UNKNOWN` et une limitation.
6. **Justification obligatoire** : tout score non nul repose sur des éléments observables ; les citations proposées par le LLM sont vérifiées mot pour mot par le backend avec la localisation si disponible.
7. **Pas de recalcul à l'affichage** : lecture seule ; le calcul a lieu à la création/réévaluation et est stocké.
8. **Réévaluation** : déclenchée par nouvelle version d'enrichissement, changement de contenu/hash, changement de métadonnées pertinentes, changement de configuration/prompt/version, ou demande explicite. Si `input_hash` (contenu + config + version de prompt + métadonnées utiles) est inchangé, réutiliser l'évaluation existante au lieu de rappeler le LLM.
9. **Erreur LLM** : l'évaluation déterministe reste disponible ; aucune évaluation LLM n'est créée en erreur ; l'état est lisible (non évalué / indisponible) et relançable.
10. **Confiance LLM ≠ crédibilité** : ne jamais afficher la confiance de génération comme preuve de validité ou comme score CRAAP/QCV.
11. **Multi-projets** : toute donnée est scopée par `project_id`, avec contrôle d'appartenance à chaque route.
12. **Non-destruction** : aucune évaluation, décision ou version historique n'est supprimée.

---

## 8. Arbitrages métier à trancher avant implémentation

| # | Arbitrage | Options | Recommandation |
|---:|---|---|---|
| A1 | Pertinence CRAAP : source de vérité | `DocumentQualification.relevance_score` déterministe / `EnrichedItem.relevance_score` LLM / nouveau score | Réutiliser la pertinence déterministe de qualification ; ne pas créer de troisième score |
| A2 | Score global CRAAP | Aucun / moyenne égale / poids configurables | Aucun par défaut, ou poids configurables si un score global est demandé |
| A3 | Poids par défaut | Égaux / définis par le métier / pas de défaut | Ne pas imposer de poids arbitraires : décider explicitement avant codage |
| A4 | Relevance dans le score global | Incluse / exclue du score de crédibilité intrinsèque | Éviter le double comptage avec la pertinence déjà utilisée par QCV ; afficher les deux |
| A5 | Validation humaine obligatoire ou facultative | Obligatoire avant usage / facultative, proposition visible | Proposer obligatoire pour toute conclusion opposable ; facultative pour consultation |
| A6 | LLM activé par défaut | Oui / non / par projet | Non par défaut tant que les fournisseurs ne sont pas validés ; activable par configuration |
| A7 | Fenêtres d'actualité | Défauts par type de veille / configurables par projet | Configurables par projet, aucun seuil universel imposé |
| A8 | Correction analyste | Nouvelle ligne analyste / champ modifiable | Nouvelle ligne + revue append-only ; jamais de mise à jour destructive |

---

## 9. Critères d'acceptation fonctionnels

- Pour un document évalué, chaque critère affiche un score ou `Non évalué`, une justification et ses ancrages/limites.
- La crédibilité du contenu n'est jamais affichée comme une note de fiabilité de source, ni l'inverse.
- La confiance LLM n'est jamais présentée comme une validation CRAAP ou QCV.
- Une information manquante produit `null`/`UNKNOWN`, jamais 0 par défaut.
- Une citation non retrouvée dans le document est rejetée et signalée ; elle n'entre pas dans la justification.
- Une nouvelle proposition IA ne modifie ni ne supprime une validation analyste précédente.
- Une réévaluation crée une nouvelle version ; l'historique complet reste lisible.
- Un `LECTEUR` peut lire mais reçoit un refus d'écriture du backend ; un non-membre reçoit un refus.
- Deux projets avec des configurations CRAAP différentes donnent des résultats cohérents avec leur configuration.
- Aucun recalcul CRAAP n'est déclenché par le simple affichage d'un écran.
- Les fonctionnalités QCV, qualification, preuves, étiquetage et enrichissement ne régressent pas.
