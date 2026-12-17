# Revue critique — Proposition d'architecture analytique VeilleAI

> **Objet** : revue critique et indépendante de `docs/PROPOSITION_ARCHITECTURE_ANALYTIQUE_VEILLEAI.md`
> **Sources croisées** : `docs/AUDIT_PHASE_ANALYSE_TRAITEMENT.md`, `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`, `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`, code backend (`backend/src/**`), schéma Prisma (`backend/prisma/schema.prisma`).
> **Contrainte respectée** : aucun développement, aucune migration, aucune dépendance, aucune modification de code ou de base de données. Ce document est une analyse en lecture seule.
>
> **Organisation** : la **partie I** (sections 1 à 11) est la revue critique de la proposition. La **partie II** (sections 12 à 18) complète les points demandés : état réel détaillé, corrections méthodologiques, évaluation technique A/B/C avec le matériel disponible, workflow en 15 étapes, modèle de données corrigé et découpage des lots.
> **Statut des énoncés** : **[FAIT]** = vérifié dans le code ou un document cité ; **[HYPOTHÈSE]** = non mesuré ; **[RECOMMANDATION]** = proposition non implémentée. La version initiale de ce document ne distinguait pas ces trois statuts ; les sections 12 à 18 le font systématiquement.
>
> **Correspondance avec la structure demandée** : 1 Résumé exécutif → §1 ; 2 État réel → §12 (+ §2, §3) ; 3 Écarts → §3, §6 ; 4 Évaluation scientifique → §13 (+ §2) ; 5 Évaluation technique A/B/C → §14 ; 6 Problèmes bloquants et risques → §4, §12.3 ; 7 Architecture cible → §7 ; 8 Workflow détaillé → §15 ; 9 Modèle de données → §16 ; 10 Découpage des lots → §8-§9 et §17 ; 11 Décisions humaines → §10 ; 12 Recommandation finale → §18 et Conclusion.

---

## 1. Synthèse et verdict global

**Verdict : structure méthodologiquement solide, mais contenant des incohérences de calcul, des hypothèses non vérifiées contre le code, et des extensions de modèle sous-dimensionnées. À valider avec corrections avant toute implémentation.**

La proposition reprend correctement le principe directeur existant (« le LLM propose, le backend vérifie et calcule, l'analyste valide », déjà appliqué à `two-stage-schema.ts` et `tag-rules.ts`) et la séparation stricte des indicateurs (pertinence ≠ fiabilité ≠ crédibilité ≠ criticité), déjà posée dans `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §4 (« Un score unique est un contresens méthodologique »).

Cependant :
- La formule de score `20 × Σ(poids × note) / Σ(poids)` avec notes ∈ [1,5] ne peut jamais produire 0, contredisant l'affirmation « sur 100 (0 si aucun lien) ». Voir §3.1.
- Les poids par critère au sein de chaque niveau de pertinence ne sont pas spécifiés (seuls les poids par niveau le sont), rendant la formule inapplicable en l'état. Voir §3.1.
- La proposition prétend réutiliser `AiEnrichmentService` « à adapter », mais ce service ne filtre pas sur `DocumentQualification.decision = KEEP` (absence totale de référence à `DocumentQualification`/`KEEP` dans `backend/src/ai-enrichment/ai-enrichment.service.ts`), contredisant le §2.1 de la proposition.
- Le `WeakSignalService` actuel détruit l'historique à chaque passe (`deleteMany` + `createMany`, ligne 127), force `entityType = 'TOPIC'` (ligne 88) et stocke des timestamps ISO dans `allItemIds` (ligne 62). La proposition le identifie à juste titre mais ne précise pas la correction attendue.
- Aucun des modèles cibles (`Fact`, `CraapEvaluation`, `StrategicSignal`, `SignalEvidence`, `Risk`, `Recommendation`, `AnalysisRun`/`AnalysisStep`) n'existe dans le schéma Prisma ; l'option « stockage JSON transitoire sans migration » est présentée comme acceptable pour un POC mais `EnrichedItem.raw_response` n'a aucun champ dédié typé pour ces évaluations (constat honnête déjà dans l'audit §14.2).

L'architecture est **réalisable progressivement** (option A NestJS recommandée, cohérente avec la stack existante), mais la roadmap A→J et les seuils doivent être corrigés et arbitrés avant démarrage.

---

## 2. Points méthodologiques validés

Ces points sont cohérents avec le code et la documentation existants, et ne nécessitent pas de correction de fond.

