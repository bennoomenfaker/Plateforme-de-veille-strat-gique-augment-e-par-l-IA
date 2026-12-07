# Méthodologie scientifique d'analyse de l'information — VeilleAI

> **Date** : 2026-12-05
> **Objet** : définir le cadre méthodologique attendu pour l'analyse de veille, puis
> **confronter ce cadre à l'implémentation réelle** de VeilleAI. Ce document est un
> référentiel d'audit : il distingue ce qui est mesuré, ce qui est estimé par un LLM,
> ce qui est calculé de façon déterministe, et ce qui n'existe pas encore.
> **Statut** : lecture seule, aucun développement.

---

## 1. Principe directeur : ne jamais fusionner des indicateurs hétérogènes

Un score unique est un contresens méthodologique. Chaque indicateur répond à une question
différente, sur un objet différent, avec une source de vérité différente :

| Question | Indicateur | Objet mesuré |
|---|---|---|
| « Ce document parle-t-il de mon sujet ? » | **Pertinence** | document / information |
| « La source est-elle digne de confiance ? » | **Fiabilité de source** | émetteur |
| « Le contenu est-il crédible ? » | **Crédibilité du contenu** | information |
| « D'autres sources indépendantes confirment-elles ? » | **Corroboration / indépendance** | ensemble de preuves |
| « Puis-je conclure sur l'hypothèse ? » | **Confiance QCV** | hypothèse |
| « Est-ce nouveau ? » | **Nouveauté** | information |
| « Est-ce important pour l'organisation ? » | **Importance stratégique** | information |
| « Quel est le risque ? » | **Criticité = Probabilité × Impact** | risque |
| « Ce signal est-il fort ? » | **Force du signal** | tendance / entité / anomalie |
| « Combien d'informations sont inutiles ? » | **Taux de bruit** | lot de collecte |

**Règle** : ces indicateurs sont stockés séparément et affichés avec leur justification. Une
information très pertinente n'est pas automatiquement fiable, crédible, corroborée, importante
ou critique. Le lancement d'un produit concurrent peut être une opportunité, une menace, ou les
deux : seule l'analyse, preuves à l'appui, le détermine.

---

## 2. Les dimensions, définies scientifiquement

### 2.1 Pertinence

- **Définition** : degré de lien entre une information et la question de recherche, l'axe et
  les objectifs du projet.
- **Unité** : document (dans l'implémentation actuelle) ; cible : information/fait.
- **Mesure actuelle** : `EnrichedItem.relevance_score`, produit **par le LLM** (0–1) et stocké
  tel quel. La seule vérification déterministe associée est l'existence exacte des citations.
- **Limite** : c'est un jugement de modèle, non une mesure validée. Il n'existe pas de
  référentiel humain pour calculer sa précision.
- **Cible méthodologique** : pertinence multi-niveaux (document, passage, information), avec
  annotation humaine d'un échantillon et calcul de précision/rappel.

### 2.2 Fiabilité de source

- **Définition** : qualité de l'émetteur (autorité, expertise, indépendance, caractère
  officiel, transparence, historique).
- **Mesure actuelle** : **implémentée et déterministe**. Registre `SourceRegistry` avec notes
  A–E et barème fixe `A=0.9, B=0.75, C=0.6, D=0.4, E=0.2, UNKNOWN=0.5`. Résolution
  override projet → registre global → `UNKNOWN`. Chaque preuve conserve une **photographie**
  de la note au moment de l'analyse.
- **Limite** : la note est saisie manuellement ; `UNKNOWN` est un repli neutre (0.5), pas une
  évaluation. Il n'existe pas de CRAAP de contenu distinct de la note de source.

### 2.3 Crédibilité du contenu

- **Définition** : qualité intrinsèque de l'information (exactitude, cohérence interne,
  présence de chiffres/faits vérifiables, absence de sensationnalisme), distincte de la
  confiance dans l'émetteur.
- **État réel** : **non implémentée**. Aucun modèle, aucun champ, aucun calcul. La
  documentation cible (CRAAP contenu, grille OTAN/Admiralty 1–6) décrit une intention, pas un
  existant. Le mot « crédibilité » n'apparaît pas comme logique de score dans le code.

### 2.4 Corroboration et indépendance

- **Définition** : nombre de **voix indépendantes** qui soutiennent ou contredisent une
  affirmation. Deux médias qui republient le même communiqué ne comptent pas pour deux.
