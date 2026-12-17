# Proposition d'architecture analytique — VeilleAI

> **Date** : 2026-12-15
> **Objet** : proposer l'architecture métier, technique et méthodologique du futur moteur
> d'analyse de l'information de VeilleAI (après qualification), en réponse aux questions :
> comment **analyser** une information, comment **la mesurer**, comment **détecter des
> signaux**.
> **Statut** : proposition soumise à validation humaine. Aucun développement, aucune migration,
> aucune dépendance. L'état réel et les constats détaillés sont dans
> `docs/AUDIT_PHASE_ANALYSE_TRAITEMENT.md`.
> **Principe directeur** : **le LLM propose, le backend vérifie et calcule, l'analyste valide**.
> Aucun indicateur hétérogène n'est fusionné dans un score unique opaque.

---

## 1. Positionnement : de la qualification à la connaissance

```
DOCUMENT COLLECTÉ ET QUALIFIÉ  (existant : RawItem → ProcessedItem → DocumentQualification)
        ↓  extraction + preuves
INFORMATION EXTRAITE ET VÉRIFIÉE  (faits + Evidence localisées)
        ↓  évaluations séparées
INFORMATION ÉVALUÉE  (pertinence, CRAAP, nouveauté, importance, corroboration)
        ↓  interprétation
SIGNAL STRATÉGIQUE INTERPRÉTÉ  (force, orientation, urgence, criticité si risque)
        ↓  validation humaine
CONNAISSANCE EXPLOITABLE POUR LA DÉCISION  (recommandation, alerte, rapport, mise à jour QCV)
```

La qualification reste la porte d'entrée (`KEEP`, `REVIEW`, `EXCLUDE`) ; elle n'est pas
modifiée. L'analyse ne démarre que sur des documents autorisés (voir §2.1).

---

## 2. Architecture métier cible

### 2.1 Périmètre d'entrée

- Traiter en priorité les documents `DocumentQualification.decision = KEEP`.
- Les `REVIEW` ne sont analysés qu'après validation humaine explicite (statut dédié), ou
  marqués `INDICATIF` sans alimenter alertes ni conclusions.
- Les `EXCLUDE` ne sont jamais envoyés au moteur analytique.
- Un document déjà analysé à la même version (méthode + prompt + configuration projet +
  modèle) n'est pas réanalysé.

### 2.2 Objets métier

| Objet | Rôle | Répond aux questions |
|---|---|---|
| **Document qualifié** | source de l'analyse (`ProcessedItem` + `DocumentQualification`) | contexte |
| **Fait élémentaire (`Fact`)** | ce que le document affirme réellement : acteur, action/événement, objet, date, chiffres | 1, 2, 3, 4 |
| **Preuve (`Evidence`)** | citation exacte localisée (paragraphe, offsets) appuyant un fait | vérifiabilité |
| **Rattachement** | liens vers objectif, axe, hypothèse, question | 5, 6 |
| **Évaluation de pertinence** | vecteur de scores séparés par niveau | mesure |
| **Évaluation CRAAP** | qualité du contenu, distincte de la qualité de source | crédibilité |
| **Cotation source/information** | registre A–E + crédibilité 1–6 (type Admiralty) | crédibilité |
| **Indicateurs** | nouveauté, importance, urgence, corroboration | 7, 8, 11 |
| **Orientations** | opportunité(s), menace(s), avantage, faiblesse, risque, événement, tendance, rupture, mouvement concurrentiel | 9 |
| **Signal stratégique** | regroupement de faits/preuves sur un sujet/acteur dans le temps, avec force et cycle de vie | 10 |
| **Risque** | probabilité × impact, uniquement si risque identifié | criticité |
| **Recommandation** | surveiller, approfondir, alerter, aucune action | 11 |
| **Validation humaine** | statut et décision de l'analyste sur toute conclusion | gouvernance |

### 2.3 Séparation stricte des notions

| Notion | Question | Où elle vit | Ne remplace jamais |
|---|---|---|---|
| Pertinence | Est-ce que cela répond à mon besoin ? | scores multi-niveaux | fiabilité, criticité |
| Fiabilité source | Puis-je faire confiance à l'émetteur ? | `SourceRegistry` + snapshot `Evidence` | qualité du contenu |
| Crédibilité contenu | Ce document est-il fiable ? | `CraapEvaluation` | note de source |
| Force du signal | Est-ce un indice faible ou une évolution confirmée ? | `StrategicSignal` | fiabilité, pertinence, criticité |
| Importance | Quelles conséquences pour l'organisation ? | indicateur projet | criticité |
| Criticité | Gravité d'un risque identifié | `Risk` (P×I) | importance, sévérité d'anomalie |
| Bruit | Quelle part d'informations inutiles ? | `noise-stats` + métriques analytiques | qualité d'une analyse |

