# Convention d'étiquetage et d'évaluation — VeilleAI

> Document de référence métier. Version : 2026-12-03.
> Portée : travail **local uniquement**, aucune suppression de données.
> Ce document complète `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` et
> `docs/PLAN_AMELIORATION_VEILLEAI.md`.
>
> Principe : **le LLM propose, le backend vérifie, l'analyste valide**.
> Aucune étiquette, note ou conclusion ne doit être inventée.

---

## 1. Hiérarchie métier du projet de veille

```
PROJET DE VEILLE
├── Titre · Description · Périmètre · Problématique · Type de veille · Langues
├── OBJECTIFS
│   └── AXES DE VEILLE
│       └── HYPOTHÈSES
│           └── QUESTIONS DE VEILLE
│               └── PLANS DE COLLECTE
│                   ├── RSS / WEB / API / PDF / documents uploadés
│                   └── Fréquence : quotidienne · hebdomadaire · mensuelle · personnalisée
├── SOURCES ET FIABILITÉ
├── ACTEURS / CONCURRENTS
├── MOTS-CLÉS (REQUIRED / CONTEXT / EXCLUDED)
├── PÉRIMÈTRES GÉOGRAPHIQUES / SECTORIELS
└── CONVENTIONS D'ÉTIQUETAGE
```

Règles :

- une hypothèse peut exister sans question explicite ; la question est alors
  dérivée de l'hypothèse, jamais inventée ;
- une question de veille peut être rattachée à une hypothèse et à un ou plusieurs
  plans de collecte ;
- aucun niveau n'est obligatoire pour collecter : un projet peut démarrer avec un
  objectif et des sources, puis se structurer ;
- aucun pays, secteur, concurrent, lexique ou méthode n'est codé en dur.

### 1.1 Correspondance avec les modèles existants

| Niveau métier | Modèle existant | Décision |
|---|---|---|
| Projet | `Project` | conservé, champs `languages` / `qualification_config` à ajouter |
| Objectif | `ProjectObjective` | conservé, évaluation SMART à ajouter |
| Axe | `ProjectAxis` | conservé |
| Hypothèse | `ProjectHypothesis` | conservé |
| Question de veille | `CollectionPlan.question` (texte) | **pas de doublon** : `ProjectQuestion` sera créé en P11 avec reprise des questions existantes |
| Plan de collecte | `CollectionPlan` + `CollectionPlanSource` + `CollectionPlanKeyword` | conservé |
| Périmètre | `ProjectPerimeter` (+ `HypothesisPerimeter`) | conservé et étendu (alias, niveau, code) |
| Mots-clés | `Project.keywords` + `CollectionPlanKeyword` | **remplacés progressivement** par `ProjectKeyword` (P3), sans suppression |
| Concurrent / acteur | `ProjectStakeholder` (utilisateurs internes) | ne couvre pas les acteurs externes : `Competitor` à créer en P3 |
| Source | `Source`, `SourceRegistry`, `ProjectSourceOverride` | conservé |

> `Scope` et `ProjectPerimeter` se recouvrent aujourd'hui (`type` + `value`).
> Décision : `ProjectPerimeter` devient la référence unique ; `Scope` n'est plus
> alimenté et sera retiré plus tard, après vérification qu'aucun écran ne l'utilise.

---

## 2. Les quatre niveaux de connaissance

| Niveau | Définition | Modèle | Peut-on conclure ? |
|---|---|---|---|
| **Document** | unité collectée telle que publiée | `RawItem` → `ProcessedItem` | non |
| **Information / Preuve** | fait élémentaire cité mot pour mot, localisé | `Evidence` | non, sauf corroboration |
| **Connaissance stratégique** | ensemble de preuves croisées et indépendantes | `StrategicSignal` (à créer) | oui, avec preuves |
| **Décision** | recommandation / alerte / action validée | `Recommendation`, `Alert` | oui, validée par l'analyste |

Un article n'est jamais une preuve. Une preuve n'est jamais une conclusion.

---

## 3. Convention d'étiquetage multi-dimensions

Une information peut porter **plusieurs étiquettes simultanément**, y compris
plusieurs valeurs dans une même dimension lorsque c'est justifié.

### 3.1 Dimensions communes

