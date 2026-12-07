# Formulaires scientifiques et indicateurs — VeilleAI

> **Date** : 2026-12-05
> **Objet** : recenser **toutes** les formules et tous les indicateurs présents dans le code
> réel de VeilleAI, avec leur localisation exacte, leurs paramètres, leurs seuils, et la
> distinction entre *calculé*, *estimé par LLM* et *inexistant*.
> **Règle de lecture** : une formule marquée « documentation cible » n'est **pas** implémentée.
> **Statut** : lecture seule, aucun développement.

---

## 0. Légende

| Symbole | Signification |
|---|---|
| ✅ | Implémenté et exécuté |
| ⚠️ | Implémenté mais semi-déterministe (entrée LLM) ou partiel |
| 🟡 | Présent dans le schéma, jamais exécuté en production |
| ❌ | Absent du code |
| 📄 | Existe seulement dans la documentation cible |

---

## 1. Fiabilité de source (déterministe) ✅

**Fichier** : `backend/src/source-registry/source-registry.service.ts`

```ts
export const GRADE_SCORES: Record<string, number> = {
  A: 0.9, B: 0.75, C: 0.6, D: 0.4, E: 0.2, UNKNOWN: 0.5,
};
```

| Note | Score | Interprétation |
|---|---|---|
| A | 0.90 | Source officielle / institutionnelle reconnue |
| B | 0.75 | Source spécialisée fiable |
| C | 0.60 | Source généraliste correcte |
| D | 0.40 | Source peu fiable / opinion |
| E | 0.20 | Source non fiable / propagande |
| UNKNOWN | 0.50 | Repli neutre, **pas une évaluation** |

**Résolution** (`resolveForUrl`) :
```
override projet  →  registre global  →  UNKNOWN (0.5)
```
Chaque preuve stocke une **photographie** : `reliability_grade`, `reliability`, 
`source_registry_id`, `registry_version`, `reliability_evaluated_at`.

**Validation** (`upsert`) : note ∈ {A..E}, justification ≥ 20 caractères. Toute modification
crée une ligne `SourceRegistryHistory` (versionnement).

---

## 2. Pertinence (jugement LLM) ⚠️

**Fichiers** : `enrichment.prompt.ts` (demande), `ai-enrichment.service.ts` (stockage).

- Le prompt demande un `relevance_score` entre 0 et 1.
- Stocké dans `EnrichedItem.relevance_score` (Float).
- **Aucune validation de plage** à l'écriture : la valeur du JSON LLM est stockée telle quelle
  (avec `?? 0` par défaut si absente).
- Utilisé dans : statistiques, filtres, dashboards, et **pondération des preuves** (§4).

**Formule** : aucune formule déterministe. C'est une **estimation** du modèle.
**Cible méthodologique** 📄 : pertinence annotée + précision/rappel (§9).

---

## 3. Confiance de génération (jugement LLM) ⚠️

- `EnrichedItem.confidence_score` : produit par le LLM, stocké sans validation.
- `HypothesisEvaluation.confidence` : **moyenne** des `confidence_score` des items liés,
  conservée **uniquement pour audit**. Le commentaire du schéma et le code précisent
  explicitement qu'elle **n'est jamais utilisée** pour décider le statut QCV.
- Les insights d'hypothèse forcent `confidence: 0` et portent le QCV en métadonnées.

> ⚠️ Ne jamais présenter cette valeur comme un « niveau de soutien ».

---

## 4. Poids d'une preuve (déterministe sur entrées LLM) ✅⚠️

**Fichier** : `backend/src/ai-enrichment/ai-enrichment.service.ts` (`saveEvidence`).

```
w = reliability × relevance
```
- `reliability` = note du registre (§1).
- `relevance` = `clamp(relevance_score, 0, 1)`, défaut 0.5.
- `w ∈ [0, 1]`.

**Garde-fou anti-hallucination** (`findExactQuote`) : la citation doit
- être comprise entre **15 et 600 caractères** ;
- contenir **au moins 3 tokens** ;
- apparaître **contiguë** dans le contenu nettoyé (apostrophes typographiques normalisées) ;
- après normalisation, être incluse telle quelle dans le contenu.

Si l'une des conditions échoue → citation **rejetée**, preuve non stockée (`verified` non créé).
Seules les preuves à citation exacte reçoivent `verified = true`.

**Empreinte de citation** : `quote_hash = SHA-256(quote)`.

---

## 5. QCV — Quotient de Confiance / Valeur (déterministe) ✅

**Fichier** : `backend/src/ai-enrichment/qcv-status.ts`.

### 5.1 Formule principale