---

## 3. Workflow analytique cible

### 3.1 Étapes

| # | Étape | Entrée | Sortie | Acteur | Rejouable |
|---|---|---|---|---|---|
| 1 | Sélection | `ProcessedItem` + qualification + versions | liste bornée | backend | oui |
| 2 | Extraction factuelle | contenu nettoyé, contexte projet | `Fact[]`, `limits` | LLM + validation | oui |
| 3 | Vérification des preuves | citations, paragraphes | `Evidence[]` localisées | backend déterministe | oui |
| 4 | Rattachement | faits, IDs du contexte | liens objectif/axe/hypothèse/question | LLM + validation | oui |
| 5 | Pertinence | faits + cadrage | scores multi-niveaux | backend calcule, LLM note | oui |
| 6 | CRAAP contenu | document | 5 notes + justifications + score | LLM note, backend calcule | oui |
| 7 | Nouveauté / importance | faits + historique + objectifs | indicateurs | backend + LLM justifié | oui |
| 8 | Corroboration / indépendance | preuves, sources | voix indépendantes, contradictions | backend déterministe | oui |
| 9 | Orientations | faits/preuves + objectifs | orientations multiples justifiées | LLM propose, backend vérifie | oui |
| 10 | Force du signal | dimensions 5–9 | FAIBLE/MOYEN/FORT/NON_CLASSÉ + motif | backend (règles) | oui |
| 11 | Urgence | échéance, importance, fenêtre | niveau + justification | backend + LLM | oui |
| 12 | Criticité | risque identifié, P, I | `Risk` + niveau | backend calcule | oui |
| 13 | QCV / hypothèses | preuves | `HypothesisEvaluation` | backend déterministe | oui |
| 14 | Validation humaine | conclusion | statut validé/corrigé/rejeté | analyste | non |
| 15 | Exploitation | connaissance validée | alerte, recommandation, rapport | backend | oui |

### 3.2 Contrats structurés (proposition)

Chaque étape reçoit et renvoie un JSON strict, validé par un schéma (même approche que
`two-stage-schema.ts`, sans réparation silencieuse) :

- **Fait** : `{ id, statement, actor, eventType, subjectMatter, dateOrPeriod, figures[],
  evidenceIds[], attachment{objectiveIds, axisIds, hypothesisIds, questionIds}, limits }`.
- **Évaluation de pertinence** : `{ level: 'PROJET'|'OBJECTIF'|'AXE'|'HYPOTHESE'|'QUESTION'|'FAIT',
  targetId?, score(0-100), criteria[{code, note(1-5), weight, justification}],
  evidenceIds[], methodVersion }`.
- **CRAAP** : `{ currency{note, justification}, relevance{...}, authority{...},
  accuracy{...}, purpose{...}, score, partial:boolean, sourceGrade, informationCredibility(1-6),
  combined:'A2', methodVersion }`.
- **Orientation** : `{ type, statement, rationale, evidenceIds[], factIds[],
  attachment{...}, uncertainty, direction:'FAVORABLE'|'DEFAVORABLE'|'MIXTE', validations }`.
- **Signal** : `{ subject, subjectType, strength, reasonCodes[], dimensions{...},
  firstSeenAt, lastSeenAt, status, occurrences[], evidenceIds[] }`.
- **Risque** : `{ statement, probability(1-5)+justification, impact(1-5)+justification,
  criticality(P×I), level, evidenceIds[], horizon, status }`.
- **Recommandation** : `{ action, justification, evidenceIds[], confidence?, humanValidation }`.

### 3.3 Propriétés du moteur

- **Indépendance des étapes** : chaque étape a son statut et son journal ; une étape peut être
  relancée sans recalculer les étapes amont.
- **Reprise** : statuts `A_FAIRE`, `EN_COURS`, `FAIT`, `ECHEC_TEMPORAIRE` (réseau/quota),
  `ECHEC_DEFINITIF` (schéma/citation invalide), `A_VALIDER` ; relance bornée.
- **Versionnement** : `method_version`, `prompt_version`, `model_used`, version de la
  configuration analytique du projet, version du registre de sources et snapshot.
- **Traçabilité** : tout jugement renvoie à des preuves/faitIds ; tout calcul est reproductible.
- **Historique** : conserver les évaluations précédentes ; aucune suppression.
- **Idempotence** : clé document + version de méthode + modèle + configuration ; aucune
  analyse répétée inutile.