| Dimension | Valeurs de base | Rôle |
|---|---|---|
| **Nature** | `INFORMATION`, `SIGNAL`, `EVENEMENT`, `INDICATEUR` | ce qu'est l'information |
| **Force du signal** | `FAIBLE`, `MOYEN`, `FORT` | intensité, jamais une conclusion |
| **Orientation stratégique** | `OPPORTUNITE`, `MENACE`, `NEUTRE` | lecture stratégique proposée |
| **Type d'effet** | `AVANTAGE`, `FAIBLESSE`, `RISQUE` | effet possible sur l'organisation |
| **Thématique** | libre par projet (ex. `CONCURRENCE`, `REGLEMENTATION`, `TECHNOLOGIE`) | classement métier |
| **Rattachement** | `OBJECTIF`, `AXE`, `HYPOTHESE`, `QUESTION` + identifiant | relie l'information au cadrage |
| **Temporalité** | `PASSE`, `ACTUEL`, `EMERGENT`, `PROSPECTIF` | horizon de l'information |
| **Statut d'analyse** | `A_EXAMINER`, `A_CONFIRMER`, `VALIDE`, `REJETE` | cycle de validation |

### 3.2 Règles d'étiquetage

1. Une information peut avoir **plusieurs axes et plusieurs hypothèses**.
2. Une information pertinente peut être classée sur un axe **sans hypothèse**
   existante ; elle est alors proposée à l'analyste.
3. Une information hors sujet reste stockée avec le statut `OUT_OF_SCOPE`.
4. Une information peut être `MENACE` et `OPPORTUNITE` à la fois : le système ne
   choisit pas à la place de l'analyste.
5. `FAIBLE` / `MOYEN` / `FORT` ne veut pas dire « vrai » / « faux » : la force du
   signal est distincte de la fiabilité de la source et de la pertinence.
6. Le statut `VALIDE` exige une validation humaine ou une règle explicite du
   projet ; le LLM ne peut produire que `A_EXAMINER` ou `A_CONFIRMER`.

### 3.3 Exemple

Article : « Un nouveau concurrent annonce son arrivée sur le marché tunisien. »

| Dimension | Valeur(s) |
|---|---|
| Nature | `INFORMATION` |
| Force | `MOYEN` |
| Orientation | `MENACE` (potentielle) |
| Type d'effet | `RISQUE` (à confirmer) |
| Thématique | `CONCURRENCE` |
| Rattachement | axe « Évolution concurrentielle », hypothèse « Renforcement de la concurrence » |
| Temporalité | `EMERGENT` |
| Statut | `A_CONFIRMER` |

Le système ne transforme **pas** automatiquement cet article en menace confirmée
ni en risque critique.