```
E = Σ(wᵢ · pᵢ) / Σwᵢ
```
- `wᵢ` = poids de la preuve i (§4) ;
- `pᵢ ∈ {-1, 0, +1}` = polarité (CONTRADICT / NEUTRAL / SUPPORT) ;
- `E ∈ [-1, +1]` ; `E = null` si `Σw = 0`.

### 5.2 Exclusion des preuves non exploitables

Une preuve est **exclue du calcul** si :
```
relevance < minRelevance   OU   weight ≤ 0
```
`minRelevance` par défaut = **0.5** (configurable par projet, §5.5).

Une preuve est **exploitable** si :
```
verified = true  ET  relevance ≥ minRelevance  ET  weight > 0
```

### 5.3 Indépendance des sources (union-find)

- `independence_key` = domaine de l'URL (ou nom de source).
- `quote_hash` = empreinte de la citation.
- Deux preuves dont les domaines partagent un **même `quote_hash`** sont **fusionnées** en une
  seule voix (union-find). Deux médias republiant le même communiqué = **une** voix.
- `independentCount` = nombre de composantes connexes parmi les preuves exploitables.

### 5.4 Statuts et seuils

| Condition | Statut | Motif possible |
|---|---|---|
| aucune preuve | `OPEN` | `NO_EVIDENCE` |
| aucune preuve exploitable | `NEEDS_MORE_RESEARCH` | `LOW_RELEVANCE_ONLY`, `NO_EXPLOITABLE_EVIDENCE` |
| `E = null` | `NEEDS_MORE_RESEARCH` | `NON_CONCLUSIVE` |
| `E ≥ 0.4` | `SUPPORTED` | `SUPPORTED` |
| `0.1 ≤ E < 0.4` | `PARTIALLY_SUPPORTED` | `PARTIALLY_SUPPORTED` |
| `E ≤ -0.4` | `CONTRADICTED` | `CONTRADICTED` |
| `-0.4 < E < 0.1` | `NEEDS_MORE_RESEARCH` | `NEUTRAL_ONLY`, `MIXED`, `NON_CONCLUSIVE` |
| `independentCount < minIndependent` (hors exception) | `NEEDS_MORE_RESEARCH` | `SINGLE_SOURCE_ONLY`, `INSUFFICIENT_INDEPENDENT_SOURCES` |

### 5.5 Exception « source officielle unique »

Autorisée si **toutes** les conditions suivantes :
```
allowSingleOfficial = true
independentCount = 1
toutes les preuves exploitables sont officielles
grade ≤ officialMinGrade  (défaut 'A', c.-à-d. la meilleure note)
```

### 5.6 Configuration par projet (`Project.qcv_config`)

| Paramètre | Défaut | Source de repli |
|---|---|---|
| `min_independent` | 3 | `QCV_MIN_INDEPENDENT` |
| `allow_single_official` | true | — |
| `official_min_grade` | `'A'` | — |
| `min_relevance` | 0.5 | `QCV_MIN_RELEVANCE` |

Lecture : `SourceRegistryService.getQcvConfig(projectId)`.
**Aucune règle métier QCV n'est codée en dur dans le service** : le projet peut tout régler.

### 5.7 Persistance

`HypothesisEvaluation` stocke : `status`, `status_reason`, `weighted_score`,
`verified_count`, `exploitable_count`, `excluded_count`, `independent_count`,
`support_count`, `against_count`, `neutral_count`, `analysis_version`, `last_evaluated`.

---

## 6. Qualification documentaire P3.3 (déterministe, dormant) 🟡

**Fichiers** : `backend/src/qualification/*` — **aucun controller, aucun appelant runtime**.

### 6.1 Sous-scores

```
score_mots_clés  = Σ poids(mots REQUIRED/CONTEXT trouvés, langue compatible)
                   / Σ poids(mots REQUIRED/CONTEXT configurés, langue compatible)
score_géo        = 1 si DIRECT ; 0.6 si INDIRECT ; 0 sinon
score_concurrent = min(1, concurrents_trouvés / concurrents_configurés)
```
Bornes : `[0, 1]`, arrondi à 3 décimales.

### 6.2 Score de pertinence global (descriptif)

```
relevanceScore = Σ (score_dim × poids_dim) / Σ poids_dim actifs
```
- Poids par défaut : `keyword = 0.5`, `geo = 0.2`, `competitor = 0.3`.
- Une dimension **non configurée** est neutralisée : son poids est retiré, les poids restants
  sont renormalisés.
- Ce score est **purement descriptif** (classement / diagnostic). **Il ne décide jamais**
  `KEEP`/`EXCLUDE` (décision D7 du plan P3.3).