- **Isolation multi-projets / organisations** : chaque requête, table et clé est scopée
  `project_id` ; les contrôles d'accès passent par `OrgAccessService`.
- **Boucle contrôlée** : si une preuve manque ou si une contradiction apparaît, le workflow
  peut revenir à l'étape de vérification ou demander une pièce supplémentaire à l'analyste,
  sans écraser une conclusion validée.
- **Coût** : traitement par lots bornés, priorisation des `KEEP` utiles, comptage des appels
  et des tokens par job.
- **Points de validation humaine** : avant diffusion d'une conclusion, d'une alerte ou d'une
  criticité ; verrou explicite `A_VALIDER`.

---

## 4. Méthode de mesure de la pertinence

### 4.1 Scores multi-niveaux

Six scores séparés, sur 100, jamais agrégés en un seul score opaque :

| Niveau | Critères (note 1–5) | Poids par défaut | Seuils |
|---|---|---|---|
| Projet | lien avec la problématique, le type de veille, les périmètres, les mots-clés métier | 25 % | < 40 rejeté ; 40–59 faible ; 60–74 utile ; ≥ 75 central |
| Objectif | contribution à l'objectif, priorité de l'objectif | 20 % | idem |
| Axe | contribution à l'axe, priorité de l'axe | 15 % | idem |
| Hypothèse | capacité à confirmer/infirmer, précision du lien | 20 % | idem |
| Question clé | réponse directe à la question, précision | 10 % | idem |
| Fait / passage | autosuffisance, éléments concrets (acteur, date, chiffre), absence de hors-sujet | 10 % | < 50 : fait non exploitable seul |

Formule : `score_niveau = 20 × Σ(poids_c × note_c) / Σ(poids_c)` (0 si aucun lien, notes ≥ 1
sinon). Un niveau non renseigné dans le projet produit `null`, jamais 0 inventé.

### 4.2 Calcul et responsabilités
- Le **LLM** propose une note 1–5 par critère avec **justification obligatoire** et extrait
  de preuve.
- Le **backend** valide le barème, calcule le score, applique les seuils et refuse toute note
  sans justification.
- Les **pondérations et seuils** sont configurables par projet (JSON de configuration
  analytique) ; les valeurs ci-dessus sont les défauts proposés.
- **Validation humaine** : l'analyste peut corriger une note avec motif ; l'ancienne valeur
  reste dans l'historique.
- **Limites** : les notes LLM restent des jugements ; seule l'annotation d'un corpus de
  référence permettra de chiffrer précision et rappel.

---

## 5. CRAAP, fiabilité et cotation croisée

### 5.1 Trois objets distincts

1. **Qualité de la source** : `SourceRegistry` existant (A–E, score, justification,
   `is_official`, catégorie, version, historique, override projet). Photographie conservée sur
   chaque `Evidence`.
2. **Qualité du contenu** : grille CRAAP sur le document/passage, nouvelle.
3. **Qualité du fait extrait** : citation vérifiée + corroboration + crédibilité de
   l'information (1–6).

### 5.2 Grille CRAAP (contenu)

| Critère | Mesure | Signaux |
|---|---|---|
| Currency | fraîcheur par rapport à la date d'analyse et à l'horizon du projet | `published_at` (normalisé Lot 3), âge, période citée |
| Relevance | lien avec le besoin de veille | renvoi au score de pertinence, sans recopie |
| Authority | auteur, affiliation, expertise visibles | auteur/organisation, `is_official`, catégorie du registre |
| Accuracy | faits vérifiables, cohérence, chiffres sourcés | citations vérifiées, contradictions internes, corroboration |
| Purpose | intention de publication | publicité détectée, communiqué promotionnel, appel à l'action, ton |

Chaque critère : note 1–5 + justification obligatoire. Calcul :
`CRAAP = 20 × Σ(poids_c × note_c) / Σ(poids_c)`, avec poids par défaut (Currency 20 %,
Relevance 20 %, Authority 25 %, Accuracy 25 %, Purpose 10 %), configurables par projet.
Si moins de 3 critères sur 5 sont évaluables : résultat **partiel** (`partial = true`), jamais
présenté comme complet. Aucune note sans justification n'est acceptée.

### 5.3 Cotation croisée type Admiralty

- **Fiabilité source (A–F)** : A officielle/institutionnelle reconnue, B spécialisée fiable,
  C généraliste correcte, D peu fiable/opinion, E non fiable/propagande, F non évaluable
  (`UNKNOWN` du registre → F).