### 3.4 Modèle de données cible (P9)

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
```

`ProjectTagDefinition` (à créer en P9) permettra de définir, par projet, les
valeurs autorisées, leurs alias, leur description et leurs catégories
personnalisées — sans modifier le code.

---

## 4. Évaluation à quatre niveaux

### Niveau 1 — Source

| Critère | Ce qui est mesuré | Source |
|---|---|---|
| Autorité | statut de l'émetteur | `SourceRegistry` |
| Expertise | compétence reconnue sur le sujet | registre |
| Fiabilité historique | constance de la source | registre, versionné |
| Indépendance | absence de reprise d'une même origine | `independence_key`, P10 |
| Nature officielle | source primaire ou non | `is_official` |
| Transparence | traçabilité, justification | historique du registre |

La note A–E est **calculée et justifiée par le backend**, jamais demandée au LLM.
`UNKNOWN = 0.5` est un **repli explicite**, pas une note moyenne.

### Niveau 2 — Information

| Critère | Ce qui est mesuré | Stockage |
|---|---|---|
| Pertinence | lien avec le projet et le cadrage | `Evidence.relevance` |
| Exactitude | citation retrouvée mot pour mot | `Evidence.verified` |
| Nouveauté | première occurrence, similarité | P10 |
| Importance stratégique | enjeu pour l'organisation | `StrategicSignal` / `Risk` |
| Corroboration | preuves indépendantes concordantes | P10 |
| Qualité du contenu | CRAAP contenu | `CraapEvaluation` (P8) |

### Niveau 3 — Hypothèse

| Indicateur | Ce qu'il mesure |
|---|---|
| Preuves favorables | preuves `SUPPORT` exploitables |
| Preuves défavorables | preuves `CONTRADICT` exploitables |
| Preuves neutres | preuves `NEUTRAL` exploitables |
| Sources indépendantes | diversité réelle, pas le nombre brut |
| Qualité des preuves | fiabilité × pertinence |
| Évolution temporelle | soutien dans le temps |
| Lacunes | informations nécessaires mais absentes |

Sorties possibles, **explicables** :

- `SUPPORTED` — hypothèse soutenue ;
- `PARTIALLY_SUPPORTED` — partiellement soutenue ;
- `CONTRADICTED` — contredite ;
- `NEEDS_MORE_RESEARCH` — données insuffisantes / non conclusives ;
- `OPEN` — aucune preuve.

Le motif (`status_reason`) est obligatoire. La `confidence` du LLM n'est **jamais**
le niveau de soutien QCV.

#### Évaluation de la qualification automatique et calibration (Lot 7, précisé le 2026-12-28)

La référence humaine d'un document est sa **dernière décision valide**
(`APPROVED`/`REJECTED`) ; les révisions antérieures restent conservées et
comptées séparément (`reviewed_decisions`, `unique_items`, `reference_items`).
Le kappa de Cohen est calculé séparément pour chaque paire d'évaluateurs, sur
leurs seuls documents communs, sans kappa agrégé. Le seuil de calibration de
30 porte sur les **documents de référence exploitables** effectivement
transmis à l'évaluation de classification — pas sur le total des révisions :
35 décisions sur 8 documents restent un corpus insuffisant, et un document
dont la prédiction automatique est invalide est exclu de la référence.
Aucun seuil ni pondération n'est modifié automatiquement à partir de ces
métriques descriptives.

### Niveau 4 — Objectif

Évaluation SMART **facultative et non bloquante** :

| Critère | Question |
|---|---|
| Spécifique | l'objectif est-il précis et délimité ? |
| Mesurable | des indicateurs permettent-ils de mesurer l'atteinte ? |
| Atteignable | les moyens et l'horizon sont-ils réalistes ? |
| Pertinent | l'objectif répond-il à la problématique ? |
| Temporel | une échéance ou une période est-elle définie ? |

L'IA signale les critères manquants, explique pourquoi et propose une
reformulation. L'utilisateur conserve son objectif initial s'il le souhaite.
Aucun enregistrement n'est bloqué.

```prisma
model ObjectiveSmartEvaluation {
  id            String   @id @default(uuid())
  objective_id  String
  specific      String   // OK | A_PRECISER | MANQUANT
  measurable    String
  achievable    String
  relevant      String
  time_bound    String
  justification String?  @db.Text
  suggestion    String?  @db.Text
  model_used    String?
  created_at    DateTime @default(now())
  @@index([objective_id])
}
```

---

## 5. Risques et criticité

Un article n'est **jamais** automatiquement un risque. La criticité n'existe que
lorsqu'un risque a été identifié et justifié.

- `probability` : 1 à 5, justifiée ;
- `impact` : 1 à 5, justifié ;
- `criticality = probability × impact` (1 à 25), calculée par le backend ;
- valeurs brutes, justifications et historique conservés ;
- preuves rattachées.

Un risque peut référencer explicitement le signal faible à son origine
(`Risk.source_weak_signal_id`, liaison créée par un analyste uniquement).
Cette liaison est une traçabilité, pas une conversion automatique : un signal
faible peut relever d'une opportunité, d'une menace ou rester incertain.
Toutes les références liées (preuves vérifiées, hypothèses, insight, signal
faible, risque source) sont contrôlées indépendamment et dans le même projet ;
un signal rejeté par un analyste ne peut pas être lié. La clé étrangère
composite `(project_id, source_weak_signal_id)` est en `RESTRICT` :
`SET NULL` y est impossible car il mettrait aussi `project_id` (toujours
obligatoire) à `NULL` — supprimer un signal encore lié est donc refusé
proprement, sans orphelin ni perte d'historique.

Seuils par défaut, **à calibrer par projet** :
`1–4 faible`, `5–9 modéré`, `10–14 élevé`, `15–25 critique`.

Matrice 5 × 5 interactive (P12) : un clic sur une case affiche les risques, leurs
preuves, leurs sources, les hypothèses liées et les actions proposées.

---

## 6. Gouvernance et traçabilité

- Toute étiquette conserve son origine (`LLM`, `ANALYST`, `RULE`) et sa justification.
- Toute modification d'étiquette est historisée (qui, quand, ancienne valeur).
- Une information rejetée n'est jamais supprimée : elle change de statut.
- Une preuve conserve la photographie de la note de source utilisée au moment de
  l'analyse.
- Une conclusion sans preuve vérifiée est interdite.
- Un score sans justification affichable est interdit.