- **Mesure actuelle** : **implémentée**. `independence_key` = domaine de l'URL (ou nom de
  source) ; `quote_hash` = SHA-256 de la citation. Un **union-find** fusionne les domaines qui
  partagent une citation identique. Le QCV exige `minIndependent` voix (défaut 3), avec une
  exception « source officielle unique » (grade A par défaut).
- **Limite** : la détection de syndication repose sur la citation exacte, pas sur une analyse
  de similarité sémantique ; deux reformulations du même communiqué peuvent être comptées deux
  fois.

### 2.5 Confiance QCV (conclusion d'hypothèse)

- **Définition** : solidité de la conclusion sur une hypothèse, à partir de preuves vérifiées,
  pondérées et indépendantes.
- **Mesure actuelle** : **implémentée et déterministe**.
  `E = Σ(wᵢ·pᵢ) / Σwᵢ`, `w = fiabilité × pertinence`, `p ∈ {-1, 0, +1}`.
  Seuils : `E ≥ 0.4` → `SUPPORTED`, `E ≥ 0.1` → `PARTIALLY_SUPPORTED`,
  `E ≤ -0.4` → `CONTRADICTED`, sinon `NEEDS_MORE_RESEARCH`. Motif stable obligatoire.
- **Limite** : `w` dépend de la pertinence LLM ; le score est donc **semi-déterministe**
  (calcul déterministe sur des entrées partiellement jugées). Il ne faut pas le présenter
  comme une probabilité de vérité.

### 2.6 Nouveauté

- **Définition** : caractère nouveau ou émergent d'une information par rapport à l'historique.
- **Mesure actuelle** : **partielle**. Le sous-score `novelty` des signaux faibles vaut
  `clamp(1 − firstSeenDays/90)` ; l'émergence de tendance est `previousFreq = 0`. Il n'existe
  pas de détection de similarité avec des informations déjà connues.

### 2.7 Importance stratégique

- **Définition** : importance pour l'organisation, dépendante du projet et de ses objectifs.
- **État réel** : **non implémentée comme indicateur dédié**. Les objectifs et axes existent,
  mais aucun score d'importance n'est calculé. La pertinence LLM en tient lieu de façon
  implicite, ce qui est méthodologiquement insuffisant.

### 2.8 Criticité du risque (Probabilité × Impact)

- **Définition** : priorisation d'un risque identifié. `Criticité = Probabilité (1–5) × Impact (1–5)`,
  les deux valeurs étant conservées séparément. Seuils indicatifs : 1–4 faible, 5–9 modéré,
  10–14 élevé, 15–25 critique.
- **État réel** : **absent**. Aucun modèle `Risk`, aucun champ probabilité/impact, aucune
  matrice 5×5 dans le schéma ou les services. `hypothesis_impact` est un statut de conclusion
  d'hypothèse, pas une criticité. `Anomaly.severity` (LOW/MEDIUM/HIGH) est une sévérité
  d'anomalie, pas un produit probabilité × impact.
- **Garde-fou méthodologique** : une criticité ne doit jamais être produite pour un article
  sans risque identifié et justifié.

### 2.9 Force du signal

- **Définition** : intensité d'une tendance, d'un signal faible ou d'une anomalie.
- **Mesure actuelle** : **implémentée**.
  - Tendance : `variationPercent = (current − previous) / previous × 100` ; montant si > 20 %,
    descendant si < −20 %, émergent si `previous = 0`.
  - Signal faible : `0.3·novelty + 0.3·growth + 0.25·crossSource + 0.15·frequency`, seuil 0.3.
  - Anomalie : volume > 1,5× la moyenne quotidienne, décalage de sentiment > 0,2, explosion
    > 3× la veille.
- **Limite** : ce sont des heuristiques statistiques sur de petits volumes (25 items en base
  locale), sans test de significativité ni intervalle de confiance.

### 2.10 Bruit

- **Définition** : part des informations inutiles ou hors périmètre dans un lot :
  `(doublons + incomplets + publicités + hors périmètre) / collectés`.
- **État réel** : **absent comme indicateur**. Les doublons sont détectés (hash) et comptés
  dans le résultat de collecte, mais il n'existe ni statut de rejet persistant, ni raison de
  rejet, ni taux de bruit stocké par `CollectionJob`. Le champ « bruit supprimé » du front est
  un libellé d'interface, pas une mesure.