- **Crédibilité information (1–6)** : 1 confirmée par sources indépendantes, 2 probablement
  vraie, 3 possiblement vraie, 4 douteuse, 5 improbable, 6 invérifiable.
- **Cotation combinée** : ex. `A2`, `C3`, affichée en deux champs distincts. Le chiffre est
  calculé par le backend à partir de la vérification et de la corroboration ; le LLM peut
  proposer une justification.

### 5.4 Règle de non-confusion
Une source officielle A peut publier une information ancienne, promotionnelle ou hors
contexte : la note de source ne remplace jamais le CRAAP ni la crédibilité de l'information.

---

## 6. Classification des signaux faibles, moyens et forts

### 6.1 Définitions métier
- **Faible** : information précoce, peu corroborée ou incertaine, pouvant annoncer une
  évolution importante.
- **Moyen** : information plus consistante, avec des éléments de confirmation, portée à
  surveiller.
- **Fort** : événement ou évolution significatif soutenu par des preuves solides et
  suffisamment corroborées.

### 6.2 Dimensions mesurées (séparées)

| Dimension | Mesure |
|---|---|
| Nouveauté | première occurrence de ce fait/acteur/événement dans le projet ; distance temporelle ; similarité aux faits antérieurs (sémantique à terme) |
| Récurrence / évolution | occurrences par fenêtre 7/30/90 jours, variation |
| Corroboration | nombre de voix **indépendantes** (union-find domaine + `quote_hash`, existant) |
| Fiabilité des sources | grades/scores des preuves impliquées |
| Pertinence stratégique | scores multi-niveaux (niveau hypothèse/objectif) |
| Importance de l'acteur | concurrent direct/indirect, périmètre, priorité objectif/axe |
| Ampleur du changement | écart entre l'état décrit et l'état connu |
| Conséquences possibles | orientations et risques dérivés, justifiés |
| Caractère émergent / inhabituel | fréquence faible + croissance + absence d'antécédent |
| Contradictions / incertitudes | preuves `CONTRADICT`, sources divergentes, `limits` |

### 6.3 Règles de classification (backend, configurables)

- **FORT** : ≥ 2 sources indépendantes fiables (grade ≥ B, ou ≥ 2 sources ≥ C)
  corroborantes, **ou** 1 source officielle A avec preuve directe sur un objectif/hypothèse
  prioritaire ; **et** pertinence ≥ 60 ; **et** aucune contradiction majeure non résolue.
- **MOYEN** : 1 source fiable avec preuve directe, ou plusieurs sources de fiabilité moyenne
  cohérentes, ou émergence confirmée par ≥ 2 documents ; pertinence ≥ 50 ; incertitudes
  résiduelles acceptées.
- **FAIBLE** : 1 seule mention, ou sources peu fiables/non évaluées, ou fait émergent non
  corroboré, ou contradictions non résolues ; pertinence ≥ 40.
- **NON_CLASSÉ** : preuve insuffisante, pertinence < 40, aucun fait vérifié → le système
  refuse de conclure.

Le LLM peut proposer une classe et un argumentaire ; la classe persistée est celle de la
règle backend (un écart documenté est possible et soumis à validation humaine).

**Propriétés à préserver** : force du signal ≠ fiabilité de la source ; ≠ pertinence ;
≠ criticité ; un signal faible peut annoncer une menace majeure ; un signal fort n'est pas
un risque critique ; une information peut être opportunité et menace à la fois.

### 6.4 Cycle de vie
`NOUVEAU` → `EN_OBSERVATION` → `CONFIRME` / `INFIRME` / `PERIME`. Chaque état conserve
l'historique des occurrences, sources, dimensions, motifs et validations. Aucune suppression
(le `WeakSignalService` actuel qui efface son historique est à remplacer ou corriger).

---

## 7. Orientations stratégiques (opportunité / menace)

- Types : `OPPORTUNITE`, `MENACE`, `AVANTAGE`, `FAIBLESSE`, `RISQUE`, `EVENEMENT`,
  `TENDANCE`, `RUPTURE`, `MOUVEMENT_CONCURRENTIEL`.
- Plusieurs orientations par information ; chacune cite au moins un fait/preuve et le ou les
  objectifs/hypothèses concernés. Sans preuve, rejetée.
- Éléments favorables et défavorables conservés ; incertitudes (`limits`, contradictions,
  sources non évaluées) conservées.
- Classement contextualisé par rapport aux objectifs et hypothèses du projet ; l'analyste
  confirme, requalifie ou rejette chaque orientation.
