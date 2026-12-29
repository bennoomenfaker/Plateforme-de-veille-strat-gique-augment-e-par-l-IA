# Architecture fonctionnelle et technique — VeilleAI

> Document de référence métier et technique.
> Version : 2026-12-03. Portée : travail **local uniquement** (`localhost`), aucun push,
> aucune modification de production, aucune suppression de données.
> La feuille de route associée (cases à cocher) vit dans
> `docs/PLAN_AMELIORATION_VEILLEAI.md`.
> La convention détaillée d'étiquetage, les quatre niveaux d'évaluation, SMART et la
> matrice de criticité vivent dans
> `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`.

---

## 1. Objet et principe directeur

VeilleAI ne doit pas être un « résumeur d'articles avec un LLM ». C'est une plateforme
générique de **veille stratégique multi-projets** qui transforme des informations
collectées en **connaissances vérifiables**, en **signaux stratégiques** et en
**décisions exploitables**.

Le projet « cellule de veille » n'est qu'un cas d'usage parmi d'autres : veille
concurrentielle, réglementaire, technologique, scientifique, territoriale,
réputationnelle, commerciale, etc.

Règle de séparation des responsabilités, valable à chaque étape :

| Acteur | Rôle |
|---|---|
| Le LLM | propose (résumé, citation candidate, polarité, classification, interprétation) |
| Le backend | vérifie (citation présente dans le texte, schéma JSON, calculs, seuils, déduplication) |
| L'analyste | valide (rattachement, preuve, risque, recommandation) |

Aucune preuve, citation, date, page, tarif ou conclusion ne doit être inventée.
Une citation introuvable dans le document source est **rejetée**, pas « corrigée ».

---

## 2. Les trois niveaux de connaissance

C'est la distinction structurante du produit. Un article n'est pas une preuve ;
une preuve n'est pas une conclusion.

| Niveau | Définition | Exemple | Modèle cible |
|---|---|---|---|
| **Document** | Une unité collectée, telle que publiée. | Un article de presse, un PDF, un post. | `RawItem` + `ProcessedItem` |
| **Information / Preuve** | Un fait élémentaire, cité mot pour mot, rattaché à un passage. | « Concurrent X lance une gamme destinée aux jeunes voyageurs. » | `Evidence` (à étendre : paragraphe, offsets, page) |
| **Connaissance stratégique** | Un ensemble de preuves croisées qui soutient une interprétation. | « X prépare une expansion commerciale sur le segment jeunes. » | `StrategicSignal` (à créer) |

Conséquences techniques :

- une **relation explicite** `Evidence → Document` (avec localisation exacte) ;
- une **relation explicite** `StrategicSignal → Evidence[]` (avec sources indépendantes) ;
- une preuve peut appartenir à **plusieurs** connaissances (multi-étiquettes) ;
- aucune conclusion ne peut exister sans preuves rattachées et vérifiées ;
- une preuve rejetée ou hors périmètre n'est jamais supprimée : elle change de statut.

---

## 3. Cycle de traitement en 9 étapes

| # | Étape | Produit attendu | État actuel | Phase |
|---|---|---|---|---|
| 1 | **Collecte** | articles, documents, rapports, publications, données ; sources et dates | RSS / WEB / PDF existants ; API à ajouter ; `CollectionJob` | existant |
| 2 | **Détection du bruit** | doublons exacts/quasi-doublons, syndication, publicités, contenus vides ou incomplets, hors sujet | déduplication `RawItem.hash` globale seulement | P7 |
| 3 | **Qualification** | pertinence par rapport au projet, objectifs, axes, hypothèses, questions ; décision `KEEP` / `REVIEW` / `EXCLUDE` | filtrage par mots-clés OR, sans motif ni historique | P3 |
| 4 | **Extraction et vérification** | paragraphes, citations, dates, acteurs, faits élémentaires, preuves vérifiables | extraction article entier ; `Evidence` + citation exacte (P1) | P9 |
| 5 | **Attribution des étiquettes** | nature, force, orientation, effet, thématique, rattachement, temporalité, statut | une seule hypothèse par article, champs JSON non normalisés | P9 |
| 6 | **Évaluation** | fiabilité source, qualité contenu, pertinence, nouveauté, importance, corroboration, confiance, criticité | fiabilité A–E (P2) ; QCV (P1) ; CRAAP contenu absent | P8 |
| 7 | **Croisement et analyse** | convergences, contradictions, tendances, signaux faibles, menaces, opportunités | `insight-engine` partiel ; pas de croisement structuré | P10 |
| 8 | **Évaluation des hypothèses et objectifs** | soutien, contradiction, lacunes, niveau de réponse aux questions, SMART | QCV par hypothèse (P1/P2) ; objectifs non évalués | P11 |
| 9 | **Aide à la décision** | synthèses, alertes, recommandations, plans d'action sourcés | alertes simples, `ai-copilot` non sourcé | P12 |

### 3.1 Détail technique et correspondance avec les phases