| # | Point | Preuve |
|---|-------|--------|
| 2.1 | Séparation stricte pertinence / fiabilité source / crédibilité contenu / force du signal / importance / criticité / bruit. | Proposition §2.3 (tableau) ; `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §4 « Scores distincts — ne jamais fusionner » et §4.2 quatre niveaux d'évaluation distincts. |
| 2.2 | Six niveaux de pertinence séparés (PROJET, OBJECTIF, AXE, HYPOTHÈSE, QUESTION, FAIT), jamais agrégés en score opaque. | Proposition §4.1 ; cohérent avec `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §4.1. |
| 2.3 | Niveau non renseigné → `null`, jamais 0 inventé. | Proposition §4.1 ; cohérent avec `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §6.3 (« un score de niveau est null si le niveau n'est pas renseigné »). |
| 2.4 | Justification obligatoire de chaque note ; refus de toute note sans justification. | Proposition §4.2, §5.2 ; déjà appliqué dans `tag-rules.ts` (justification obligatoire) et `two-stage-schema.ts` (justification des citations). |
| 2.5 | CRAAP contenu distinct de la qualité de source (`SourceRegistry` A–E). | Proposition §5.1 ; déjà implémenté : `source-registry.service.ts`, `Evidence` photographie du registre (`registry_version`, `reliability_evaluated_at`). |
| 2.6 | Cotation croisée Admiralty : lettre (source A–F) et chiffre (information 1–6) en deux champs distincts ; `UNKNOWN` → F. | Proposition §5.3 ; cohérent avec `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §4.1 (`reliability_grade` A–E / UNKNOWN). |
| 2.7 | Signal ≠ fiabilité ≠ pertinence ≠ criticité ; un signal faible peut annoncer une menace majeure. | Proposition §6.3 ; déjà dans `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §7.2 (`FAIBLE/MOYEN/FORT` distinct de la fiabilité et de la pertinence). |
| 2.8 | Plusieurs orientations par information, chacune liée à au moins un fait/preuve ; sans preuve, rejetée. | Proposition §7 ; déjà dans `two-stage-schema.ts` `parseStrategicItems` (ligne 397 : `factIds: au moins un fait vérifié requis`) et `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §9. |
| 2.9 | Criticité `P × I` uniquement si risque identifié et coté ; `null` sinon. | Proposition §8 ; cohérent avec `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §4.1 (« jamais sur un article sans risque identifié »). |
| 2.10 | Corpus de référence 100–300 infos, ≥ 2 annotateurs, kappa/alpha, précision/rappel/F1, matrice de confusion, MAE ; aucune métrique sans corpus. | Proposition §9.2 ; déjà dans `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §16.2. |
| 2.11 | Orchestration NestJS maison à court terme, LangGraph TS uniquement après POC isolé, microservice Python écarté. | Proposition §10.2 ; cohérent avec la stack actuelle (NestJS 10, TypeScript, Prisma, HTTP direct vers LLM, `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §12). |
| 2.12 | Étapes indépendantes, rejouables, versionnées, idempotentes, traçables ; historique conservé (aucune suppression). | Proposition §3.3 ; déjà appliqué pour l'enrichissement (`EnrichedItemVersion`, `EnrichmentAttempt`, `AiEnrichmentJob`). |

---

## 3. Incohérences et erreurs éventuelles

### 3.1 Formule de score : plage incohérente (pertinence et CRAAP)

La proposition (§4.1 et §5.2) définit :

`score_niveau = 20 × Σ(poids_c × note_c) / Σ(poids_c)` avec notes ∈ [1,5].

- Si toutes les notes ≥ 1, le score minimum est **20**, jamais 0. Le document affirme pourtant des scores « sur 100 » avec « 0 si aucun lien ». La plage effective est `{0} ∪ [20, 100]`, pas [0, 100].
- Les seuils proposés (« < 40 rejeté ») couvrent une plage 20–39 qui n'est atteignable que si toutes les notes = 1 ; c'est cohérent mais la documentation de la plage est erronée.
- **Plus grave** : aucun poids par critère n'est spécifié au sein de chaque niveau. Seuls les poids par niveau sont donnés (Projet 25 %, Objectif 20 %, …). Pour appliquer la formule au niveau Projet, il faudrait les poids des critères « problématique, type de veille, périmètres, mots-clés ». Absents.

**Correction attendue** : documenter la plage effective `{0} ∪ [20, 100]` (ou changer la formule pour permettre 0), et fournir les poids par critère par niveau (ex. Projet : problématique 40 %, type de veille 25 %, périmètres 20 %, mots-clés 15 %).

**Preuve** : Proposition §4.1 (formule, seuils, poids par niveau uniquement) et §5.2 (formule CRAAP identique, poids par défaut par critère donnés mais pas reliés à la formule de même façon).

### 3.2 Absence de filtre KEEP dans AiEnrichmentService

Le §2.1 de la proposition exige de ne traiter en priorité que les documents `DocumentQualification.decision = KEEP`. Or `enrichProject` sélectionne tous les `ProcessedItem` du projet sans joindre ni filtrer sur `DocumentQualification` :

- `backend/src/ai-enrichment/ai-enrichment.service.ts` lignes 104–120 : `prisma.processedItem.findMany({ where: { project_id, ... } })` — aucune référence à `DocumentQualification`, `decision` ou `KEEP`.
- Confirmé par l'audit `AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §1.4 point 1 et §16.1 test 1.

**Conséquence** : un document `EXCLUDE` peut être envoyé au LLM et produire des preuves, contredisant le principe d'entrée de la proposition.

### 3.3 WeakSignalService : historique détruit et typage erroné

Le §6.4 de la proposition impose de conserver l'historique et de corriger le `WeakSignalService` actuel qui « efface son historique ».

- `backend/src/insight-engine/weak-signal.service.ts` ligne 127 : `await this.prisma.weakSignal.deleteMany({ where: { project_id } })` puis `createMany` → l'historique est effacé à chaque détection.
- Ligne 88 : `entityType` est forcé (`'TOPIC'` si `allItemIds.length > 0` sinon `'ENTITY'`), indépendamment de la nature réelle.
- Ligne 62 : `d.allItemIds.push(enrichedAt.toISOString())` stocke des timestamps, pas des identifiants d'items.

**Preuve** : `AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §1.4 point 4 et `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §9 point 8.

### 3.4 `analyseProject` est un stub ; méthodes mortes

- `backend/src/analyse/analyse.service.ts` ligne 295 : `analysed: 0` (stub).
- Lignes 491 (`detectSentiment`), 520 (`detectTrend`), 537 (`extractKeywords`) : code mort non utilisé.

La proposition (§10.1, §13, §14) vise à bâtir un moteur d'analyse à la place de ce stub, mais ne mentionne pas le nettoyage de ce code mort comme dépendance.

### 3.5 Seuils d'alerte en dur, pas de criticité

- `backend/src/alertes/alertes.service.ts` lignes 69–70 (`relevance_score >= 0.8`) et 125–128 (`>= 0.6` + `SUPPORTED`) : seuils fixes, pas de `P × I`, pas de sévérité, pas de configuration projet.

La proposition §8 (criticité configurable) et §13 (alertes paramétrées) corrigent ce point, mais il faut le lier explicitement à l'existant.

### 3.6 `InformationTag` jamais alimenté par le pipeline

- `AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §1.4 point 2 et §3.2 : `TaggingService` n'est appelé par aucun service ; l'UI n'affiche que les définitions.

La proposition §11.1 liste `InformationTag` parmi les modèles réutilisables « sans modification », mais son alimentation analytique (orientations, force du signal avec justification) n'est pas branchée aujourd'hui.

### 3.7 `relevance_score` unique et documentaire

- `backend/src/ai-enrichment/ai-enrichment.service.ts` : `relevance_score` est un seul Float sur `EnrichedItem`, copié sur chaque `Evidence.relevance` (ligne 985).
- Confirmé par l'audit §1.4 point 6 : pas de pertinence par fait, ni par objectif/axe/hypothèse/question.

La proposition §4 (pertinence multi-niveaux) comble ce manque, mais le passage du score unique au vecteur de 6 scores n'est pas décrit comme une migration de données (les scores existants restent sur `EnrichedItem`).

### 3.8 Incohérence mineure sur la cotation Admiralty « A2, C3 »

La proposition §5.3 présente `A2` et `C3` comme des combinaisons valides sans définir l'espace autorisé. Une source A (officielle) avec crédibilité 6 (invérifiable) est cohérente, mais une source E (non fiable) avec crédibilité 1 (confirmée par sources indépendantes) est contradictoire par définition. Le document ne précise pas quelles combinaisons sont logiquement possibles ou à rejeter.

### 3.9 Kappa de Cohen vs nombre d'annotateurs

La proposition §9.2 préconise « au moins 2 analysts » puis « kappa de Cohen ou alpha de Krippendorff ». Le kappa de Cohen ne s'applique qu'à **exactement 2** annotateurs ; au-delà il faut le kappa de Fleiss ou l'alpha de Krippendorff. Imprécision à corriger.

### 3.10 F1 pour force de signal (multi-classes)

La proposition §9.2 cite F1 pour la force du signal (4 classes : FAIBLE/MOYEN/FORT/NON_CLASSÉ) sans préciser macro/micro/pondéré. À préciser.

---

## 4. Risques techniques

| # | Risque | Gravité | Preuve / origine |
|---|--------|---------|------------------|
| 4.1 | Enrichissement de documents `EXCLUDE` (pas de filtre KEEP) | Haute | `ai-enrichment.service.ts` lignes 104–120 (aucun filtre `DocumentQualification`) |
| 4.2 | Perte d'historique des signaux faibles à chaque passe | Haute | `weak-signal.service.ts` ligne 127 (`deleteMany` + `createMany`) |
| 4.3 | Pas d'orchestrateur : chaîne collecte → analyse pilotée manuellement | Moyenne | `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §3.1 (« Aucun orchestrateur ne chaîne les étages ») |
| 4.4 | Coûts LLM non maîtrisés si ré-enrichissement sans idempotence de version | Moyenne | `ai-enrichment.service.ts` : `force=true` ré-enrichit tout sans comparaison de version/prompt/config (audit §1.4 point 5) |
| 4.5 | Fuite inter-projets si les nouveaux modèles n'apportent pas `project_id` et FK composites | Haute | Pattern existant : `InformationTag`/`Evidence` utilisent des FK composites projet (schéma lignes 701–711, 777–811) à reproduire |
| 4.6 | Stockage JSON dans `raw_response` non typé/non requêtable pour un moteur de décision | Moyenne | `docs/AUDIT_PHASE_ANALYSE_TRAITEMENT.md` §14.2 (« pas comme indicateurs requêtables et typés de façon fiable ») |
| 4.7 | Adoption prématurée de LangChain/LangGraph ajoutant complexité | Moyenne | `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §12 (stack actuelle sans LangChain) |
| 4.8 | `JWT_SECRET` / secrets exposés via logs ou commits | Critique (à ne pas toucher) | `.env` contient de vraies clés (`ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §6.3) ; interdiction formelle de toucher à `JWT_SECRET` |

---

## 5. Éléments à simplifier

1. **Fusionner niveaux de pertinence et critères** : plutôt que 6 niveaux avec chacun leurs propres critères et poids non spécifiés, partir d'un modèle de score unique par niveau avec un jeu de critères commun et des poids configurables par niveau. Alléger la configuration projet.
2. **Reporting CRAAP** : la grille 5 critères avec notes 1–5 + justifications + score partiel est complète mais lourde ; pour un POC, se limiter aux critères évaluables et marquer `partial = true` dès qu'un critère manque (déjà prévu).
3. **Modèle `Risk`** : séparer clairement `Orientation` (lecture) de `Risk` (objet coté P×I). Ne pas créer un `Risk` par information ; ne créer un `Risk` que quand l'analyste identifie explicitement un risque (déjà prévu, mais à renforcer).
4. **Cycle de vie des signaux** : `NOUVEAU → EN_OBSERVATION → CONFIRME/INFIRME/PERIME` est suffisant ; éviter d'ajouter des états intermédiaires (`CONTRADICTOIRE` cité dans le scénario S5 n'est pas dans le cycle officiel §6.4).
5. **Orchestration** : moteur NestJS déclaratif (étapes pures + statut par étape en base) suffit à court terme ; ne pas introduire LangGraph sans POC isolé (déjà recommandé).

---

## 6. Éléments manquants