- Aucune confusion avec la criticité : l'orientation est une lecture ; la criticité n'existe
  que pour un risque identifié et coté.

---

## 8. Matrice de criticité 5×5 et priorisation

- **Probabilité** 1–5 justifiée (1 très improbable … 5 quasi certain), tenant compte de la
  corroboration.
- **Impact** 1–5 justifié (1 négligeable … 5 critique pour un objectif prioritaire).
- **Criticité** = `P × I` (1–25), **calculée par le backend**.
- **Seuils par défaut, configurables par projet** : 1–4 faible ; 5–9 modéré ; 10–14 élevé ;
  15–25 critique. La valeur brute `P × I` reste stockée.
- **Conditions** : uniquement si un risque ou un événement incertain est explicitement
  identifié et que `P` et `I` sont justifiés. Une information sans risque a une criticité
  `null` (jamais un article transformé automatiquement en risque).
- **Traçabilité** : justifications, preuves, hypothèses/objectifs liés, horizon, version de
  méthode, statut de validation, historique.
- **Opportunités** : grille dédiée (attractivité, probabilité de matérialisation, cohérence
  objectifs, fenêtre de temps), jamais confondue avec la matrice des risques.
- **Indicateurs séparés** : pertinence, CRAAP, importance, nouveauté, urgence, confiance,
  probabilité, impact restent des champs distincts.

---

## 9. Bruit, précision et qualité analytique

### 9.1 Indicateurs séparés
- **Bruit documentaire** : existant T-6.2 (`t6.2-v1`) — doublons exacts, quasi-doublons,
  incomplets, publicités, hors périmètre sur documents vus ; erreurs techniques à part.
- **Précision analytique** : `informations pertinentes / informations évaluées × 100`.
- **Taux de bruit analytique** : `informations non pertinentes / informations évaluées × 100`
  (= 100 − précision).
- Indicateurs complémentaires : taux de doublons (existant), quasi-doublons (existant), faux
  positifs/négatifs, citations vérifiées, preuves exploitables, sources indépendantes, taux
  de corroboration.

### 9.2 Corpus de référence (obligatoire pour toute mesure sérieuse)
1. Constituer un corpus de 100 à 300 informations (documents et faits), stratifié (source,
   plan, décision de qualification, langue, période).
2. Faire annoter par au moins 2 analysts avec grille et consignes versionnées : pertinence,
   crédibilité, orientation, force du signal.
3. Calculer l'accord inter-annotateurs (kappa de Cohen / alpha de Krippendorff) ; réviser la
   grille si l'accord est faible.
4. Mesurer le moteur : précision, rappel, F1, matrice de confusion, kappa ; pour les scores,
   erreur moyenne absolue.
5. Publier toute métrique avec son dénominateur et la taille du corpus ; rendre le protocole
   et le script reproductibles.

Sans corpus : aucune affirmation de précision/rappel n'est autorisée.

---

## 10. Architecture technique proposée

### 10.1 Modules NestJS

| Composant | Rôle | Réutilise |
|---|---|---|
| `AnalysisOrchestrator` (nouveau) | pilote les étapes, statut, reprise, idempotence, versions | modèles `AnalysisRun`/`AnalysisStep`, patterns `ProcessingService`/`EnrichmentAttempt` |
| `FactExtractionService` (nouveau) | appelle Prompt 1, valide, persiste faits + limites | `two-stage-schema.ts`, `quote-verification.ts`, `paragraph-index.ts` |
| `RelevanceScoringService` (nouveau, pur) | calcule les scores multi-niveaux et seuils | configuration projet |
| `CraapService` (nouveau) | valide la grille CRAAP et calcule scores partiels/globaux | `SourceRegistryService` |
| `SignalService` (nouveau, pur + persistance) | force du signal, cycle de vie, corroboration | `qcv-status.ts` (union-find), `Evidence` |
| `OrientationService` (nouveau) | structure et vérifie les orientations | sorties étage 2 existantes |
| `RiskService` (nouveau, pur) | `P × I`, seuils, matrice | configuration projet |
| `AnalysisValidationController/Service` | validation humaine, reprise, rejet motivé | `InformationTag`/`TaggingService` existant |
| `AiEnrichmentService` (existant) | à adapter : filtrer `KEEP`, déléguer la persistance des faits/étiquettes, exposer les étapes | — |
| `InsightEngine` (existant) | à rebrancher sur les signaux stratégiques ; corriger `WeakSignalService` | — |
| `AlertesService` (existant) | à paramétrer et brancher sur les conclusions validées | — |