| Étape | Sous-étapes techniques | Modèles cibles | Phase |
|---|---|---|---|
| Collecte | RSS, WEB, API, PDF, upload ; fréquence ; sources | `CollectionJob`, `RawItem`, `CollectionPlan*` | existant |
| Bruit | déduplication, quasi-doublons, syndication, publicité, contenu vide | `InformationStatus`, `DocumentQualification` | P7 / P10 |
| Qualification | mots-clés `REQUIRED` / `CONTEXT` / `EXCLUDED`, géographie, concurrents, seuils projet | `ProjectKeyword`, `ProjectPerimeter`, `DocumentQualification` | P3 |
| Extraction | segmentation, offsets, page, citation exacte | `Evidence` étendu | P9 |
| Étiquetage | multi-dimensions, multi-axes, multi-hypothèses | `InformationTag`, `ProjectTagDefinition` | P9 |
| Évaluation | CRAAP source/contenu, QCV, importance, nouveauté, urgence | `SourceRegistry`, `CraapEvaluation`, `HypothesisEvaluation` | P2 / P8 |
| Croisement | groupes, indépendance, contradictions, chronologie | `StrategicSignal`, `SignalEvidence` | P10 |
| Hypothèses / objectifs | conclusion explicable, lacunes, SMART | `HypothesisEvaluation`, `ObjectiveSmartEvaluation` | P11 |
| Décision | risques `P×I`, recommandations, alertes expliquées | `Risk`, `Recommendation`, `Alert` étendu | P12 |

Le cycle est **itératif** : une information « à examiner » peut entrer dans le cycle
plus tard, quand le périmètre ou les hypothèses évoluent.

---

## 4. Scores distincts — ne jamais fusionner

Unscore unique est un contresens méthodologique. Chaque indicateur mesure une chose
différente, est stocké séparément, et affiché avec sa justification.

| Indicateur | Ce qu'il mesure | Portée | Calcul / stockage |
|---|---|---|---|
| **Taux de bruit** | part des informations inutiles ou hors périmètre | collecte / lot | `(doublons + incomplets + pubs + hors périmètre) / collectés` ; stocké par `CollectionJob` |
| **Pertinence** | lien avec la question, l'axe et les objectifs | document **et** information | LLM propose, backend normalise ; `Evidence.relevance` |
| **Fiabilité CRAAP** | qualité de la source et crédibilité du contenu | source **et** contenu | source : `SourceRegistry` (A–E) ; contenu : signaux vérifiables |
| **Importance stratégique** | importance pour l'organisation | information / connaissance | dépend du projet (seuils configurables) |
| **Nouveauté** | caractère nouveau ou émergent | information / connaissance | comparaison historique (premières occurrences, similarité) |
| **Urgence** | délai de réaction nécessaire | information / connaissance | règles projet (échéance, criticité, événement) |
| **Confiance de l'analyse** | solidité des preuves disponibles | connaissance | nombre de sources indépendantes, vérification, contradictions |
| **Probabilité du risque** | chance que le risque se réalise | risque | 1–5, justifiée |
| **Impact du risque** | gravité des conséquences | risque | 1–5, justifiée |
| **Criticité du risque** | priorisation | risque | `Probabilité × Impact`, **jamais** sur un article sans risque identifié |

### 4.1 Matrice de criticité 5 × 5

`Criticité = Probabilité × Impact` — les deux valeurs sont conservées séparément.

| P ↓ / I → | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **1** | 1 | 2 | 3 | 4 | 5 |
| **2** | 2 | 4 | 6 | 8 | 10 |
| **3** | 3 | 6 | 9 | 12 | 15 |
| **4** | 4 | 8 | 12 | 16 | 20 |
| **5** | 5 | 10 | 15 | 20 | 25 |

Seuils par défaut, **à calibrer par projet** :
`1–4 faible`, `5–9 modéré`, `10–14 élevé`, `15–25 critique`.

Garde-fou : une information très pertinente n'est pas automatiquement un risque
critique. Le lancement d'un produit concurrent peut être une opportunité, une menace,
ou les deux — c'est l'analyse qui le détermine, preuves à l'appui.