### 6.3 Règle de décision (structurelle)

```
si auto_exclude ET mot EXCLUDED présent ET REQUIRED non satisfait ET géo ≠ DIRECT
    → EXCLUDE
sinon si mot EXCLUDED présent
    → REVIEW (conflit à arbitrer ; GEO DIRECT n'annule pas, il est seulement tracé)
sinon si aucun REQUIRED configuré
    → REVIEW (KEEP impossible sans REQUIRED — D1)
sinon si pas de signal fort
    → REVIEW
sinon si géo DIRECT (ou INDIRECT si allow_indirect_geo_keep)
    → KEEP
sinon
    → REVIEW
```

**Signal fort** = `REQUIRED satisfait` OU (`strong_signal_competitor` ET concurrent trouvé).

### 6.4 Empreintes de reproductibilité

- `config_hash = SHA-256(payload normalisé)` — **les ids sont exclus** du payload (D3) :
  deux configurations sémantiquement égales produisent le même hash.
- `document_fingerprint` = empreinte stable du contenu + métadonnées stables : une
  re-qualification sans changement est **idempotente** (aucune nouvelle ligne).
- Persistance **append-only** avec `supersedes_id`, verrou transactionnel
  (`pg_advisory_xact_lock`).

---

## 7. Tendances (déterministe) ✅

**Fichier** : `backend/src/insight-engine/trend-detection.service.ts`.

```
Fenêtre courante  : [J-30, J]
Fenêtre précédente: [J-60, J-30]

current  = fréquence d'une entité/thème dans la fenêtre courante
previous = fréquence dans la fenêtre précédente

variation        = current - previous
variationPercent = (previous = 0) ? 100 si current > 0 sinon 0
                              : (current - previous) / previous × 100
```

| Condition | Catégorie |
|---|---|
| `variationPercent > 20` | `trendingUp` |
| `variationPercent < -20` | `trendingDown` |
| `previous = 0` et `current > 0` | `emerging` |
| `current ≥ 2` | `topGrowing` |

Persistance : `TrendPoint` (`project_id`, `entity_name`, `date` uniques, upsert quotidien).

---

## 8. Signaux faibles (déterministe) ✅

**Fichier** : `backend/src/insight-engine/weak-signal.service.ts`.

```
Fenêtre courante  : 14 derniers jours
Fenêtre précédente: jours 14 → 60
(firstSeenDays = ancienneté de la première mention, en jours)

noveltyScore    = clamp(1 − firstSeenDays / 90, 0, 1)
growthScore     = clamp(growthRate / 5, 0, 1)
crossSourceScore= min(1, sourceCount / 5)
frequencyScore  = min(1, currentCount / 10)

score = 0.30·novelty + 0.30·growth + 0.25·crossSource + 0.15·frequency
```
- Seuil de conservation : `score ≥ 0.3`.
- Tri décroissant, **top 20** conservés.
- Persistance : `WeakSignal` (remplacement complet par projet à chaque détection).

> ⚠️ Bugs confirmés : `entityType` forcé à `TOPIC` dès qu'il y a des items ; 
> `allItemIds` reçoit des **timestamps ISO** au lieu d'identifiants ; `deleteMany + createMany`
> **détruit l'historique**. Voir `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`.

---

## 9. Anomalies (déterministe) ✅

**Fichier** : `backend/src/insight-engine/anomaly-detection.service.ts`.

| Type | Formule | Seuil |
|---|---|---|
| Pic de volume | `dailyCount(7j) / baselineQuotidien(53j)` | `> 1.5` |
| Décalage de sentiment | `ratioNégatif(récent) − ratioNégatif(historique)` | `> 0.2` |
| Explosion de volume | `count(J-1) / count(J-2)` | `> 3` |

`severity` ∈ {`LOW`, `MEDIUM`, `HIGH`} selon l'ampleur de l'écart — ce n'est **pas** une
criticité probabilité × impact.

---

## 10. Alertes (déterministe, seuils en dur) ✅

**Fichier** : `backend/src/alertes/alertes.service.ts` (cron horaire).

| Déclencheur | Seuil codé en dur |
|---|---|
| « Score élevé » | `relevance_score ≥ 0.8` |
| « Contenu pertinent » | `relevance_score ≥ 0.6` ET statut `SUPPORTED` |
| « Contradiction » | `hypothesis_impact = CONTRADICTED` |

Aucun seuil n'est configurable par projet ; pas de sévérité, pas de déduplication robuste.

---

## 11. Indicateurs statistiques et métriques d'évaluation ❌ / 📄