Les calculs (scores, seuils, `P × I`, force du signal, corroboration) sont des **fonctions
pures sans base ni réseau**, testables unitairement, comme `qcv-status.ts`, `tag-rules.ts`,
`cleaning.ts` ou `noise.calculator.ts` aujourd'hui.

### 10.2 Orchestration : comparaison et recommandation

| Option | Verdict |
|---|---|
| **A. Orchestration NestJS maison** | **Recommandée à court terme** : zéro dépendance, même langage, contrôle total de la traçabilité, de l'isolation et des validations humaines ; les briques existent déjà |
| **B. LangChain JS + LangGraph TS** | Envisageable **après POC isolé** si les besoins conditionnels, interruptions humaines et reprise fine dépassent le moteur maison ; stocker les checkpoints en PostgreSQL et garder les validateurs/calculs côté backend |
| **C. Microservice Python LangGraph** | **Écartée** : service, langage et coûts d'exploitation supplémentaires sans avantage décisif |

Détail de la comparaison (compatibilité, complexité, maintenance, performances, mémoire,
coûts, tests, traçabilité, erreurs, reprise, validation humaine, isolation) : voir
`docs/AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §12.

### 10.3 Contraintes de conception
- Aucun framework d'orchestration n'est nécessaire pour commencer ; ne pas installer
  LangChain/LangGraph sans décision explicite.
- Les fournisseurs LLM (Mistral → Groq → Ollama) restent derrière `LlmProviderService` ; le
  modèle et la version de prompt sont tracés par analyse.
- Les sorties LLM restent validées par des schémas stricts ; le backend ne répare jamais une
  sortie invalide.
- Les données et traitements restent isolés par projet/organisation.

---

## 11. Modèle de données : réutilisation et extensions

### 11.1 Réutilisation (aucune modification)
`ProjectObjective`, `ProjectAxis`, `ProjectHypothesis`, `CollectionPlan`,
`ProjectKeyword`, `Competitor`, `ProcessedItem`, `DocumentQualification`, `EnrichedItem`,
`EnrichedItemVersion`, `EnrichmentAttempt`, `AiEnrichmentJob`, `Evidence`,
`HypothesisEvaluation`, `SourceRegistry` + historique + override,
`ProjectTagDefinition`, `InformationTag`, `Insight`, `Alert`, `Report`, `WeakSignal`,
`TrendPoint`.

### 11.2 Sans migration (POC ou stockage transitoire)
- Filtrer l'enrichissement sur `KEEP` (filtre applicatif).
- Corriger les bugs du signal faible.
- Stocker faits et évaluations en JSON dans `EnrichedItem.raw_response` et/ou utiliser
  `InformationTag` pour orientations/force avec justification et statut de revue.
- **Limite** : ces données ne sont pas typées ni requêtables de façon fiable ; acceptable
  pour un POC, insuffisant pour un moteur de décision pérenne.

### 11.3 Extensions additives recommandées
| Modèle proposé | Champs clés | Justification |
|---|---|---|
| `Fact` | `project_id`, `enriched_item_id`, `statement`, `actor`, `event_type`, `subject_matter`, `date_or_period`, `figures`, `attachment` JSON, `limits` JSON, `version` | répondre aux questions 1–4, requêtable |
| `CraapEvaluation` | `project_id`, cible (`evidence_id`/`enriched_item_id`), 5 notes + justifications, `score`, `partial`, `source_grade`, `information_credibility`, `method_version`, `model_used`, `validated` | crédibilité contenu distincte de la source |
| `StrategicSignal` | `project_id`, `subject`, `subject_type`, `strength`, `status`, `first_seen_at`, `last_seen_at`, `reason_codes`, dimensions JSON, `method_version` | force + cycle de vie du signal |
| `SignalEvidence` | `signal_id`, `evidence_id`, `project_id`, `role` (`SUPPORT`/`CONTRADICT`/`CONTEXT`) | traçabilité signal ↔ preuves |
| `Risk` | `project_id`, `signal_id?`, `statement`, `probability`, `impact`, `criticality`, justifications, `horizon`, `status`, preuves liées | criticité `P × I` sans transformer tout article en risque |
| `Recommendation` | `project_id`, `action`, `justification`, preuves liées, `status` | exploitation décisionnelle |
| `AnalysisRun` / `AnalysisStep` | `project_id`, document, étape, statut, entrées/sorties JSON, versions, erreurs, horodatage | orchestration, reprise, historique, idempotence |

Les migrations correspondantes seront **additives**, avec `project_id`, contraintes
composites et index par projet, comme le modèle d'étiquetage existant. Aucune migration
n'est créée pendant cet audit.

### 11.4 Esquisse Prisma (indicative, non appliquée)

```prisma
model Fact {
  id                String   @id @default(uuid())
  project_id        String
  enriched_item_id  String
  statement         String   @db.Text
  actor             String?
  event_type        String?
  subject_matter    String?
  date_or_period    String?
  figures           Json?
  attachment        Json?
  limits            Json?
  method_version    String
  created_at        DateTime @default(now())
  @@index([project_id, enriched_item_id])
}