**Implémentation (2026-12-29, PR #30)** : `computeCriticality()` et
`explainCriticality()` (`backend/src/decision/risk-math.ts`) partagent le même
calcul. L'explication expose la formule (`P × I = n/25`), la contribution
normalisée de chaque facteur avec la définition de son échelle, le niveau
résultant selon les seuils du projet et la distance au niveau supérieur.
Prévisualisation sans persistance :
`POST /projects/:projectId/risks/criticality-preview` ; le détail d'un risque
(`GET /projects/:projectId/risks/:riskId`) porte le champ additif
`criticality_explanation`. Importance, nouveauté et urgence restent des
indicateurs cibles non encore calculés (T-6.3) : ils ne sont pas fusionnés
dans la criticité.

### 4.2 Quatre niveaux d'évaluation distincts

| Niveau | Objet évalué | Indicateurs | Modèle |
|---|---|---|---|
| **1. Source** | émetteur | autorité, expertise, fiabilité historique, indépendance, caractère officiel, transparence | `SourceRegistry`, `ProjectSourceOverride` |
| **2. Information** | fait élémentaire | pertinence, exactitude, nouveauté, importance stratégique, corroboration | `Evidence`, `CraapEvaluation`, `InformationTag` |
| **3. Hypothèse** | proposition à tester | preuves pour/contre, sources indépendantes, qualité, évolution, lacunes | `HypothesisEvaluation` |
| **4. Objectif** | cadrage | spécifique, mesurable, atteignable, pertinent, temporel (SMART) | `ObjectiveSmartEvaluation` |

Ne jamais fusionner ces niveaux : une source fiable peut produire une information
hors sujet ; une information pertinente peut ne pas soutenir l'hypothèse ; un
objectif mal formulé peut rendre toute la veille non concluante.

### 4.3 Conclusion d'hypothèse explicable

Le QCV fournit un score, pas une conclusion magique. Toute évaluation expose :

- le statut (`OPEN`, `NEEDS_MORE_RESEARCH`, `PARTIALLY_SUPPORTED`, `SUPPORTED`,
  `CONTRADICTED`) ;
- un motif stable (`NO_EVIDENCE`, `LOW_RELEVANCE_ONLY`, `NEUTRAL_ONLY`, `MIXED`,
  `SINGLE_SOURCE_ONLY`, `INSUFFICIENT_INDEPENDENT_SOURCES`, `NON_CONCLUSIVE`…) ;
- le nombre de preuves vérifiées, **exploitables** et exclues pour pertinence ;
- le nombre de sources indépendantes ;
- les preuves favorables, défavorables et neutres ;
- les informations manquantes, quand elles sont identifiables.

La `confidence` produite par le LLM est une **confiance de génération**, pas un
niveau de soutien. Elle ne doit jamais être affichée à côté d'un statut QCV sans
être explicitement nommée comme telle. Les écrans utilisent le QCV et son motif.

### 4.4 Évaluation SMART des objectifs

L'évaluation SMART est une **assistance facultative**, jamais un blocage :

1. l'utilisateur saisit son objectif librement ;
2. l'IA signale les critères manquants et explique pourquoi ;
3. elle propose une reformulation ;
4. l'utilisateur accepte, modifie ou conserve son objectif initial.

Aucune objectif n'est rejeté pour non-conformité SMART.

---

## 5. Qualification CRAAP

Deux évaluations distinctes, jamais mélangées :

### 5.1 Fiabilité de la source (backend, registre)

| Critère | Ce qui est évalué | Source de la décision |
|---|---|---|
| **Authority** | statut de l'émetteur (officiel, presse reconnue, blog, inconnu) | `SourceRegistry` (note A–E justifiée) |
| **Purpose** | nature de la publication (information, promotion, communiqué) | registre + métadonnées |
| **Currency (source)** | fraîcheur habituelle de la source | registre (optionnel) |

La fiabilité n'est **jamais demandée au LLM** : elle vient d'un registre versionné,
avec un repli explicite `UNKNOWN` si le domaine est absent (affiché comme tel).

Barème appliqué (implémenté en P2, `source-registry.service.ts`) :

| Note | Score | Usage typique |
|---|---|---|
| A | 0.90 | source primaire officielle (texte réglementaire, statistique publique) |
| B | 0.75 | source institutionnelle ou presse de référence avec vérification |
| C | 0.60 | média généraliste signé, à corroborer |
| D | 0.40 | source peu vérifiée, intérêt indicatif |
| E | 0.20 | source non fiable ou fortement promotionnelle |
| UNKNOWN | 0.50 | domaine absent du registre — repli explicite, jamais une note inventée |

Chaque note est **justifiée par écrit** et versionnée : toute modification incrémente
`version` et conserve l'ancienne valeur dans `SourceRegistryHistory`. Un projet peut
surcharger une note (`ProjectSourceOverride`) sans altérer le registre global.
Chaque `Evidence` conserve une **photographie** (`source_registry_id`, `registry_version`,
`source_category`, `is_official`, `reliability_evaluated_at`) : une réévaluation
ultérieure du registre ne réécrit pas le poids d'une analyse passée.

### 5.2 Qualité du contenu (LLM propose, backend vérifie)

| Critère | Ce qui est évalué | Vérification backend |
|---|---|---|
| **Currency** | date de publication vs date de collecte | dates réelles uniquement |
| **Relevance** | lien avec le projet | mots-clés/périmètres + score normalisé |
| **Accuracy** | faits datés, chiffres, citations | citation exacte obligatoire |
| **Authority (contenu)** | sources citées dans l'article | extraction, pas d'invention |
| **Purpose (contenu)** | ton promotionnel, communiqué repris | signaux textuels |

Stockage cible : `CraapEvaluation` (une ligne par document et par version d'analyse),
avec les cinq sous-scores, la justification et le modèle utilisé.

---

## 6. Extraction au niveau des paragraphes

L'analyse ne doit pas s'arrêter à l'article. On segmente, puis on qualifie chaque
information élémentaire.

Pour chaque information extraite, on conserve :

- le document et l'article d'origine (`processed_item_id`, URL) ;
- le passage exact (citation) ;
- le paragraphe (`paragraph_index`) et les offsets (`char_start`, `char_end`) ;
- la page si PDF (`page_number`) ;
- la date de publication ;
- l'acteur concerné ;
- les éléments factuels (chiffres, dates, produits) ;
- la polarité QCV et le poids.

Schéma cible (extension additive de `Evidence`) :

```prisma
model Evidence {
  // existant
  id, enriched_item_id, hypothesis_id, project_id, analysis_version
  claim, quote, quote_hash, polarity, weight, reliability, relevance
  verified, source_url, independence_key, created_at
  // à ajouter
  paragraph_index Int?
  char_start      Int?
  char_end        Int?
  page_number     Int?
  document_type   String?   // ARTICLE | PDF | POST
  extraction_version String?
}
```

Règle : `quote` est vérifiée par recherche exacte dans `content_clean`. Si elle n'est
pas retrouvée, l'information est rejetée (`verified = false`), comptée, et jamais
utilisée dans un calcul.

---

## 7. Classification et étiquetage multi-dimensions

Une information peut concerner plusieurs axes, plusieurs hypothèses, plusieurs acteurs.
Le modèle impose donc une table de jointure, pas des colonnes uniques.

### 7.1 Les huit dimensions

| Dimension | Valeurs de base | Rôle |
|---|---|---|
| Nature | `INFORMATION`, `SIGNAL`, `EVENEMENT`, `INDICATEUR` | ce qu'est l'information |
| Force du signal | `FAIBLE`, `MOYEN`, `FORT` | intensité, jamais une conclusion |
| Orientation | `OPPORTUNITE`, `MENACE`, `NEUTRE` | lecture stratégique proposée |
| Type d'effet | `AVANTAGE`, `FAIBLESSE`, `RISQUE` | effet possible |
| Thématique | libre par projet | classement métier |
| Rattachement | `OBJECTIF`, `AXE`, `HYPOTHESE`, `QUESTION` + id | lien avec le cadrage |
| Temporalité | `PASSE`, `ACTUEL`, `EMERGENT`, `PROSPECTIF` | horizon |
| Statut d'analyse | `A_EXAMINER`, `A_CONFIRMER`, `VALIDE`, `REJETE` | validation |

Une information peut porter plusieurs valeurs dans une même dimension. Elle peut
être à la fois `MENACE` et `OPPORTUNITE` : le système ne tranche pas à la place de
l'analyste. `FAIBLE` / `MOYEN` / `FORT` est distinct de la fiabilité de la source et
de la pertinence.

### 7.2 Modèle cible

```prisma
enum TagDimension {
  NATURE
  SIGNAL_STRENGTH
  ORIENTATION
  EFFECT_TYPE
  THEME
  ATTACHMENT
  TEMPORALITY
  REVIEW_STATUS
}

model InformationTag {
  id            String       @id @default(uuid())
  evidence_id   String
  project_id    String
  dimension     TagDimension
  tag_value     String
  /// Pour ATTACHMENT : OBJECTIF | AXE | HYPOTHESE | QUESTION
  target_type   String?
  target_id     String?
  confidence    Float        @default(0)
  source        String       @default("LLM") // LLM | ANALYST | RULE
  justification String?      @db.Text
  validated     Boolean      @default(false)
  created_at    DateTime     @default(now())

  @@unique([evidence_id, dimension, tag_value, target_id])
  @@index([project_id, dimension])
  @@index([project_id, tag_value])
}

model ProjectTagDefinition {
  id          String       @id @default(uuid())
  project_id  String
  dimension   TagDimension
  value       String
  label       String?
  description String?      @db.Text
  aliases     String[]
  color       String?
  is_custom   Boolean      @default(false)
  is_active   Boolean      @default(true)

  @@unique([project_id, dimension, value])
}

enum InformationStatus {
  PERTINENT       // rattachée à au moins un objectif/axe/question
  OUT_OF_SCOPE    // hors périmètre, conservée et réexaminable
  TO_REVIEW       // à examiner : aucun rattachement fiable
  REJECTED_NOISE  // bruit qualifié (doublon, pub, incomplet)
}
```

### 7.3 Règles

- si aucune correspondance fiable → `TO_REVIEW` ou `OUT_OF_SCOPE`, **jamais** supprimé ;
- une information pertinente peut être classée sur un axe **sans** hypothèse existante ;
  elle est alors proposée à l'analyste pour créer une hypothèse ;
- l'IA ne doit jamais inventer un rattachement pour « remplir » un champ ;
- une même information peut porter plusieurs étiquettes simultanément ;
- le LLM ne peut proposer que `A_EXAMINER` ou `A_CONFIRMER` ; `VALIDE` et `REJETE`
  exigent une validation humaine ou une règle explicite du projet ;
- chaque étiquette conserve sa justification et son origine (`LLM`, `ANALYST`, `RULE`).

> Détail complet, exemples et modèle de données :
> `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`.

---

## 8. Croisement, corroboration et signaux faibles

### 8.1 Indépendance des sources

Un fait repris par dix médias qui recopient le même communiqué ne vaut **pas** dix
preuves. Il faut :

1. une clé d'indépendance par domaine (`independence_key`, déjà en place) ;
2. une détection de syndication : similarité de texte entre documents
   (shingles/MinHash), même dépêche, même titre, même URL canonique ;
3. un compteur `independent_sources` distinct du nombre brut de preuves.

### 8.2 Croisement

Regrouper les preuves par : acteur, axe, hypothèse, question de veille, événement,
produit/service, marché, période, opportunité/menace. Le moteur identifie :

- **convergences** (plusieurs preuves indépendantes vont dans le même sens) ;
- **contradictions** (preuves opposées — conservées, jamais écartées) ;
- **répétitions** (même fait, même source, même communiqué) ;
- **évolutions** (chronologie, accélération, changement de ton).

### 8.3 Signal faible

Un signal faible est une **alerte précoce à investiguer**, pas une conclusion.

```prisma
model StrategicSignal {
  id                String   @id @default(uuid())
  project_id        String
  type              String   // OPPORTUNITY | THREAT | WEAK_SIGNAL | TREND |
                             // RUPTURE | COMPETITIVE_MOVE
  title             String
  description       String   @db.Text
  actor             String?
  axis_id           String?
  hypothesis_id     String?
  confidence        Float    @default(0)
  novelty           Float?
  strategic_importance Float?
  urgency           Float?
  status            String   @default("TO_INVESTIGATE")
  first_seen_at     DateTime
  last_seen_at      DateTime
  created_at        DateTime @default(now())

  @@index([project_id, type])
}

model SignalEvidence {
  signal_id   String
  evidence_id String
  role        String  @default("SUPPORT") // SUPPORT | CONTRADICT | CONTEXT
  @@unique([signal_id, evidence_id])
}
```

Chaque signal doit afficher : preuves composantes, sources indépendantes, dates et
évolution, niveau de confiance et incertitudes, hypothèses concernées, opportunités
et menaces possibles, conséquences, recommandations à envisager.

---

## 9. Répondre aux questions de veille

Endpoint cible : `POST /projects/:projectId/questions/:questionId/answer`.

Principe **RAG sourcé**, pas de génération libre :

1. récupérer les preuves vérifiées liées à la question, l'axe, l'hypothèse, l'acteur ;
2. ne garder que les preuves `verified = true` et `status != REJECTED_NOISE` ;
3. construire une réponse structurée par dimension (ex. marketing mix 4P) ;
4. chaque constat porte `evidence_id` + citation + URL + date (+ page si PDF) ;
5. si une dimension n'a aucune preuve : l'écrire explicitement et lister les
   informations manquantes — jamais combler avec du plausible.

Sortie attendue (exemple concurrentiel) : stratégie identifiée par dimension,
éléments favorables au concurrent, avantages, faiblesses, comparaison avec
l'organisation si les données existent, opportunités/menaces, recommandations.

---

## 10. Notifications intelligentes

Une notification n'est pas « un article avec un score élevé ». Elle est déclenchée par
une règle explicite et **explique sa raison d'être**.

Modèle cible (extension additive de `Alert`) :

```prisma
model Alert {
  // existant : id, message, isRead, userId, projectId, createdAt
  // à ajouter :
  type        String?  // OPPORTUNITY | THREAT | RISK | WEAK_SIGNAL | REGULATION...
  severity    String?  // INFO | LOW | MEDIUM | HIGH | CRITICAL
  dedupe_key  String?  @unique
  reason      String?  @db.Text  // pourquoi cette alerte existe
  payload     Json?    // preuves, acteur, axe, hypothèse, conséquences, action
  evidence_ids String[]
}
```

Règles de déclenchement (configurables par projet, jamais codées en dur) :
combinaison de pertinence, importance stratégique, urgence et criticité.
Regroupement en **digest** : plus d'un email par article.

Chaque alerte contient : pourquoi c'est important, l'événement détecté, l'acteur,
l'hypothèse/axe touché, le type (opportunité/menace/risque/signal faible), les preuves
et liens directs, les conséquences possibles, la recommandation proposée.

**Implémentation (2026-12-29, PR #30)** : `DiffusionExplanationService`
(`backend/src/alertes/diffusion-explanation.service.ts`) expose
`GET /alertes/project/:projectId/:id/explanation` (raison de diffusion
persistée, entité source résolue en base — risque et preuves vérifiées ou
signal faible —, recommandations liées, historique de diffusion) et
`GET /alertes/project/:projectId/methodological-evaluation` (indicateurs
descriptifs : couverture, alertes par statut, qualité des preuves
référencées, revues humaines observées). Ces métriques sont descriptives :
aucune précision ni rappel n'est affirmé sans vérité terrain annotée.
L'orchestration CH-7 (`POST /collection-plans/:planId/orchestrate`) reste à
la demande : le traitement est enchaîné, l'enrichissement IA exige
`runAiEnrichment: true` explicite, avec verrou anti-concurrence, idempotence
et repli `FAILED_RETRYABLE` — aucun déclenchement IA automatique par cron.

---

## 11. Recommandations et plans d'action

Toute analyse stratégique importante peut produire une recommandation structurée,
**présentée comme une proposition à valider** :

| Champ | Contenu |
|---|---|
| constat | fait sourcé (preuves) |
| interprétation | lecture stratégique |
| conséquences | impacts possibles |
| actions | plan d'action proposé |
| priorité | haute / moyenne / basse, justifiée |
| horizon | immédiat / court / moyen / long terme |
| responsables proposés | fonctions, pas des personnes inventées |
| ressources / informations manquantes | à collecter |
| indicateurs de suivi | KPI mesurables |

```prisma
model Recommendation {
  id                String   @id @default(uuid())
  project_id        String
  signal_id         String?
  title             String
  finding           String   @db.Text
  interpretation    String?  @db.Text
  consequences      String?  @db.Text
  actions           Json?    // [{ action, priority, horizon, owner, kpi }]
  status            String   @default("PROPOSED") // PROPOSED | VALIDATED | REJECTED
  created_by        String   @default("LLM")
  validated_by      String?
  created_at        DateTime @default(now())
}
```

---

## 12. Architecture multi-projets (obligatoire)

Rien de métier ne doit être codé en dur. Chaque projet configure :

| Élément | Modèle / champ cible |
|---|---|
| titre, description, problématique | `Project.nom`, `Project.description`, `Project.problematique` |
| type de veille | `Project.monitoring_type` (22 types) |
| objectifs | `ProjectObjective` (+ évaluation SMART) |
| axes rattachés aux objectifs | `ProjectAxis` |
| hypothèses rattachées aux axes | `ProjectHypothesis` |
| questions de veille | `ProjectQuestion` (P11 ; reprise de `CollectionPlan.question`) |
| plans de collecte | `CollectionPlan` + `CollectionPlanSource` + `CollectionPlanKeyword` |
| fréquences | `CollectionPlan.frequency` (`DAILY`, `WEEKLY`, `MONTHLY`, personnalisée) |
| secteur / périmètre géo (optionnel) | `ProjectPerimeter` (`GEOGRAPHIC` / `SECTORAL`) |
| mots-clés obligatoires / contextuels / exclus | `ProjectKeyword` (P3), `Project.keywords` conservé pendant la transition |
| concurrents / acteurs externes | `Competitor` (P3) ; `ProjectStakeholder` reste réservé aux utilisateurs |
| sources et fiabilité | `SourceRegistry` + `ProjectSourceOverride` |
| langues | `Project.languages` |
| critères de pertinence et seuils | `Project.qualification_config` + `Project.qcv_config` |
| conventions d'étiquetage | `ProjectTagDefinition` (P9) |
| profils d'analyse | `ProjectAnalysisProfile` (à terme) |
| règles de notification | `Project.alert_config` |

Les presets par type de veille (concurrentiel, réglementaire, technologique…) sont
**facultatifs** : ils pré-remplissent une configuration, ils ne la remplacent jamais.

---

## 13. Modèle de données cible (vue d'ensemble)

Légende : ✅ existe déjà · 🔧 existe et sera étendu · 🆕 à créer.

```
Project ✅
 ├── ProjectObjective ✅ (+ ObjectiveSmartEvaluation 🆕)
 │    └── ProjectAxis ✅
 │         └── ProjectHypothesis ✅
 │              └── ProjectQuestion 🆕 (reprise de CollectionPlan.question)
 │                   └── CollectionPlan ✅ ── CollectionPlanSource ✅
 │                                        └── CollectionPlanKeyword ✅
 ├── ProjectPerimeter 🔧 ── HypothesisPerimeter ✅
 ├── ProjectKeyword 🆕
 ├── Competitor 🆕 ── CompetitorMention 🆕
 ├── ProjectTagDefinition 🆕
 ├── SourceRegistry ✅ + ProjectSourceOverride ✅
 ├── RawItem ✅ ── ProcessedItem ✅
 │        └── EnrichedItem ✅ ── EnrichedItemVersion ✅
 │                 └── Evidence 🔧
 │                        ├── InformationTag 🆕
 │                        └── CraapEvaluation 🆕
 ├── StrategicSignal 🆕 ── SignalEvidence 🆕 ── Evidence
 │        └── Recommendation 🆕
 ├── Risk 🆕 (P × I)
 ├── Alert 🔧
 ├── Insight 🔧 (vue dérivée des signaux, pas une source de vérité)
 ├── WeakSignal ✅ / TrendPoint ✅ (analyses d'entités, à rattacher aux preuves)
 ├── DocumentQualification 🆕
 └── CollectionJob ✅ ── ProcessingJob ✅ ── AiEnrichmentJob ✅
```

**Anti-doublon** : `Insight` et `WeakSignal` existent déjà. Ils ne doivent pas être
dupliqués par `StrategicSignal`. Décision : `StrategicSignal` devient la source de
vérité sourcée (P10), puis `Insight` est alimenté à partir des signaux en P6, ou
étendu avec `signal_id` — jamais les deux modèles en parallèle avec la même logique.

---

## 14. Audit de l'existant (2026-12-02)

### 14.1 Déjà en place

- 22 types de veille (`MonitoringType`), objectifs/axes/hypothèses limités et ordonnés.
- Périmètres géographiques et sectoriels rattachables aux hypothèses.
- Collecte RSS / WEB / PDF, jobs de collecte, déduplication par `RawItem.hash`.
- Nettoyage / segmentation basique (`ProcessedItem`), statistiques de traitement.
- Enrichissement LLM avec 3 fournisseurs en cascade, sortie JSON, `EnrichedItem`.
- `hypothesis_id` renseigné et évaluation d'hypothèse cohérente (P0 vérifié).
- `Evidence` + vérification exacte des citations + `EnrichedItemVersion` + QCV pondéré
  + garde-fou de sources indépendantes (P1).
- Insight engines (signaux faibles, tendances, anomalies) — partiels et non sourcés.
- Alertes simples, rapports, export CSV.

### 14.2 Manquant ou incomplet (à traiter)

| Sujet | Constat |
|---|---|
| Bruit | pas de statut de rejet, pas de raison, pas de taux de bruit |
| CRAAP | absent ; fiabilité implicite et non justifiée |
| Extraction | article entier ; pas de paragraphe, offsets, page PDF |
| Étiquetage | une seule hypothèse par item ; pas de multi-labels |
| Indépendance | domaine seul ; pas de détection de syndication |
| Croisement | analyses isolées ; pas de convergence/contradiction structurée |
| Signaux | `WeakSignal` par entité, sans preuves rattachées |
| Questions | `ai-copilot` générique, non sourcé, sans preuves |
| Risques | pas de probabilité/impact/criticité |
| Recommandations | pas de modèle ni de validation analyt |
| Notifications | message simple, email par article, pas de dedupe ni de raison |
| Multi-projets | mots-clés mono-groupe, seuils fixes, lexiques figés |

### 14.3 Audit des modèles existants — décisions anti-doublon (2026-12-03)

| Besoin métier | Modèle existant | Décision |
|---|---|---|
| Projet / objectif / axe / hypothèse | `Project`, `ProjectObjective`, `ProjectAxis`, `ProjectHypothesis` | conservés tels quels, extension additive seulement |
| Question de veille | `CollectionPlan.question` (texte) | ne pas créer un doublon immédiat ; `ProjectQuestion` en P11 avec reprise des valeurs existantes |
| Plan de collecte / sources | `CollectionPlan`, `CollectionPlanSource`, `CollectionPlanKeyword` | conservés ; `ProjectKeyword` s'ajoute pour la qualification projet |
| Périmètre | `ProjectPerimeter`, `HypothesisPerimeter` | conservés ; **`Scope` est redondant** et ne doit plus être alimenté |
| Mots-clés projet | `Project.keywords` | conservé pendant la transition, rétro-rempli en `CONTEXT`, jamais supprimé sans validation |
| Acteurs internes | `ProjectStakeholder` | conservé ; ne pas y stocker des concurrents |
| Acteurs externes | aucun | `Competitor` à créer en P3 |
| Fiabilité source | `SourceRegistry`, `SourceRegistryHistory`, `ProjectSourceOverride` | conservés (P2) |
| Preuve | `Evidence`, `EnrichedItemVersion` | conservés (P1/P2), extension additive |
| Évaluation d'hypothèse | `HypothesisEvaluation` | conservé ; ajouter preuves exploitables, favorables/défavorables, lacunes |
| Signaux faibles / tendances | `WeakSignal`, `TrendPoint` | conservés pour les analyses d'entités ; ne pas recréer un « signal » générique |
| Connaissance stratégique | `Insight` (générique, non sourcé) | ne pas dupliquer : `StrategicSignal` (P10) devient la source de vérité, `Insight` en dérive en P6 |
| Alerte | `Alert` | conservé, étendu (type, sévérité, raison, dedupe, payload) |
| Risque / recommandation | aucun | `Risk` et `Recommendation` à créer en P12 |
| Étiquetage | champs JSON `entities` / `topics` de `EnrichedItem` | ne pas réutiliser ces champs comme base métier ; `InformationTag` normalisé en P9 |
| CRAAP contenu | aucun | `CraapEvaluation` à créer en P8 |
| Qualification document | aucun | `DocumentQualification` à créer en P3 |

Règle : avant toute nouvelle table, vérifier ce tableau. Un modèle existant est
**étendu** plutôt que dupliqué ; un modèle redondant est **gelé** puis retiré après
vérification d'absence d'usage, jamais supprimé de façon destructive.

---

## 15. Plan de développement progressif

> Ordre imposé par les dépendances : la preuve vérifiée d'abord, puis la
> qualification, puis l'étiquetage, puis le croisement, puis la décision.

| Phase | Contenu | Dépend de | Livrable vérifiable |
|---|---|---|---|
| **P1** ✅ | `Evidence`, citations vérifiées, QCV pondéré, versionnement | — | preuves en base, QCV calculé |
| **P2** ✅ | `SourceRegistry` : fiabilité A–E justifiée, jamais demandée au LLM | P1 | poids QCV fondé sur une note de source |
| **P2b** | Cohérence QCV : E1 (confiance LLM ≠ soutien), E2 (`UNKNOWN` visible), E6 (preuves totales vs exploitables) | P1, P2 | écrans/rapports/insights alignés sur le QCV, preuves consultables |
| **P3** | Qualification : mots-clés `REQUIRED`/`CONTEXT`/`EXCLUDED`, périmètres géographiques typés, acteurs, décisions `KEEP`/`REVIEW`/`EXCLUDE` | P1, P2b | « hors périmètre » identifiable, configurable, mesuré |
| **P7** | Bruit : statuts, raisons, doublons, syndication de base, taux par lot | P2, P3 | taux de bruit affiché, rejets conservés |
| **P8** | CRAAP : registre source A–E, évaluation contenu, repli UNKNOWN | P2, P7 | note source ≠ pertinence |
| **P4** | Deux prompts + `ProjectContext` + validation JSON | P2, P3, P8 | sortie validée par schéma, contextualisée |
| **P9** | Extraction paragraphe + offsets/page + `InformationTag` multi-dimensions | P1, P4 | étiquettes multiples, `OUT_OF_SCOPE` |
| **P10** | Croisement + indépendance (syndication) + `StrategicSignal` sourcé | P9 | signal avec preuves et sources indépendantes |
| **P11** | Questions de veille sourcées (`ProjectQuestion` + réponses) | P9, P10 | réponse avec preuves ou « données insuffisantes » |
| **P12** | `Risk` (P×I), `Recommendation`, alertes typées + digest, écrans | P10, P11 | matrice 5×5, alerte expliquée |
| **P6** | Insight Engines réécrits sur les signaux sourcés | P10, P12 | signaux/tendances adossés à des preuves |
| **P13** | Évaluation méthodologique : corpus annoté, précision/rappel, KPI bruit/qualité | toutes | rapport de mesure reproductible |

Chaque phase suit le même protocole :

1. migration **additive** (aucun `DROP`, aucune suppression de données) ;
2. code backend + validation de schéma ;
3. test fonctionnel sur le projet de test local ;
4. relevé des chiffres réels en base ;
5. mise à jour de `docs/PLAN_AMELIORATION_VEILLEAI.md` et de `SYSTEM.md`.

---

## 16. Tests fonctionnels et méthodologiques

### 16.1 Tests fonctionnels (par phase)

- une citation inventée est rejetée ; une citation exacte est acceptée ;
- une information hors périmètre est `OUT_OF_SCOPE`, jamais supprimée ;
- une information pertinente sans hypothèse est `TO_REVIEW`, pas forcée ;
- une même information porte plusieurs étiquettes sans conflit ;
- dix reprises du même communiqué comptent pour **une** source indépendante ;
- un risque sans probabilité/impact justifiés n'a pas de criticité ;
- une réponse sans preuve dit explicitement « données insuffisantes » ;
- une alerte contient sa raison, ses preuves et son lien direct ;
- un ré-enrichissement crée une version, n'efface rien ;
- une `confidence` LLM n'est jamais affichée comme un niveau de soutien QCV ;
- une preuve `UNKNOWN` est visible comme non évaluée, jamais confondue avec C ;
- le nombre de preuves vérifiées et le nombre de preuves exploitables sont distincts.

### 16.2 Tests méthodologiques

- corpus annoté (≈ 50 articles) : précision / rappel de la qualification ;
- mesure du taux de bruit avant/après filtrage ;
- stabilité du QCV : deux analystes sur le même corpus aboutissent à des conclusions
  compatibles ;
- contrôle des faux positifs de citation (taux de rejet, échantillon revu à la main) ;
- traçabilité : chaque conclusion remonte à une citation et une URL.

---

## 17. Contraintes de sécurité et de gouvernance

- Travail **local uniquement** tant que l'utilisateur ne demande pas de déploiement.
- Aucun `DROP`, `TRUNCATE`, `DELETE` massif sans autorisation explicite.
- Aucune donnée de production lue ou modifiée.
- Le LLM ne calcule ni la fiabilité, ni la criticité, ni les seuils : il propose.
- Toute donnée rejetée conserve son statut, sa raison et sa traçabilité.
- Les secrets (clés API, SMTP) ne sont jamais journalisés ni committés.

---

## 18. Écarts P2 et décisions de correction (E1–E7)

L'audit ciblé du 2026-12-03 a confirmé un calcul QCV unique et des snapshots non
réécrits, mais a relevé des incohérences d'affichage et de traçabilité.

| # | Écart | Décision | Quand |
|---|---|---|---|
| **E1** | La `confidence` LLM et le nombre brut de preuves sont affichés comme s'ils valaient conclusion QCV (Insight Engine, rapports, dashboards, kanban). | Supprimer la confusion : les écrans et rapports affichent `weighted_score`, `status_reason`, preuves exploitables et sources indépendantes. La confiance LLM n'est plus présentée comme un soutien. | **Avant P3** |
| **E2** | `UNKNOWN` est distinct en base mais invisible dans l'API et l'UI ; aucune API de preuves. | Exposer les preuves (note, catégorie, caractère officiel, version de registre) et un résumé par note, dont `UNKNOWN`. | **Avant P3** |
| **E3** | Un override projet n'est ni historisé ni identifié dans le snapshot. | Ajouter `override_id` / `override_version` et l'historique des overrides. | Après P3 |
| **E4** | `qcv_config` non modifiable par API/UI ; seuils de décision `0.4/0.1/-0.4` codés en dur. | Endpoint + UI de configuration ; déplacer les seuils dans la configuration projet. | Après P3 |
| **E5** | Retry sans limite ni backoff ; `enrichPlan` non tracé ; concurrence possible. | `max_attempts`, `next_retry_at`, verrou d'idempotence, tentative tracée dans `enrichPlan`. | Avant toute automatisation |
| **E6** | `evidence_count` inclut les preuves exclues pour pertinence, sans distinction à l'écran. | Exposer et afficher « N preuves vérifiées dont M exploitables, X exclues pour pertinence ». | **Avant P3** |
| **E7** | Une réaffectation d'article à une autre hypothèse ne recalcule pas l'ancienne évaluation. | Recalculer les deux hypothèses lors d'un changement de rattachement. | Avec le module de rattachement (P9) |

Garde-fous maintenus : aucune preuve historique réécrite, aucun statut supprimé,
aucune conclusion sans preuve exploitable, `UNKNOWN` jamais transformé en note C.