---

## 3. Objets et unités d'analyse

La méthodologie exige de ne pas confondre les niveaux :

| Niveau | Objet | Indicateurs attendus | Modèle actuel |
|---|---|---|---|
| 1. **Source** | émetteur | autorité, expertise, fiabilité, indépendance, caractère officiel | `SourceRegistry`, `ProjectSourceOverride` ✅ |
| 2. **Information** | fait élémentaire | pertinence, exactitude, nouveauté, importance, corroboration | `Evidence` ✅ ; CRAAP contenu / `InformationTag` ❌ |
| 3. **Hypothèse** | proposition à tester | preuves pour/contre, sources indépendantes, qualité, lacunes | `HypothesisEvaluation` ✅ |
| 4. **Objectif** | cadrage | SMART | ❌ |
| 5. **Risque** | menace/opportunité | probabilité, impact, criticité | ❌ |

Une source fiable peut produire une information hors sujet ; une information pertinente peut
ne pas soutenir l'hypothèse ; un objectif mal formulé peut rendre toute la veille non
concluante. Ces niveaux ne doivent jamais être fusionnés.

---

## 4. Métriques automatiques vs métriques nécessitant une annotation humaine

### 4.1 Ce qui peut être calculé automatiquement (sans vérité terrain)

| Métrique | Formule | État |
|---|---|---|
| Nombre de preuves vérifiées | `count(Evidence where verified)` | ✅ |
| Preuves exploitables | `count(verified ∧ relevance ≥ minRelevance ∧ weight > 0)` | ✅ |
| Preuves exclues pour pertinence | `vérifiées − exploitables` | ✅ |
| Sources indépendantes | taille des composantes union-find | ✅ |
| Score QCV | `Σ(w·p)/Σw` | ✅ |
| Variation de tendance | `(current − previous) / previous` | ✅ |
| Score de signal faible | somme pondérée de sous-scores | ✅ |
| Taux de rejet de citations | `rejetées / candidates` | ✅ (loggé, non stocké) |
| Nombre de doublons collectés | `duplicates / collected` | ✅ (compteur de job) |
| Latence / coût LLM | à instrumenter | ❌ |

### 4.2 Ce qui exige une annotation humaine (vérité terrain)

Ces métriques ne peuvent pas être calculées sans un corpus annoté par des analystes :

| Métrique | Définition | Dénominateur explicite | État |
|---|---|---|---|
| **Précision** de la qualification | documents `KEEP` réellement pertinents / documents `KEEP` | nombre de `KEEP` prédits | ❌ |
| **Rappel** de la qualification | documents pertinents retenus / documents pertinents du corpus | nombre de documents pertinents annotés | ❌ |
| **F1** | `2PR/(P+R)` | — | ❌ |
| **Précision de la pertinence** | items jugés pertinents par le LLM et validés / items jugés pertinents | items jugés pertinents | ❌ |
| **Taux de bruit** | items inutiles / items collectés | items collectés | ❌ |
| **Faux positifs de citation** | citations acceptées mais non fidèles au sens | citations acceptées | ❌ |
| **Accord inter-annotateurs** | kappa de Cohen / alpha de Krippendorff | paires annotées | ❌ |

**Règle de dénominateur** : toute métrique publiée doit expliciter son dénominateur. Un
« taux de 90 % » sans dénominateur est ininterprétable.

### 4.3 Protocole d'évaluation recommandé

1. Constituer un **corpus doré** d'environ 50 documents, stratifié par source, langue et
   pertinence attendue.
2. Faire annoter chaque document par **deux analystes indépendants** : pertinent / non
   pertinent, risque identifié ou non, probabilité et impact si risque.
3. Calculer l'**accord inter-annotateurs**. En dessous d'un seuil acceptable (kappa < 0.6),
   revoir la définition des classes avant de mesurer le modèle.
4. Mesurer précision, rappel, F1 de la qualification et de la pertinence, avec les
   dénominateurs ci-dessus.
5. Mesurer le **taux de bruit avant/après filtrage**.
6. Rejouer le protocole à chaque changement de prompt, de modèle ou de seuil.

---

## 5. Ce qui est réellement mesurable aujourd'hui