model CraapEvaluation {
  id                      String   @id @default(uuid())
  project_id              String
  enriched_item_id        String
  currency                Int
  currency_justification  String   @db.Text
  relevance               Int
  relevance_justification String   @db.Text
  authority               Int
  authority_justification String   @db.Text
  accuracy                Int
  accuracy_justification  String   @db.Text
  purpose                 Int
  purpose_justification   String   @db.Text
  score                   Float?
  partial                 Boolean  @default(false)
  method_version          String
  model_used              String?
  created_at              DateTime @default(now())
  @@index([project_id, enriched_item_id])
}

model StrategicSignal {
  id             String   @id @default(uuid())
  project_id     String
  subject        String
  subject_type   String
  strength       String
  status         String   @default("NOUVEAU")
  reason_codes   String[] @default([])
  dimensions     Json?
  first_seen_at  DateTime
  last_seen_at   DateTime @default(now())
  method_version String
  created_at     DateTime @default(now())
  updated_at     DateTime @updatedAt
  @@index([project_id, strength, status])
  @@index([project_id, subject])
}

model Risk {
  id                     String   @id @default(uuid())
  project_id             String
  signal_id              String?
  statement              String   @db.Text
  probability            Int
  probability_justification String @db.Text
  impact                 Int
  impact_justification   String   @db.Text
  criticality            Int
  level                  String
  horizon                String?
  status                 String   @default("A_VALIDER")
  created_at             DateTime @default(now())
  updated_at             DateTime @updatedAt
  @@index([project_id, criticality])
}
```

*(Esquisse volontairement minimale ; contraintes de clé composite, CHECK et liens vers
`Evidence` à ajouter après validation.)*

---

## 12. Scénarios de validation (résumé)

Les cinq scénarios demandés — lancement produit concurrent, nouvelle réglementation,
technologie émergente, difficulté financière d'un acteur, informations contradictoires —
sont déroulés étape par étape (information → preuve → pertinence → CRAAP → corroboration →
signal → orientation → importance → urgence → criticité → validation, avec refus de conclure)
dans `docs/AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §15.

Points transverses attendus dans les cinq cas :
- une seule source ou des reprises d'un même communiqué ne produisent pas un signal fort ;
- une source officielle garde une crédibilité d'information distincte de sa note de source ;
- un fait émergent non corroboré reste un signal faible à surveiller, sans criticité ;
- une contradiction déclenche une demande de pièce et l'interdiction de conclure ;
- toute conclusion substantielle et toute criticité passent par une validation humaine.

---

## 13. Dépendances entre futurs lots et priorités

```
P0 correctifs (filtre KEEP, bugs signaux, accès copilote)
   └─▶ Lot 4a : faits + pertinence + orchestration locale (sans migration ou additive légère)
          ├─▶ T-5.8 CRAAP + crédibilité Admiralty
          ├─▶ T-6.3 nouveauté / importance / urgence
          ├─▶ T-6.5 orientations multiples
          │        └─▶ T-6.6 signaux : force + cycle de vie + alertes expliquées
          │                 └─▶ T-6.4 criticité P×I (si risques identifiés)
          ├─▶ Intégration étiquettes (InformationTag) + UI de revue
          └─▶ Corpus de référence + métriques (dépend du moteur)
                   └─▶ T-7.1 orchestration globale et budget LLM
                            └─▶ POC LangGraph (option B) si justifié
```

| Priorité | Contenu | Complexité |
|---|---|---|
| P0 | filtre `KEEP` avant enrichissement ; correction bugs signaux faibles ; garde d'accès copilote | faible |
| P1 | socle analytique (faits, pertinence multi-niveaux, orchestration, reprise) | moyenne |
| P1 | CRAAP contenu + crédibilité de l'information | moyenne |
| P1 | nouveauté, importance, urgence | moyenne |
| P1 | orientations multiples structurées | moyenne |
| P1 | force du signal et cycle de vie | moyenne à élevée |
| P2 | criticité `P × I`, matrice 5×5, opportunités séparées | moyenne |
| P2 | corpus, annotation, précision/rappel/F1, kappa | moyenne (humain) |
| P2 | étiquettes intégrées au pipeline + UI | faible à moyenne |
| P2 | orchestration globale | élevée |
| P3 | POC LangGraph TS | moyenne |
| P3 | dette : stub `analyseProject`, code mort, copilote validé, seuils, legacy | faible à moyenne |