Ces formules **n'existent pas** dans le code ; elles sont nécessaires pour une démarche
scientifique.

### 11.1 Précision / rappel / F1

```
Précision = VP / (VP + FP)          dénominateur : documents retenus (KEEP)
Rappel    = VP / (VP + FN)          dénominateur : documents pertinents annotés
F1        = 2·P·R / (P + R)
```
Nécessite un **corpus annoté** et un **dénominateur explicite**.

### 11.2 Taux de bruit

```
bruit = (doublons + incomplets + publicités + hors périmètre) / collectés
```
Actuellement : seuls les **doublons** sont comptés dans un compteur de job, sans statut de
rejet persistant ni raison de rejet.

### 11.3 Criticité du risque

```
Criticité = Probabilité (1–5) × Impact (1–5)
```
| Score | Niveau |
|---|---|
| 1–4 | Faible |
| 5–9 | Modéré |
| 10–14 | Élevé |
| 15–25 | Critique |

**Aucun modèle `Risk`, aucun champ probabilité/impact, aucune matrice 5×5** dans le schéma.
`hypothesis_impact` et `Anomaly.severity` ne sont **pas** des criticités.

### 11.4 Crédibilité du contenu (CRAAP / Admiralty)

- CRAAP de contenu : ❌ (seule la fiabilité de **source** existe).
- Grille Admiralty/OTAN 1–6 : ❌.

### 11.5 Accord inter-annotateurs

```
kappa de Cohen / alpha de Krippendorff   (paires annotées)
```
❌ — aucun système d'annotation.

---

## 12. Constantes codées en dur (inventaire)

| Constante | Valeur | Fichier |
|---|---|---|
| Notes de fiabilité | A=0.9 … E=0.2, UNKNOWN=0.5 | `source-registry.service.ts` + `scripts/seed-source-registry.js` (**dupliqué**) |
| Seuils QCV | 0.4 / 0.1 / −0.4 | `qcv-status.ts` (non configurables) |
| Défauts QCV | 3 / true / 'A' / 0.5 | `qcv-status.ts` + `source-registry.service.ts` (**dupliqué**) |
| Poids qualification | 0.5 / 0.2 / 0.3 | `qualification-config.ts` |
| Seuil diagnostic qualification | 0.35 | `qualification-config.ts` |
| Score géo INDIRECT | 0.6 | `scoring.ts` (jamais émis — dead code) |
| Poids signal faible | 0.3 / 0.3 / 0.25 / 0.15 | `weak-signal.service.ts` |
| Seuil signal faible | 0.3 | `weak-signal.service.ts` |
| Seuils tendance | ±20 % | `trend-detection.service.ts` |
| Seuils anomalie | 1.5 / 0.2 / 3 | `anomaly-detection.service.ts` |
| Seuils alerte | 0.8 / 0.6 | `alertes.service.ts` |
| Diviseur nouveauté | 90 jours | `weak-signal.service.ts` |
| Troncature prompt | 3 000 caractères | `ai-enrichment.service.ts` |
| Taille de lot | 5 | `ai-enrichment.service.ts` |
| Liste de pays (géo) | 24 pays | `qualification/geo-matcher.ts` |
| Secret JWT de repli | `SECRET_KEY_SUPER_FORTE` | ~22 modules |

---

## 13. Tableau de synthèse : formule → état

| Indicateur | Formule | État | Nature |
|---|---|---|---|
| Fiabilité de source | barème A–E | ✅ | déterministe |
| Pertinence | jugement LLM 0–1 | ⚠️ | LLM |
| Confiance de génération | jugement LLM | ⚠️ | LLM (audit seulement) |
| Poids de preuve | `fiabilité × pertinence` | ✅ | déterministe sur entrée LLM |
| QCV | `Σ(w·p)/Σw` | ✅ | semi-déterministe |
| Indépendance | union-find domaine + quote_hash | ✅ | déterministe |
| Qualification | sous-scores + décision | 🟡 | dormant |
| Tendances | `(cur−prev)/prev` | ✅ | déterministe |
| Signaux faibles | somme pondérée | ✅ | déterministe |
| Anomalies | ratios vs baseline | ✅ | déterministe |
| Alertes | seuils fixes | ✅ | déterministe |
| Crédibilité contenu | — | ❌ | absent |
| Criticité | `P × I` | ❌ | absent |
| Bruit | `inutiles / collectés` | ❌ | absent |
| Précision / rappel / F1 | `VP…` | ❌ | absent (corpus requis) |

---

## 14. Renvois

- Méthodologie : `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- Audit détaillé : `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`
- Architecture : `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- Roadmap : `ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
