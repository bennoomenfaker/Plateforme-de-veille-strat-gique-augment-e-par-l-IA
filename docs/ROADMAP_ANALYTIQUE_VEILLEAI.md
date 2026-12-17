# Feuille de route analytique VeilleAI

Date : 2026-12-16
Références : `docs/REVUE_CRITIQUE_PROPOSITION_ARCHITECTURE_ANALYTIQUE.md`, `docs/P0_AUDIT_CODE_REEL.md`, `docs/P0_IMPLEMENTATION_REPORT.md`.

## 1. État du Lot P0

| Point | Statut | Commentaire |
|---|---|---|
| P0.1 Filtre `KEEP` | Fait | `enrichProject` et `enrichPlan` filtrent sur la dernière qualification `KEEP` ; `REVIEW`, `EXCLUDE` et absence de qualification bloqués. Validation humaine de `REVIEW` non disponible (schéma/API) : bloquant métier documenté. |
| P0.2 `WeakSignalService` | Fait | Plus de `deleteMany`, mise à jour par clé métier, historique conservé, `entityType` réel, identifiants d'items réels. |
| P0.3 Déduplication insights | Fait (applicatif) | Clé `(type, titre, description)` par projet ; contrainte unique en base reportée. |
| P0.4 AiCopilot | Fait (partiel) | Contrôle `OrgAccessService` si projet fourni ; validation des sorties LLM ; erreurs HTTP contrôlées. Rendre `projectId` obligatoire reste une décision. |
| P0.5 Alertes | Fait (documentation/lisibilité) | Seuils exportés et indicateurs étiquetés non QCV ; pas de nouveau moteur QCV, comportement conservé. |

Vérifications : tests ciblés 27/27 verts ; suite complète backend 82 suites / 646 tests passés (4 suites et 24 tests ignorés) ; `tsc --noEmit` et `nest build` sans erreur.

## 2. Préparation du Lot 4a (non implémenté)

Objectif : extraire des faits à partir des documents `KEEP`, conserver les preuves exactes, vérifier les citations, évaluer la pertinence par cible, avec idempotence, reprise et isolation multi-projets.

### 2.1 Modèles à créer (migration additive, hors P0)

- **`Fact`** : `id`, `project_id`, `enriched_item_id`, `analysis_version`, `statement`, `actor`, `event_type`, `subject_matter`, `date_or_period`, `figures Json`, `attachment Json`, `limits Json`, `method_version`, `created_at`. Index `(project_id, enriched_item_id)` ; clé d'idempotence `(project_id, enriched_item_id, analysis_version, statement_hash)`.
- **`FactEvidence`** : `fact_id`, `evidence_id`, `project_id`, `role` (`SUPPORT`/`CONTRADICT`/`CONTEXT`), unique `(fact_id, evidence_id)`, FK composites projet.
- **`PertinenceEvaluation`** : `id`, `project_id`, `fact_id`, `level` (`PROJET`/`OBJECTIF`/`AXE`/`HYPOTHESE`/`QUESTION`/`FAIT`), `target_id`, `criteria Json` (notes 0–5 ou `null` + poids + justifications), `score Float?`, `partial Boolean`, `method_version`, `model_used`, `validated`, `created_at`. Unique `(project_id, fact_id, level, target_id, method_version)`.
- **`AnalysisRun`** : `id`, `project_id`, `processed_item_id?`, `method_version`, `prompt_version`, `model_used`, `config_version`, `status`, `started_at`, `finished_at`, `error`, `token_count?`.
- **`AnalysisStep`** : `id`, `run_id`, `project_id`, `step_code`, `status`, `input_json`, `output_json`, `error`, `started_at`, `finished_at`. Unique `(run_id, step_code)`.

### 2.2 Exigences fonctionnelles du Lot 4a

- Extraction de faits uniquement depuis des documents `KEEP`.
- Conservation des preuves textuelles exactes (citation mot pour mot, offsets/paragraphe) ; réutiliser `quote-verification.ts`, `paragraph-index.ts`, `two-stage-schema.ts`.
- Vérification des citations par le backend ; un fait sans citation vérifiée n'est pas persisté.
- Rattachement validé aux identifiants réels du projet (objectif, axe, hypothèse, question) ; identifiant inconnu rejeté.
- Pertinence **par cible** : une ligne par couple (fait, cible) ; pas de somme inter-niveaux.
- Échelle explicite : note `0` = aucun lien après évaluation ; `null` = non évalué / cible absente ; aucune note inventée.
- Chaque note porte une justification ; le backend calcule le score ; si des critères requis manquent : `partial = true` ou score `null`.
- Idempotence : mêmes document + versions = aucun doublon ; nouvelle version = historisation de l'ancienne.
- Reprise : états par étape (`AnalysisStep`), reprise sans écraser une validation humaine.
- Isolation multi-projets : `project_id` partout, FK composites, tests croisés.
- Pour le premier lot : un seul projet pilote ; limiter la migration à `Fact`, `FactEvidence`, `PertinenceEvaluation`, `AnalysisRun`, `AnalysisStep` (et éventuellement `Project.analysis_config`).

### 2.3 Critères d'acceptation du Lot 4a

1. Un document `KEEP` produit des faits traçables à des preuves vérifiées.
2. Chaque évaluation de pertinence porte cible, critère(s), note, justification, preuve, version de méthode.
3. Cible absente ou niveau non renseigné → `null` ; `0` seulement après évaluation ; aucun score inter-niveaux.
4. Relance avec mêmes versions : aucun doublon ; recalcul avec nouvelle version : ancienne conservée.
5. Les preuves et `HypothesisEvaluation` existantes restent inchangées.
6. Tests ciblés, `tsc` et `build` verts.

## 3. Lots suivants (ordre indicatif)

- **4b** : CRAAP contenu + cotation Admiralty (source A–F lue du registre, crédibilité information 1–6 séparée) ; `CraapEvaluation` avec notes nullables.
- **4c** : nouveauté, importance, urgence (indicateurs séparés).
- **4d** : orientations multiples structurées avec preuves.
- **4e** : `StrategicSignal` + `SignalEvidence`, force du signal distinguant corroboration de l'événement et de l'interprétation ; remplacement de `WeakSignal`.
- **4f** : `Risk` (`P × I`, urgence séparée), `Recommendation`, validation humaine.
- **4g** : corpus de référence, double annotation, accord et métriques.
- **4h** : orchestration globale, alertes basées sur conclusion validée, nettoyage legacy.

## 4. Dépendances restantes / décisions en attente

1. **Validation humaine des `REVIEW`** : décider du mécanisme (champ de validation sur `DocumentQualification` ou nouvelle table/route) pour autoriser l'enrichissement après validation.
2. **Contraintes uniques** `Insight` et `WeakSignal` : migration dédiée pour garantir l'idempotence en concurrence.
3. **AiCopilot** : rendre `projectId` obligatoire ou maintenir un contrôle conditionnel.
4. **Seuils et pondérations** : poids par critère/niveau, seuils de pertinence, grille CRAAP, règles de signal, bornes de criticité (hypothèses v1 à valider sur corpus).
5. **Alertes** : choix du moment de bascule vers le QCV et/ou les futurs indicateurs ; politique de configuration par projet.
6. **Périmètre du projet pilote** Lot 4a et nettoyage legacy (`analyseProject` stub, code mort) à autoriser explicitement.