---

## 14. Risques techniques et méthodologiques

| Risque | Mitigation |
|---|---|
| Biais ou hallucination du LLM | LLM propose, backend vérifie/calcule, preuves obligatoires, validation humaine |
| Fusion imprudente d'indicateurs | champs distincts, UI et API séparées, revue méthodologique |
| Analyse de documents hors périmètre | filtre `KEEP` strict |
| Coûts LLM non maîtrisés | lots bornés, priorisation, budget/quota par projet, idempotence |
| Migration lourde | migrations additives, sauvegarde restaurée, tests locaux |
| Complexité d'orchestration prématurée | moteur maison d'abord, LangGraph seulement après POC |
| Fausses alertes | alerte uniquement après validation et seuils configurables |
| Perte d'historique | conservation des versions et des occurrences (corriger le remplacement actuel) |
| Mesures non défendables | aucune métrique sans corpus, dénominateur et protocole |
| Fuite inter-projets | `project_id` partout, contrôles `OrgAccessService`, FK composites |

---

## 15. Décisions nécessitant une validation humaine

1. Stockage JSON transitoire **vs** migration additive des modèles analytiques.
2. Valeurs par défaut des pondérations et seuils (pertinence, CRAAP, signaux, criticité).
3. Sémantique des orientations et gestion des cas multi-orientations.
4. Fenêtres temporelles et critères de confirmation/infirmation des signaux faibles.
5. Conditions de déclenchement des alertes et niveau de validation requis.
6. Constitution du corpus de référence (taille, périmètre, annotateurs).
7. Choix de l'orchestration : moteur NestJS ou POC LangGraph TS ; refus du microservice
   Python.
8. Traitement des documents `REVIEW`.
9. Gouvernance des étiquettes et durée de conservation des historiques.
10. Nettoyage du legacy et du code mort.

---

## 16. Roadmap détaillée des phases suivantes (sans démarrage)

| Phase | Contenu | Sortie attendue | Condition de sortie |
|---|---|---|---|
| **Phase A — Correctifs préalables** | filtre `KEEP`, correction `WeakSignalService`, accès copilote | pipeline propre avant mesures | tests verts, bruit non analysé |
| **Phase B — Faits et socle analytique** | `Fact`, extraction validée, rattachements, pertinence multi-niveaux, moteur d'étapes avec reprise, historique et idempotence | API et stockage des faits + évaluations | un document `KEEP` produit des faits traçables et rejouables |
| **Phase C — Crédibilité** | T-5.8 CRAAP contenu + crédibilité de l'information 1–6 + combinaison Admiralty | évaluations CRAAP justifiées, séparées de `SourceRegistry` | aucune note sans justification |
| **Phase D — Indicateurs** | T-6.3 nouveauté, importance, urgence, historiques | indicateurs dédiés | seuils configurables, justification présente |
| **Phase E — Interprétation et signaux** | T-6.5 orientations multiples, T-6.6 force et cycle de vie des signaux, alertes expliquées | `StrategicSignal`, `SignalEvidence` | signal faible/moyen/fort calculé backend, historique conservé |
| **Phase F — Criticité** | T-6.4 `Risk`, `P × I`, matrice 5×5, grille opportunités | `Risk` + UI matrice | criticité uniquement si risque identifié et validé |
| **Phase G — Mesure scientifique** | corpus de référence, annotation, kappa, précision/rappel/F1, faux positifs/négatifs | rapport d'évaluation reproductible | corpus ≥ 100 informations, accord évalué |
| **Phase H — Orchestration globale** | T-7.1 chaîne complète collecte → qualification → analyse → validation → alertes, budgets LLM | exécution de bout en bout | une étape en échec n'entraîne ni perte ni doublon |
| **Phase I — Option LangGraph (POC)** | `@langchain/langgraph` TS sur un flux isolé, checkpoints PostgreSQL | décision go/no-go | comparaison écrite avec le moteur maison |
| **Phase J — Nettoyage et industrialisation** | dette (`analyseProject`, code mort, copilote, legacy), paramétrage complet, monitoring/coûts | code stabilisé | tests verts, aucune régression |

**Prochaine action attendue** : validation humaine de cette proposition, puis autorisation
éventuelle de la Phase A et de la Phase B. Aucun développement n'est entamé dans cet audit.