| Capacité | Mesurable ? | Comment |
|---|---|---|
| Qualité des preuves (citation exacte) | ✅ | Taux de rejet loggé, table `Evidence` |
| Solidité d'une conclusion d'hypothèse | ✅ (interne) | QCV + motif + compteurs |
| Fiabilité de source | ✅ (déclarée) | Registre A–E |
| Tendance / signal / anomalie | ✅ (heuristique) | Services dédiés |
| Pertinence | ⚠️ (opinion LLM) | `relevance_score`, sans vérité terrain |
| Crédibilité du contenu | ❌ | Absente |
| Criticité risque | ❌ | Absente |
| Bruit | ❌ | Absent comme indicateur |
| Précision / rappel / F1 | ❌ | Aucun corpus annoté |

---

## 6. Limites scientifiques et biais connus

1. **Biais du juge unique** : pertinence, sentiment et impact sont produits par un seul LLM,
   sans second lecteur ni mesure d'accord.
2. **Absence de validation de schéma** : la sortie LLM est acceptée sans contrôle de type ni
   de plage ; une valeur aberrante peut être stockée.
3. **Vérification lexicale, pas sémantique** : le backend vérifie que la citation existe, pas
   que le `claim` la représente fidèlement ni que la polarité est correcte.
4. **Troncature à 3 000 caractères** : les informations situées après ce seuil sont ignorées.
5. **Pas de RAG** : le modèle ne voit qu'un article, sans contexte documentaire externe.
6. **Petits volumes** : les tendances et signaux sont calculés sur des effectifs faibles, sans
   test statistique.
7. **Syndication partielle** : seule la citation identique est détectée ; les reformulations
   échappent au comptage d'indépendance.
8. **Confusion potentielle à l'écran** : `confidence_score` (confiance de génération) et
   `relevance_score` (jugement LLM) restent affichés au niveau article ; ils ne doivent jamais
   être lus comme une conclusion d'hypothèse.
9. **Absence de criticité** : impossible de prioriser un risque par probabilité × impact.
10. **Absence de mesure de bruit** : impossible de savoir si la veille rate ou sur-collecte.

---

## 7. Traçabilité et reproductibilité

Ce qui est déjà en place :

- `EnrichedItem.raw_response`, `model_used`, `prompt_version`, `analysis_version` ;
- `EnrichedItemVersion` (snapshot avant ré-écriture) ;
- `Evidence` avec `quote_hash`, `source_registry_id`, `registry_version`, `analysis_version`,
  `reliability_evaluated_at` ;
- `HypothesisEvaluation.analysis_version` ;
- `DocumentQualification.config_version`, `config_hash`, `config_snapshot`, `supersedes_id`
  (moteur dormant mais conçu append-only) ;
- `SourceRegistryHistory` et `ProjectSourceOverride`.

Ce qui manque pour une reproductibilité complète :

- version du **modèle** et **paramètres d'échantillonnage** au niveau de chaque preuve
  (aujourd'hui `model_used` est au niveau de l'item, pas de la preuve) ;
- graine / température effective par appel ;
- journal des décisions de qualification réellement exécutées (module non branché) ;
- corpus annoté et résultats d'évaluation versionnés.

---

## 8. Règles de non-fusion (à appliquer dans l'UI et les rapports)

1. Ne jamais afficher la `confidence` LLM à côté d'un statut QCV sans la nommer explicitement
   « confiance de génération ».
2. Toujours afficher, pour une hypothèse : statut, motif, `weighted_score`, preuves
   vérifiées / exploitables / exclues, sources indépendantes.
3. Ne jamais présenter un `relevance_score` d'article comme une conclusion.
4. Ne jamais produire de criticité sans probabilité et impact justifiés séparément.
5. Ne jamais publier une précision/rappel sans dénominateur et sans protocole d'annotation.
6. Une information rejetée conserve son statut, sa raison et sa traçabilité.

---

## 9. Synthèse

VeilleAI possède une **base méthodologiquement solide sur les preuves et le QCV** :
citations vérifiées, pondération fiabilité × pertinence, indépendance des sources, motifs
explicites, versionnement. En revanche, la **pertinence reste une opinion LLM**, la
**crédibilité de contenu**, la **criticité risque**, le **bruit** et les **métriques
d'évaluation (précision/rappel/F1)** ne sont pas implémentés. La marche à franchir n'est donc
pas de « mieux scorer », mais de **séparer les dimensions, mesurer ce qui est mesurable, et
annoter ce qui ne l'est pas**.