1. **Poids par critère de pertinence par niveau** (formule inapplicable en l'état, §3.1).
2. **Modèle de crédibilité de l'information (1–6) et cotation croisée Admiralty** : aucun champ sur `Evidence` ni nouveau modèle `InformationCredibility` dans le schéma. À ajouter dans `CraapEvaluation` ou un modèle dédié.
3. **Modèle `Fact`** : pas de table de faits élémentaires (acteur, action, objet, date, chiffre, preuve liée). Les faits vivent uniquement dans `EnrichedItem.raw_response`.
4. **Modèle `CraapEvaluation`** : absent du schéma (`ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` §4 confirme `CraapEvaluation` absent).
5. **Modèle `StrategicSignal` + `SignalEvidence`** : absent ; `WeakSignal` existe mais est lexical et non stratégique.
6. **Modèle `Risk` + `Recommendation`** : absents.
7. **Modèle `AnalysisRun` / `AnalysisStep`** : pas d'orchestrateur ni de journal d'exécution par étape (reprise, idempotence, historique).
8. **Champs `information_credibility` (1–6) sur le fait/la preuve** : absents.
9. **Lien `Fact → Evidence` typé** : `Evidence` existe mais n'est pas reliée à des faits structurés.
10. **UI de revue et validation humaine des analyses** : seulement partielle (étiquettes `validated`, `REVIEW_STATUS` ; aucune validation d'analyse formelle — audit §2 ligne 163).
11. **Spécification des combinaisons Admiralty valides** (E avec crédibilité 1 par ex.).

---

## 7. Proposition d'architecture corrigée

### 7.1 Principe conservé
« Le LLM propose, le backend vérifie et calcule, l'analyste valide ». Aucun indicateur fusionné. Calculs purs (scores, seuils, P×I, force du signal, corroboration) sans base ni réseau, testables unitairement (modèle `qcv-status.ts`, `tag-rules.ts`, `cleaning.ts`).

### 7.2 Modèle de données (extensions additives uniquement)

Ajouter (sans modifier les tables existantes) :
- `Fact(project_id, enriched_item_id, statement, actor, event_type, subject_matter, date_or_period, figures Json, attachment Json, limits Json, method_version, created_at)` + index `[project_id, enriched_item_id]`.
- `FactEvidence(fact_id, evidence_id, role SUPPORT/CONTRADICT/CONTEXT)`.
- `CraapEvaluation(project_id, enriched_item_id / evidence_id, currency..purpose notes 1–5 + justifications, score Float?, partial Boolean, source_grade A–F, information_credibility 1–6, method_version, model_used, validated Boolean, created_at)`.
- `StrategicSignal(project_id, subject, subject_type, strength FAIBLE/MOYEN/FORT/NON_CLASSÉ, status NOUVEAU/EN_OBSERVATION/CONFIRME/INFIRME/PERIME, reason_codes String[], dimensions Json, first_seen_at, last_seen_at, method_version, created_at, updated_at)`.
- `SignalEvidence(signal_id, evidence_id, role)` + unique `[signal_id, evidence_id]`.
- `Risk(project_id, signal_id?, statement, probability 1–5 + justification, impact 1–5 + justification, criticality P×I, level, horizon, status, validated_by?, created_at, updated_at)`.
- `Recommendation(project_id, signal_id?, action SURVEILLER/APPROFONDIR/ALERTER/AUCUNE, justification, preuves liées, status, human_validation, created_at)`.
- `AnalysisRun(project_id, document_id, method_version, prompt_version, model_used, config_version, status, started_at, finished_at, token_count, error)`.
- `AnalysisStep(run_id, step_no, status A_FAIRE/EN_COURS/FAIT/ECHEC_TEMPORAIRE/ECHEC_DEFINITIF/A_VALIDER, input_json, output_json, error, started_at, finished_at)`.

Tous avec `project_id`, index par projet, FK composites pour l'isolation multi-projets (pattern `InformationTag`/`Evidence`, schéma lignes 701–811).

### 7.3 Services (réutilisation / correction / création)

| Service | Action | Réutilise |
|---------|--------|-----------|
| `AnalysisOrchestrator` (nouveau) | pilote les 15 étapes, statut, reprise, idempotence, versions | `EnrichmentAttempt`, `AiEnrichmentJob`, `EnrichedItemVersion` |
| `FactExtractionService` (nouveau) | Prompt 1, validation stricte, persiste `Fact` + `Evidence` | `two-stage-schema.ts`, `quote-verification.ts`, `paragraph-index.ts` |
| `RelevanceScoringService` (nouveau, pur) | 6 scores multi-niveaux, seuils, formula corrigé | configuration projet (`qualification_config`) |
| `CraapService` (nouveau) | grille CRAAP, score partiel/global, Admiralty 1–6 | `SourceRegistryService` |
| `SignalService` (nouveau, pur + persistance) | force du signal, cycle de vie, corroboration | `qcv-status.ts` (union-find), `Evidence` |
| `OrientationService` (nouveau) | orientations multiples, vérification liens preuve/ID | sorties étage 2 (`strategic-analysis.prompt.ts`) |
| `RiskService` (nouveau, pur) | `P × I`, seuils, matrice 5×5 | configuration projet |
| `AnalysisValidationService/Controller` | validation humaine, reprise, rejet motivé | `InformationTag`/`TaggingService` |
| `AiEnrichmentService` (existant) | **adapter** : ajouter filtre `DocumentQualification.decision = KEEP`, idempotence par version méthode+prompt+config | — |
| `InsightEngine` (existant) | **rebrancher** sur `StrategicSignal` ; **corriger** `WeakSignalService` (historique, typage) | — |
| `AlertesService` (existant) | paramétrer sur conclusions validées + criticité | `Alert` |

### 7.4 Orchestration : option A (NestJS maison) confirmée
Pas de LangChain/LangGraph sans POC isolé. Pas de microservice Python. Calculs et validateurs restent côté backend.

---

## 8. Ordre recommandé des phases A à J

Séquence : **P0 → A → B → C → D → E → F → G → H → I → J** (la proposition appelle P0 les correctifs préalables, puis A–J).

| Phase | Contenu | Dépend de | Complexité |
|-------|---------|-----------|------------|
| **P0** (préalable) | Filtre `KEEP` dans `enrichProject` ; correction `WeakSignalService` (historique, typage) ; garde d'accès `ai-copilot` | aucune | faible |
| **A** | Socle analytique : `Fact`, extraction validée, rattachements objectifs/axes/hypothèses/questions, moteur d'étapes (reprise, idempotence, historique) | P0 (filtre KEEP) | moyenne |
| **B** | Pertinence multi-niveaux (6 scores), formula corrigé, poids par critère, seuils configurables | A | moyenne |
| **C** | CRAAP contenu + crédibilité information 1–6 + cotation croisée Admiralty | A, SourceRegistry | moyenne |
| **D** | Nouveauté, importance, urgence (indicateurs dédiés, historiques) | A, B | moyenne |
| **E** | Orientations multiples structurées + force du signal + cycle de vie + `StrategicSignal`/`SignalEvidence` | B, C, D | moyenne à élevée |
| **F** | Criticité `P × I`, matrice 5×5, `Risk`, grille opportunités séparée | E | moyenne |
| **G** | Recommandation + validation humaine formelle des conclusions/alertes | F | faible à moyenne |
| **H** | Corpus de référence (100–300), annotation 2 analystes, kappa/alpha, précision/rappel/F1, MAE, matrice de confusion | moteur A–F stable | moyenne (coût humain) |
| **I** | Orchestration globale collecte → traitement → qualification → analyse → alertes, budgets LLM, idempotence | A–G | élevée |
| **J** | POC LangGraph TS (option B, uniquement si besoin conditionnel/reprise fine) + nettoyage legacy (`analyseProject` stub, code mort, `EtlService`, copilote) | I en production | moyenne |

---

## 9. Critères objectifs de validation de chaque phase

Chaque phase doit passer les tests fonctionnels et méthodologiques avant de débloquer la suivante.

| Phase | Critères de validation objectifs |
|-------|----------------------------------|
| **P0** | Un document `EXCLUDE` n'est jamais enrichi ; un `REVIEW` non validé non plus. `WeakSignalService` conserve l'historique (pas de `deleteMany`), `entityType` cohérent, pas de timestamps dans `allItemIds`. Tests verts. |
| **A** | Un document `KEEP` produit des `Fact` traçables liés à des `Evidence` vérifiées (citation exacte). Rattachement à objectif/axe/hypothèse/question rejeté si ID inconnu. Étape rejouable seule sans écraser une étape validée. Idempotence : même document + mêmes versions = aucun doublon. |
| **B** | Six scores séparés, jamais agrégés. Niveau non renseigné → `null`. Score sans justification refusé. Seuils appliqués par le backend (pas par le LLM). Tests unitaires sur la fonction de score pure. |
| **C** | Cinq notes CRAAP 1–5 avec justification obligatoire. Score partiel (`partial=true`) si < 3 critères évaluables. Crédibilité 1–6 calculée par le backend. Lettre source A–F et chiffre 1–6 en deux champs distincts. Pas de confusion source/contenu. |
| **D** | Indicateurs nouveauté/importance/urgence stockés typés, avec justifications et seuils configurables par projet. Historique conservé. |
| **E** | ≥ 1 orientation par info, chacune cite ≥ 1 fait/preuve et un objectif/hypothèse. Force du signal calculée par le backend (règles FORT/MOYEN/FAIBLE/NON_CLASSÉ), pas par le LLM seul. Cycle de vie `NOUVEAU → EN_OBSERVATION → CONFIRME/INFIRME/PERIME` avec historique. Pas de signal `FORT` sur une seule reprise de communiqué (union-find domaine + `quote_hash`). |
| **F** | `Risk` créé uniquement si risque identifié + `P` et `I` justifiés. Criticité = `P × I` (backend), `null` sinon. Seuils 1–4 / 5–9 / 10–14 / 15–25 configurables. Opportunités jamais confondues avec criticité de risque. |
| **G** | Une conclusion `A_VALIDER` n'alimente ni alertes ni rapport tant qu'elle n'est pas validée. Rejet motivé conservé dans l'historique. |
| **H** | Corpus ≥ 100 informations stratifié. ≥ 2 annotateurs. Accord inter-annotateurs calculé (kappa de Cohen pour 2, alpha de Krippendorff sinon). Précision, rappel, F1, matrice de confusion, MAE publiés avec dénominateur et taille du corpus. Protocole et script reproductibles. Aucune métrique de qualité sans corpus. |
| **I** | Chaîne de bout en bout automatisée. Une étape en échec ne perd ni ne duplique les étapes précédentes. Budget/quota LLM par projet journalisé. Isolation projet vérifiée (tests HTTP + base, FK composites). |
| **J** | Si POC LangGraph : comparaison écrite avec le moteur maison (traçabilité, reprise, validation humaine, tests). Nettoyage legacy : `analyseProject` stub supprimé ou remplacé, code mort retiré, `EtlService` désactivé. Tests de régression verts. |

---

## 10. Décisions nécessitant mon arbitrage

Avant toute implémentation, je demande votre arbitrage sur les points suivants :

1. **Stockage des évaluations** : migration additive des modèles (`Fact`, `CraapEvaluation`, `StrategicSignal`, `SignalEvidence`, `Risk`, `Recommendation`, `AnalysisRun`/`AnalysisStep`) vs stockage JSON transitoire dans `EnrichedItem.raw_response` pour un POC. (Proposition §15 point 1)
2. **Valeurs par défaut** : pondérations de pertinence par niveau et par critère, critères CRAAP, règles de force du signal, bornes de criticité. À calibrer par projet. (Proposition §15 point 2)
3. **Sémantique des orientations** : rattachement opportunité/menace aux objectifs et périmètres ; gestion des cas ambigus et multi-orientations (une info peut être à la fois `MENACE` et `OPPORTUNITE`). (Proposition §15 point 3)
4. **Fenêtres temporelles et critères de confirmation/infirmation des signaux faibles** (7/30/90 jours). (Proposition §15 point 4)
5. **Seuils de déclenchement des alertes** et niveau de validation requis avant diffusion. (Proposition §15 point 5)
6. **Corpus de référence** : taille exacte, projet source, nombre d'annotateurs, partage entre projets. (Proposition §15 point 6)
7. **Orchestration** : moteur NestJS (recommandé) vs POC `@langchain/langgraph` TS ; refus confirmé du microservice Python. (Proposition §15 point 7)
8. **Traitement des documents `REVIEW`** : analyse seulement après validation humaine, ou inclusion à titre indicatif avec statut distinct. (Proposition §15 point 8)
9. **Gouvernance des étiquettes** : qui valide une étiquette, gestion des désaccords analyste/IA, durée de conservation des historiques. (Proposition §15 point 9)
10. **Nettoyage legacy** (`EtlService`, `analyseProject` stub, méthodes mortes, copilote non sourcé) : autorisation explicite requise. (Proposition §15 point 10)

---

## 11. Table récapitulative des constats avec preuves

| Constat | Gravité | Preuve (fichier:lignes) |
|---------|---------|-------------------------|
| Formule de score ne peut pas donner 0 (plage {0} ∪ [20,100]) | Moyenne | Proposition §4.1, §5.2 |
| Poids par critère de pertinence non spécifiés | Moyenne | Proposition §4.1 (poids par niveau uniquement) |
| Pas de filtre `KEEP` dans l'enrichissement | Haute | `backend/src/ai-enrichment/ai-enrichment.service.ts:104-120` (aucune référence `DocumentQualification`/`KEEP`) |
| `WeakSignalService` détruit l'historique | Haute | `backend/src/insight-engine/weak-signal.service.ts:127` |
| `entityType` forcé, `allItemIds` = timestamps | Moyenne | `backend/src/insight-engine/weak-signal.service.ts:62,88` |
| `analyseProject` stub (`analysed: 0`) | Moyenne | `backend/src/analyse/analyse.service.ts:295` |
| Méthodes mortes (`detectSentiment`, `detectTrend`, `extractKeywords`) | Basse | `backend/src/analyse/analyse.service.ts:491,520,537` |
| Seuils d'alerte en dur (0.8, 0.6) | Moyenne | `backend/src/alertes/alertes.service.ts:69-70,125-128` |
| `InformationTag` non alimenté par le pipeline | Moyenne | `AUDIT_PHASE_ANALYSE_TRAITEMENT.md:1.4.2,3.2` |
| `relevance_score` unique, pas de pertinence par fait | Moyenne | `backend/src/ai-enrichment/ai-enrichment.service.ts:985` ; audit §1.4.6 |
| Pas d'orchestrateur de chaîne | Moyenne | `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md:3.1` |
| Modèles cibles absents du schéma (`Fact`, `CraapEvaluation`, `StrategicSignal`, `Risk`, …) | Haute | `backend/prisma/schema.prisma` (aucun de ces modèles) |
| Kappa de Cohen limité à 2 annotateurs | Basse | Proposition §9.2 vs « au moins 2 analysts » |

---

## 12. État réel du système (partie II)

### 12.1 Méthode de vérification

**[FAIT]** Contrôle statique uniquement : lecture du schéma Prisma, des controllers, services et tests ;
la base locale n'a pas été interrogée et les tests n'ont pas été rejoués. Les niveaux ci-dessous
répondent aux sept distinctions demandées.

### 12.2 Tableau de maturité

| Fonctionnalité | 1. Code | 2. Isolée | 3. Pipeline | 4. API | 5. UI | 6. Tests auto | 7. Données réelles |
|---|---|---|---|---|---|---|---|
| Collecte RSS/WEB/PDF/upload | oui | oui | oui (cron/plan) | oui | oui | oui (unitaires + intégration) | oui (rapports Lots 1-3) |
| Traitement + qualité + langue | oui | oui | oui | oui | oui | oui (Lot 3) | oui (rapports) |
| Qualification KEEP/REVIEW/EXCLUDE | oui | oui | oui (`ProcessingService.qualifyPersistedItem`) | oui (`QualificationController`) | oui (`ProjectQualificationsPage`) | oui (unitaires + intégration DB) | oui (rapport de validation) |
| Enrichissement 2 étages | oui | oui | **manuel** (`POST /projects/:projectId/enrich`) | oui | oui | 8 suites unitaires | partiel (rapports, LLM réel) |
| Preuves + offsets | oui | oui | oui (pendant enrichissement) | oui (lecture) | oui (lecture) | unitaire + intégration | oui |
| Registre de sources A–E | oui | oui | oui (`saveEvidence`) | oui | oui | unitaire | partiel |
| QCV + indépendance | oui | oui | oui (`updateHypothesisEvaluation`) | oui (via évaluations) | oui (`AnalysePage`) | unitaire | oui |
| Tendances / anomalies / signaux faibles | oui | oui | **manuel** | oui | oui (`DashboardPage`) | **aucun test dédié** | inconnu |
| Insights | oui | oui | dans `generateAll` | oui | oui | un seul spec (`hypothesis-insight`) | inconnu |
| Étiquettes `InformationTag` | oui | oui | **non branché** | oui | définitions seulement | unitaires + intégration | non |
| Bruit T-6.2 | oui | oui | lecture | oui (`noise-stats`) | oui (`ProjectNoisePage`) | unitaire + contrôleur + intégration | oui (lot contrôlé) |
| Alertes | oui | oui | cron horaire | oui | oui (`AlertesPage`) | aucun test dédié | inconnu |
| Faits structurés, CRAAP, Admiralty, signaux stratégiques, criticité | **non** | — | — | — | — | — | — |

### 12.3 Faits vérifiés complémentaires

- **[FAIT]** `AiEnrichmentService.enrichProject` (`backend/src/ai-enrichment/ai-enrichment.service.ts` l. 104-120) ne filtre pas sur `DocumentQualification` : un document `EXCLUDE` peut être analysé.
- **[FAIT]** `AlertesService.checkProjectAlerts` (`backend/src/alertes/alertes.service.ts` l. 108, 127-128) utilise `EnrichedItem.hypothesis_impact` (jugement LLM par document) et `relevance_score` comme déclencheurs, au lieu du QCV (`HypothesisEvaluation`). Une alerte peut donc contredire la conclusion QCV.
- **[FAIT]** `InsightGeneratorService.persistInsights` (`backend/src/insight-engine/insight-generator.service.ts` l. 120-121) écrit par `createMany` sans déduplication : une relance recrée des insights identiques.
- **[FAIT]** `AiCopilotController` (`backend/src/ai-copilot/ai-copilot.controller.ts`) porte `JwtAuthGuard` mais n'appelle pas `OrgAccessService` et ne valide pas ses sorties par schéma.
- **[FAIT]** `Evidence.relevance` reçoit la même valeur documentaire (`parsed.relevance_score`) pour toutes les preuves dans `saveEvidence` : la « pertinence du fait/passage » n'existe pas.
- **[FAIT]** `countIndependenceGroups` (`backend/src/ai-enrichment/qcv-status.ts` l. 85) n'est pas exportée : impossible de la réutiliser telle quelle pour les signaux.
- **[FAIT]** Le prompt d'extraction tronque le contenu à 6 000 caractères (`backend/src/ai-enrichment/prompt-templates/factual-extraction.prompt.ts`, `MAX_DOCUMENT_CHARS = 6000`).

---

## 13. Revue scientifique complémentaire (les six corrections demandées)

### 13.1 Pertinence : redondance des niveaux et échelle 0 / null

**[FAIT]** La proposition applique un poids inter-niveaux (25/20/15/20/10/10) et une formule `20 × Σ(w×n)/Σw` avec notes 1–5, ce qui impose un minimum de 20 et ne permet pas 0 ; elle ne donne pas les poids par critère. Un fait peut viser plusieurs hypothèses ou questions (le prompt autorise plusieurs identifiants), ce qui rend un score unique ambigu.

**[RECOMMANDATION]**
- Évaluer **par couple (fait, cible)** : une ligne par cible existante (objectif, axe, hypothèse, question, projet, fait).
- Pas de somme inter-niveaux : les six scores forment un **vecteur** ; une vue d'écran peut montrer le niveau le plus spécifique renseigné, sans score global opaque.
- Échelle explicite : notes **0–5** avec `0 = aucun lien après évaluation` et `note = null = non évalué / non évaluable`. Une note de niveau absente ou une cible non rattachée produit `null`, jamais 0. Un score n'est calculé que si tous les critères requis sont non nuls ; sinon `partial = true`.
- Fournir les poids par critère et par niveau (défauts versionnés, configurables par projet).
- La pertinence documentaire existante (`EnrichedItem.relevance_score`) reste un **indicateur distinct** (`document_relevance`), sans écraser les nouveaux scores.
- Ne pas recalculer silencieusement les poids QCV historiques (`Evidence.weight = reliability × relevance`) ; toute nouvelle méthode est versionnée.

### 13.2 CRAAP : éviter le double comptage avec la pertinence

**[FAIT]** Le critère CRAAP `Relevance` est défini « lien avec le besoin de veille » et reçoit 20 % du score CRAAP : il recoupe directement la pertinence stratégique.

**[RECOMMANDATION]**
- Calculer le score CRAAP sur les **critères intrinsèques au document** : Currency, Authority, Accuracy, Purpose ; porter `Relevance` en diagnostic (« le contenu traite-t-il réellement ce qu'il annonce ? ») hors du score, ou avec un poids nul.
- `Authority` mesure l'émetteur visible dans le document, pas la note du registre ; `Accuracy` repose sur les faits vérifiables (citations, chiffres, cohérence, corroboration) ; `Purpose` sur l'intention (publicité, promotion, information).
- Chaque note 1–5 exige une justification ; critères manquants → `partial = true`.

### 13.3 Admiralty : deux évaluations indépendantes

**[FAIT]** `SourceRegistry` fournit A–E + `UNKNOWN` ; aucune crédibilité d'information 1–6 n'existe.

**[RECOMMANDATION]**
- La lettre (fiabilité source) est lue dans le registre, mappée A–F (`UNKNOWN → F`), jamais déduite du contenu.
- Le chiffre (crédibilité de l'information 1–6) est calculé à partir de la vérification et de la corroboration : 1 = confirmée par ≥ 2 voix indépendantes fiables, 2 = source A directe ou 2 voix ≥ C, 3 = source unique vérifiée, 4 = source unique peu fiable/incohérences, 5 = contredite par source plus fiable, 6 = invérifiable (aucun fait persisté sans citation exacte).
- Les deux valeurs sont stockées séparément ; le libellé `A2` est un affichage. Les combinaisons logiquement contradictoires (ex. source E et information 1) doivent être signalées, pas interdites par une formule.

### 13.4 Signal fort : événement confirmé ≠ interprétation corroborée

**[FAIT]** La proposition fondait « FORT » sur un nombre de sources fiables sans séparer l'existence de l'événement de ses conséquences.

**[RECOMMANDATION]** Deux dimensions distinctes, stockées :
- `event_corroboration` : nombre de voix indépendantes (union-find domaine + `quote_hash`) qui confirment le **fait/événement** ;
- `interpretation_corroboration` : sources indépendantes qui étayent l'**interprétation/conséquences** (ou absence de contradictions).

Une source officielle A confirme l'événement, pas les conséquences. La force du signal dépend majoritairement de l'événement ; l'interprétation est un attribut séparé de la conclusion. Seuils proposés (≥ 60/50/40, ≥ 2 voix, etc.) : **[HYPOTHÈSE]** grille expérimentale v1, à calibrer sur corpus ; les contradictions majeures bloquent `FORT` ou donnent `NON_CLASSÉ`.

### 13.5 Urgence distincte de la criticité

**[FAIT]** `P × I` ne mesure pas la proximité temporelle.

**[RECOMMANDATION]** Stocker séparément : `probability` (1–5 justifié), `impact` (1–5 justifié), `criticality = P × I`, `urgency` (fenêtre de décision, date d'effet, vitesse), chacun avec justification. La priorité d'affichage est une vue dérivée documentée ; elle ne remplace aucun des indicateurs.

### 13.6 Seuils et mesure : hypothèses initiales, corpus progressif

**[FAIT]** Aucun corpus ni métrique de qualité analytique n'existe dans le dépôt.

**[RECOMMANDATION]**
- Étiqueter tout seuil/pondération comme **hypothèse expérimentale v1**, versionnée, modifiable par projet, jamais présentée comme une vérité scientifique.
- Construire le corpus **progressivement** à partir de VeilleAI : 50–100 documents `KEEP` réels du projet pilote (stratifiés source, plan, langue, période) → élargir à 100–300 informations avec cas `REVIEW`, contradictions et douteux choisis exprès → figer une version du corpus.
- Double annotation indépendante, grille et consignes versionnées ; accord : kappa de Cohen si **exactement 2** annotateurs, alpha de Krippendorff sinon (la proposition disait « kappa ou alpha » sans cette précision).
- Mesures : précision, rappel, F1 (préciser macro/micro/pondéré, surtout pour les 4 classes de signal), matrice de confusion, MAE pour les scores, taux de citations vérifiées, fidélité des `claim` (à contrôler humainement), taux de preuves exploitables, taux de corroboration, grille de qualité des synthèses. Toute métrique est publiée avec dénominateur et taille du corpus.

---

## 14. Évaluation technique des architectures A, B et C

### 14.1 Contexte matériel et logiciel

**[FAIT]** Contraintes matérielles : Intel i3, 12 Go de RAM, NVIDIA MX130 1 Go de VRAM.
**[FAIT]** Stack : NestJS 10, Prisma 6, PostgreSQL, React/Vite, MinIO, LLM distants Mistral/Groq via HTTP (`llm-provider.service.ts`, repli Ollama local).
**[HYPOTHÈSE]** Avec 1 Go de VRAM, l'inférence locale de modèles utiles (7B quantifié ≈ 4–6 Go) sur GPU est impossible ; Ollama fonctionnerait surtout en CPU, lent. Les appels API externes restent donc la voie principale. Le surcoût d'un processus Python ou d'un conteneur supplémentaire (n8n, FastAPI) est significatif sur 12 Go partagés avec PostgreSQL, MinIO, NestJS et Vite.

### 14.2 Comparaison A / B / C

| Critère | A. NestJS actuel | B. LangChain + LangGraph TS | C. Microservice Python |
|---|---|---|---|
| Compatibilité code actuel | ✓ même langage, mêmes services, zéro nouveau service | ~ ajoute des dépendances dans NestJS ; les validations et calculs maison devraient être conservés | ✗ contrat HTTP à maintenir entre deux services, auth, schémas dupliqués |
| Maintenance | ✓ une seule base TypeScript | ~ API LangChain/LangGraph évolutive ; veille nécessaire | ✗ deux écosystèmes, deux CI, deux cycles de sécurité |
| Performance | ✓ appels LLM dominants ; orchestration locale négligeable | ~ comparable ; surcoût d'abstraction | ~ latence réseau ajoutée ; acceptable mais inutile ici |
| Mémoire / CPU | ✓ faible (dans le processus NestJS) | ~ node_modules plus lourds, surcoût mémoire modéré | ✗ processus Python + FastAPI + dépendances : plusieurs centaines de Mo, simultané avec 12 Go |
| Facilité de test | ✓ fonctions pures déjà testées (`qcv-status`, `tag-rules`, `noise.calculator`) | ~ tests de graphe plus lourds, mocks de framework | ✗ tests inter-services et d'intégration multipliés |
| Traçabilité | ✓ contrôle total (tables d'étapes, versions, logs) | ~ checkpointer à configurer et à stocker en PostgreSQL | ~ traces distribuées nécessaires, corrélation plus difficile |
| Erreurs et reprises | ✓ motifs déjà présents (`EnrichmentAttempt`, `FAILED_RETRYABLE/PERMANENT`) | ✓ reprise/interruption natives (avantage réel) | ✓ possible mais complexe côté NestJS |
| Isolation projets / organisations | ✓ `project_id` + FK composites déjà pratiqués | ~ à garantir dans l'état du graphe et le checkpointer | ~ à vérifier dans les deux services |
| Coût d'intégration | ✓ faible | ~ moyen (POC, formation, dépendances) | ✗ élevé (service, image, supervision, sauvegardes) |
| Intérêt réel pour un projet VIC (Master) | ✓ démontrable, mesurable, léger, soutenable | ~ seulement si un besoin conditionnel/reprise fine est démontré | ✗ surdimensionné pour le bénéfice |

### 14.3 Verdict technique

- **[RECOMMANDATION] Architecture A recommandée** : conserver NestJS comme orchestrateur ; moteur d'étapes déclaratif (statut par étape en base, fonctions pures, reprise, idempotence, versions). C'est la seule option qui tienne sur le matériel et qui réutilise le patrimoine testé.
- **[RECOMMANDATION] Architecture B** : uniquement après POC isolé sur un seul flux, avec preuve écrite que le moteur maison ne suffit pas (conditions complexes, interruptions humaines fréquentes, reprise fine). Ne pas installer LangChain pour « faire moderne ».
- **[RECOMMANDATION] Architecture C écartée** : coût d'exploitation et complexité sans avantage décisif.

### 14.4 n8n

**[FAIT]** n8n n'est pas présent dans le dépôt.
**[RECOMMANDATION]** n8n peut servir de **couche d'automatisation externe** (déclencheur planifié, webhooks, notifications vers Slack/mail) **uniquement** en appelant les API HTTP de VeilleAI avec un compte technique ; il ne doit contenir **aucune règle métier**, aucun accès direct à la base, aucune duplication de calcul. Sur 12 Go, un conteneur n8n (+ base éventuelle) ajoute une pression mémoire réalité ; à n'activer que si un besoin d'intégration externe existe. Pour les automatisations internes, les crons NestJS suffisent.

---

## 15. Workflow analytique détaillé (15 étapes)

Légende : **D** = règle déterministe backend ; **L** = intervention LLM validée ; **H** = contrôle humain.

| # | Étape | Entrées | Traitement | Sorties | Service | D / L / H | Reprise / traçabilité |
|---|---|---|---|---|---|---|---|
| 1 | Sélection | `ProcessedItem`, `DocumentQualification`, versions | filtrer `KEEP` (et `REVIEW` validé), exclure `EXCLUDE`, vérifier idempotence (document + méthode + prompt + config + modèle) | liste bornée de documents à analyser | `AnalysisOrchestrator` (nouveau) + `AiEnrichmentService` | D | statut par document ; clé d'idempotence |
| 2 | Extraction des faits | contenu nettoyé, contexte projet | appel Prompt 1 ; validation stricte ; rejet des faits sans citation ; conserver `limits` | `Fact[]`, citations, limites | `FactExtractionService` (nouveau), réutilise `two-stage-schema.ts` | L + D | `AnalysisStep` ; version de prompt ; reprise par document |
| 3 | Preuves et traçabilité | citations, paragraphes, offsets | vérification mot pour mot (`findExactQuote`/`findQuoteRange`), localisation paragraphe/offsets, création `Evidence` | `Evidence` vérifiées liées aux faits | `FactExtractionService` + `paragraph-index.ts` + `quote-verification.ts` | D | citation rejetée = fait non persisté ; offsets conservés |
| 4 | Rattachement | faits, IDs du `ProjectContext` | valider objectif/axe/hypothèse/question contre les IDs du projet ; rejet des IDs inconnus | liens fait → cibles | `FactExtractionService` / `ProjectContextService` | L + D | traçable par IDs ; rejouable |
| 5 | Pertinence | fait, texte des cibles, preuves | notes 0–5 par critère (0 = aucun lien, null = non évalué), justification obligatoire ; calcul par cible, sans somme inter-niveaux | évaluations par (fait, cible) | `RelevanceScoringService` (pur) | L propose, D calcule | version méthodique ; config projet ; correction humaine historisée |
| 6 | CRAAP | document, date, source | notes 1–5 + justifications sur critères intrinsèques (sans `Relevance` stratégique), score partiel si critères manquants | `CraapEvaluation` | `CraapService` | L propose, D valide et calcule | version grille/modèle ; `validated` |
| 7 | Source / Admiralty | URL/domaine, `SourceRegistry` + override | lire note A–E (→ A–F, `UNKNOWN → F`), ne jamais la déduire du contenu ; stocker snapshot | `source_grade`, `registry_version` | `SourceRegistryService` (existant) | D | snapshot déjà pratiqué sur `Evidence` |
| 8 | Nouveauté et importance | faits, historique projet, objectifs/priorités | comparer aux faits antérieurs (occurrences, similarité à terme) ; importance par rattachement objectif/axe et ampleur du changement | indicateurs `novelty`, `importance` + motifs | `SignalService` / `AnalysisOrchestrator` | D (mesure) + L justifié | historique des occurrences ; pas d’écrasement |
| 9 | Corroboration et contradictions | preuves, sources, `quote_hash`, polarités | union-find domaine + `quote_hash` (extraire `countIndependenceGroups`) ; compter voix indépendantes ; signaler contradictions | `event_corroboration`, `interpretation_corroboration`, contradictions | module d’indépendance partagé + `SignalService` | D | résultats recalculables, sourcés |
| 10 | Orientations, tendances, risques | faits/preuves, objectifs/hypothèses, contexte | propositions multiples (opportunité/menace/avantage/faiblesse/risque/événement/tendance/rupture/mouvement) avec faits cités obligatoires ; vérifier IDs et preuves | orientations structurées, `Risk` uniquement si risque explicite | `OrientationService` + `RiskService` | L propose, D vérifie, H valide | conservation multi-orientations ; incertitudes et contradictions conservées |
| 11 | Force du signal | dimensions 8–10 | règles explicites : NON_CLASSÉ/FAIBLE/MOYEN/FORT + `reason_codes` ; `FORT` exige événement corroboré (pas seulement interprétation) | `StrategicSignal`, `SignalEvidence`, statut cycle de vie | `SignalService` (pur + persistance) | D | cycle `NOUVEAU → EN_OBSERVATION → CONFIRME/INFIRME/PERIME` ; historique |
| 12 | Urgence et criticité | date/échéance, P, I justifiés | urgence séparée ; `criticality = P × I` seulement si risque identifié ; seuils configurables | `urgency`, `Risk` | `RiskService` | D calcule | `P`, `I`, criticité, urgence et justifications séparés |
| 13 | Hypothèses / QCV | preuves vérifiées | recalcul QCV (`evaluateQcv` existant) sur version courante ; ne pas réécrire l’historique | `HypothesisEvaluation` | `AiEnrichmentService.updateHypothesisEvaluation` | D | version d’analyse ; pas de suppression |
| 14 | Validation humaine | conclusions `A_VALIDER` | accepter / corriger / rejeter / approfondir avec motif ; tracer auteur et date | statut validé, corrections historisées | `AnalysisValidationService/Controller` | H | point de passage obligatoire avant diffusion |
| 15 | Insighs, recommandations, rapports | conclusions validées | produire recommandations (`SURVEILLER`, `APPROFONDIR`, `ALERTER`, `AUCUNE`), alertes, rapport ; bloquer si non validé | `Insight`, `Recommendation`, `Alert`, rapport | `InsightEngine`, `AlertesService`, `ReportsService` | D + règles explicites | reprise possible ; alerte uniquement sur conclusion validée |

**Propriétés transverses** : étapes indépendantes et rejouables ; sorties JSON validées ; versionnement (méthode, prompt, modèle, config, registre) ; idempotence ; isolation multi-projets ; aucun résultat validé par un humain n’est écrasé par un recalcul ; une contradiction déclenche une demande de pièce (retour à l’étape 2/3) au lieu d’une conclusion.

---

## 16. Modèle de données recommandé (précisé et corrigé)

### 16.1 Principes

- **Additif uniquement** : ne modifier ni supprimer aucune table existante ; aucune migration n'est créée dans cette revue.
- **Isolation** : `project_id` sur chaque table ; FKs composites `(project_id, id)` comme `Evidence`/`InformationTag` ; index par projet.
- **Idempotence** : clé unique par document + `analysis_version`/`method_version` + configuration ; un recalcul volontaire crée une nouvelle version, jamais une suppression.
- **Historique** : conserver les évaluations et validations antérieures.
- **Cohérence corrigée** : les notes CRAAP et justifications sont **nullables** (évaluation partielle autorisée) ; ne pas imposer 5 notes non nulles.

### 16.2 Tables minimales recommandées

| Table | Champs clés | Rôle / remarques |
|---|---|---|
| `Fact` | `id`, `project_id`, `enriched_item_id`, `analysis_version`, `statement`, `actor`, `event_type`, `subject_matter`, `date_or_period`, `figures Json`, `attachment Json`, `limits Json`, `method_version`, `created_at` | Faits élémentaires ; unique `(project_id, enriched_item_id, analysis_version, statement_hash)` ; index `(project_id, enriched_item_id)` |
| `FactEvidence` | `fact_id`, `evidence_id`, `project_id`, `role` (`SUPPORT`/`CONTRADICT`/`CONTEXT`) | Lien typé fait ↔ preuve vérifiée ; unique `(fact_id, evidence_id)` ; FK composites projet |
| `PertinenceEvaluation` | `id`, `project_id`, `fact_id`, `level` (`PROJET`/`OBJECTIF`/`AXE`/`HYPOTHESE`/`QUESTION`/`FAIT`), `target_id`, `criteria Json` (notes 0–5/null + poids + justifications), `score Float?`, `partial Boolean`, `method_version`, `model_used`, `validated`, `created_at` | Une ligne par (fait, cible) ; unique `(project_id, fact_id, level, target_id, method_version)` |
| `CraapEvaluation` | `id`, `project_id`, `enriched_item_id`, `currency Int?`, `currency_justification String?`, `authority Int?`, `authority_justification String?`, `accuracy Int?`, `accuracy_justification String?`, `purpose Int?`, `purpose_justification String?`, `relevance_diagnostic Int?` (hors score), `score Float?`, `partial Boolean`, `source_grade String?` (A–F), `information_credibility Int?` (1–6), `method_version`, `model_used`, `validated`, `created_at` | CRAAP contenu + cotation Admiralty ; `score` calculé sur critères intrinsèques renseignés |
| `StrategicSignal` | `id`, `project_id`, `subject`, `subject_type`, `strength`, `status`, `reason_codes String[]`, `dimensions Json` (dont `event_corroboration`, `interpretation_corroboration`), `first_seen_at`, `last_seen_at`, `method_version`, `created_at`, `updated_at` | Signal stratégique + cycle de vie ; unique d'idempotence à définir `(project_id, subject_key, method_version)` ; index `(project_id, strength, status)` |
| `SignalEvidence` | `signal_id`, `evidence_id`, `project_id`, `role` | Traçabilité signal ↔ preuves ; unique `(signal_id, evidence_id)` |
| `Risk` | `id`, `project_id`, `signal_id?`, `statement`, `probability Int` (1–5) + `probability_justification`, `impact Int` (1–5) + `impact_justification`, `criticality Int`, `level`, `urgency String?` + `urgency_justification`, `horizon`, `status` (`A_VALIDER`/`VALIDE`/`REJETE`), `method_version`, `created_at`, `updated_at` | Criticité `P × I` calculée backend ; urgence séparée ; pas de risque sans justification |
| `Recommendation` | `id`, `project_id`, `signal_id?`, `risk_id?`, `action` (`SURVEILLER`/`APPROFONDIR`/`ALERTER`/`AUCUNE`), `justification`, `evidence_ids Json`, `status`, `human_validation`, `created_at` | Exploitation décisionnelle après validation |
| `AnalysisRun` | `id`, `project_id`, `processed_item_id?`, `method_version`, `prompt_version`, `model_used`, `config_version`, `status`, `started_at`, `finished_at`, `error`, `token_count?` | Journal d'exécution et de reprise |
| `AnalysisStep` | `id`, `run_id`, `project_id`, `step_code`, `status`, `input_json`, `output_json`, `error`, `started_at`, `finished_at` | Statut par étape, reprise, audit ; unique `(run_id, step_code)` |
| `Project.analysis_config` (colonne JSON additive) | poids par critère/niveau, seuils, règles de signal, bornes criticité, versions | Configurable par projet ; valeurs par défaut versionnées en code pour le Lot 4a |

**[RECOMMANDATION]** Pour le **Lot 4a minimal**, limiter la migration additive à `Fact`, `FactEvidence`, `PertinenceEvaluation`, `AnalysisRun`, `AnalysisStep` (et éventuellement `Project.analysis_config`). Les tables CRAAP, signal, risque, recommandation viendront dans les lots suivants, afin de ne pas créer toutes les entités en même temps.

### 16.3 Contraintes corrigées par rapport à la proposition

- `CraapEvaluation` : notes et justifications nullables + `partial` (corrige l'esquisse précédente incompatible).
- Pas de champ `combined` calculé en base : le libellé `A2` est dérivé à l'affichage.
- Pas de score unique de pertinence inter-niveaux : uniquement des lignes par cible.
- `Risk` porte l'urgence séparément et non la criticité comme priorité unique.
- Toutes les tables portent `project_id`, index et clés d'isolation.

---

## 17. Découpage des lots de développement

### Lot P0 — Correctifs préalables (bloquant, sans migration)

- **Objectif** : sécuriser l'existant avant d'ajouter l'analyse.
- **Fonctionnalités** : filtre `DocumentQualification.decision = KEEP` dans l'enrichissement ; correction `WeakSignalService` (historique, typage, IDs) ; déduplication des insights ou contrôle de relance ; garde `OrgAccessService` sur `ai-copilot` et validation de schéma minimale ; aligner ou documenter les alertes existantes (`hypothesis_impact` ≠ conclusion QCV).
- **Fichiers / services** : `ai-enrichment.service.ts` (`enrichProject`), `weak-signal.service.ts`, `insight-generator.service.ts`, `ai-copilot.controller.ts`, `alertes.service.ts`.
- **Dépendances** : aucune.
- **Prisma** : aucun changement.
- **APIs** : inchangées (filtrage interne).
- **Écrans** : aucun nouveau.
- **Tests** : `EXCLUDE` jamais enrichi ; `REVIEW` non validé non enrichi ; historique `WeakSignal` conservé ; pas d'insights dupliqués ; accès inter-projets refusé sur copilote.
- **Critères d'acceptation** : tests ciblés verts ; `tsc`/`build` verts ; aucune régression sur les suites existantes.
- **Risques** : ruptures de comportement si des documents `REVIEW` étaient auparavant enrichis (voulu) ; prévenir l'analyste.

### Lot 4a — Faits structurés, pertinence minimale et moteur analytique (premier lot fonctionnel)

- **Objectif** : transformer un document `KEEP` en faits vérifiés, rattachés et évalués, de façon rejouable, traçable et idempotente ; première brique mesurable du moteur.
- **Fonctionnalités** :
  - projection des faits validés de l'étage 1 (`EnrichedItem.raw_response.factual`) vers `Fact` + `FactEvidence` (sans second appel LLM lorsque l'étage 1 vient d'être exécuté) ;
  - rattachement validé aux IDs du contexte ;
  - pertinence par cible (niveau projet/objectif/axe/hypothèse/question + fait), notes 0–5/null, justification, calcul backend, `partial` ;
  - moteur d'étapes minimal : `AnalysisRun`/`AnalysisStep`, reprise, statut, version de méthode ;
  - API de lecture des faits et des évaluations ;
  - UI minimale sur un document enrichi : faits, preuves liées, cibles, scores et justifications, statut `A_VALIDER`.
- **Fichiers / services** : nouveaux `FactExtractionService` (projection), `RelevanceScoringService` (pur), `AnalysisOrchestrator` (minimal), `AnalysisValidationController` (lecture/validation minimale) ; réutiliser `two-stage-schema.ts`, `paragraph-index.ts`, `quote-verification.ts`, `ProjectContextService` ; adapter `AiEnrichmentService.enrichProject` pour le filtre `KEEP` et l'appel des étapes.
- **Dépendances** : Lot P0 ; `EnrichedItem` et `Evidence` existants.
- **Prisma** : migration additive `Fact`, `FactEvidence`, `PertinenceEvaluation`, `AnalysisRun`, `AnalysisStep` ; `Project.analysis_config` JSON optionnel. **Aucune migration pendant cet audit.**
- **APIs** : `GET /projects/:projectId/facts`, `GET /projects/:projectId/facts/:factId/pertinence`, `POST /projects/:projectId/analysis/run` (borné, `KEEP` uniquement), `GET /projects/:projectId/analysis/runs`, `POST /projects/:projectId/analysis/validations/:id` (valider/corriger/rejeter).
- **Écrans** : extension du détail d'un document enrichi (ou panneau latéral) : faits, preuves, cibles, scores multi-niveaux, justification, filtre `A_VALIDER` ; aucun nouveau dashboard obligatoire dans ce lot.
- **Tests** : unitaires `RelevanceScoringService` (notes 0/null, seuils, `partial`, aucun agrégat inter-niveaux) ; validation des rattachements par IDs ; rejet d'un fait sans citation ; idempotence (mêmes versions = pas de doublon ; versions différentes = nouvelle évaluation) ; reprise d'une étape sans écraser une étape validée ; isolation multi-projets ; filtre `KEEP`.
- **Critères d'acceptation** :
  1. Un document `KEEP` produit des `Fact` traçables à des `Evidence` vérifiées, avec au moins un rattachement valide ou un statut `NON_RATTACHE` explicite.
  2. Chaque évaluation de pertinence porte : cible, critère(s), note, justification, preuve, version de méthode ; aucun score sans justification.
  3. Niveau ou cible absente → `null` ; aucun score inventé ; aucun score inter-niveaux.
  4. Deux exécutions avec mêmes versions ne créent aucun doublon ; un recalcul avec nouvelle version historise l'ancienne.
  5. Les preuves historiques et les `HypothesisEvaluation` existantes restent inchangées.
  6. Tests ciblés, `tsc` et `build` verts ; aucune écriture de donnée hors périmètre.
- **Risques / limites** : la projection des faits dépend de la qualité de l'étage 1 (contenu tronqué à 6 000 caractères) ; les faits déjà présents dans `raw_response` n'ont pas de version dédiée avant migration ; un seul projet pilote est recommandé pour le Lot 4a ; le rattachement LLM peut être clairsemé si le projet n'a pas d'objectifs/hypothèses structurés.

### Lots suivants (ordre recommandé, non détaillés ici en implémentation)

| Lot | Objectif | Dépend de | Prisma | APIs / écrans | Tests / acceptation clés | Principaux risques |
|---|---|---|---|---|---|---|
| **4b — CRAAP + Admiralty** | crédibilité contenu et information 1–6, séparées de `SourceRegistry` | 4a | `CraapEvaluation` | API lecture/validation, panneau dans l'UI de revue | notes justifiées ; partiel ; pas de double comptage avec pertinence ; cotation source lue du registre | subjectivité des notes ; critères manquants |
| **4c — Nouveauté, importance, urgence** | ce qui mérite attention, indicateurs séparés et historisés | 4a | champs/tables dédiés ou JSON typé | API + affichage | mesures reproductibles, seuils configurables, justification | données historiques limitées au démarrage |
| **4d — Orientations multiples** | structurer les sorties de l'étage 2 (opportunité, menace, avantage, faiblesse, risque, événement, tendance, rupture, mouvement) avec preuves | 4a, 4b, 4c | `Orientation` (ou tags enrichis) | API + écran de revue | ≥ 1 preuve par orientation ; multi-orientations conservées ; incertitudes et contradictions conservées | avantage/faiblesse non évaluables sans données internes |
| **4e — Force du signal et cycle de vie** | `StrategicSignal` + `SignalEvidence`, règles NON_CLASSÉ/FAIBLE/MOYEN/FORT, événement vs interprétation | 4b, 4d | `StrategicSignal`, `SignalEvidence` | API signaux + UI ; remplacement/correction `WeakSignal` | union-find partagé ; pas de `FORT` sur reprise unique ; historique conservé | regroupement d'événements entre documents non normalisé |
| **4f — Criticité P×I et recommandations** | `Risk` (P, I, criticité, urgence séparée), `Recommendation`, matrice 5×5 | 4e | `Risk`, `Recommendation` | API + matrice + validation humaine | criticité backend uniquement si risque identifié ; seuils configurables ; blocage diffusion avant validation | subjectivité P/I ; risque de fausses alertes |
| **4g — Corpus et mesures** | corpus 100–300, double annotation, accord, précision/rappel/F1, matrice de confusion, qualité des preuves et synthèses | moteur 4a–4f stable | tables corpus/annotation | script + rapport reproductible | accord calculé avant métriques ; dénominateurs publiés | coût humain, taille d'échantillon |
| **4h — Orchestration globale** | chaîne collecte → qualification → analyse → validation → alertes, budgets LLM, reprise | 4a–4f | journal d'exécution | API + supervision | aucune perte/duplication en cas d'échec ; isolation ; quotas | coût LLM, complexité |
| **4i — Option LangGraph (POC)** | évaluer `@langchain/langgraph` TS si le moteur maison montre ses limites | 4h | checkpoints éventuels | prototype isolé | comparaison écrite avec le moteur maison | complexité, dépendances |
| **4j — Nettoyage** | supprimer stub/code mort/legacy avec autorisation | 4a–4h | éventuellement suppression contrôlée | — | non-régression complète | suppression accidentelle |

---

## 18. Recommandation finale argumentée

**[RECOMMANDATION]** L'architecture proposée est conservée dans ses principes (séparation des indicateurs, LLM propose / backend calcule / analyste valide, orchestration NestJS, LangGraph seulement après POC, pas de microservice Python), **sous réserve des corrections méthodologiques des sections 13 et 16** :
1. pertinence par cible, sans somme inter-niveaux, échelle 0–5 + `null` explicite ;
2. CRAAP sans double comptage de la pertinence ;
3. Admiralty : source et crédibilité d'information indépendantes, jamais déduites l'une de l'autre ;
4. force du signal distinguant corroboration de l'événement et de l'interprétation ;
5. urgence séparée de la criticité `P × I` ;
6. seuils présentés comme grille expérimentale v1, à calibrer sur corpus ;
7. schéma CRAAP corrigé (notes nullables) et clés d'isolation/idempotence ajoutées.

**Premier lot à réaliser après validation : le Lot P0** (correctifs sans migration), immédiatement suivi du **Lot 4a** sur **un seul projet pilote**, avec comme critères d'acceptation ceux listés au §17 (faits traçables à des preuves vérifiées, pertinence par cible justifiée, `null` si cible absente, idempotence, historique conservé, tests/`tsc`/`build` verts). Ne pas commencer par toutes les entités et tous les services à la fois.

---

## Conclusion

L'architecture proposée est **scientifiquement cohérente sur ses principes directeurs** (séparation des indicateurs, LLM propose / backend vérifie / analyste valide, scores multi-niveaux non fusionnés, CRAAP distinct de la source, Admiralty croisé, criticité P×I réservée aux risques, protocole de mesure sur corpus). Elle est **cohérente avec le métier de veille stratégique** et **compatible avec l'architecture technique existante** (NestJS, Prisma, PostgreSQL, LLM HTTP direct, deux étages validés).

Elle est **réalisable progressivement** sous réserve de :
1. Corriger la formule de score et ajouter les poids par critère (§3.1).
2. Ajouter le filtre `KEEP` dans `AiEnrichmentService` (§3.2).
3. Corriger `WeakSignalService` (historique, typage) (§3.3).
4. Valider les 10 points d'arbitrage (§10) avant de démarrer la Phase A.

**Aucun développement n'est entamé.** J'attends votre validation des orientations et arbitrages avant toute implémentation de la Phase P0/A.
