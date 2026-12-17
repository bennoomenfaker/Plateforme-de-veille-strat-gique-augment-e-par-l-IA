# Plan d'implémentation — Lot 4a-2 : évaluation CRAAP du contenu

> Date : 2026-12-17
> Statut : plan uniquement. **Ne pas commencer le développement avant validation explicite.** Aucune migration ni modification applicative lors de cet audit.
> Complexités : S = petit, M = moyen, L = grand. Les estimations sont indicatives.

---

## 1. Prérequis bloquants

| # | Prérequis | Responsable | Statut |
|---:|---|---|---|
| P1 | Valider les arbitrages métier A1–A8 de `docs/CADRAGE_FONCTIONNEL_LOT_4A_2.md` §8 (pertinence, score global, poids, LLM par défaut, validation obligatoire) | Décideur métier | À faire |
| P2 | Autoriser une migration additive Prisma | Utilisateur | À faire |
| P3 | Confirmer si un fournisseur LLM est disponible pour tester la proposition ; sinon valider un périmètre déterministe seul | Utilisateur | À faire |
| P4 | Confirmer le périmètre UI (panneau dans pages existantes ou page dédiée) | Utilisateur | À faire |

Tant que P1 et P2 ne sont pas validés, aucune étape 4a-2.2+ ne démarre.

---

## 2. Découpage en sous-tâches

### 4a-2.1 — Arbitrages fonctionnels et spécification de détail (S)

- **Dépend de** : aucune.
- **Contenu** : figer les réponses à A1–A8, la liste exacte des champs de configuration, la politique de validation, le mode de déclenchement (explicite ou post-enrichissement).
- **Livrable** : mise à jour de `docs/CADRAGE_FONCTIONNEL_LOT_4A_2.md` ou décision écrite.
- **Critère de sortie** : aucun point métier bloquant ouvert.

### 4a-2.2 — Domaine pur CRAAP et tests unitaires (M)

- **Dépend de** : 4a-2.1.
- **Fichiers proposés** :
  - `backend/src/craap/craap.types.ts`
  - `backend/src/craap/craap-config.ts`
  - `backend/src/craap/craap-features.ts`
  - `backend/src/craap/craap-scoring.ts`
  - `backend/src/craap/craap-schema.ts`
  - `backend/src/craap/craap-anchors.ts`
  - `backend/src/craap/__tests__/*.spec.ts`
- **À faire** :
  - types critères/ancrages/évaluation ;
  - extraction déterministe : âge de publication (dates réelles uniquement), qualité de contenu, publicité, quasi-doublon, disponibilité de la pertinence de qualification ;
  - scoring avec `null`/couverture, poids configurables, absence de score si config incomplète ;
  - validation de config (bornes, types, clés inconnues, messages explicites, conservation des clés inconnues) ;
  - validation stricte des sorties LLM et vérification exacte des ancrages avec `quote-verification.ts` / `paragraph-index.ts` ;
  - aucune I/O, aucun appel LLM dans ces modules.
- **Tests** :
  - contenu récent / ancien / date absente ;
  - contenu pertinent / non pertinent ;
  - auteur identifié / inconnu ;
  - références présentes / absentes ;
  - publicité / informatif ;
  - document incomplet / `content_quality` non `OK` ;
  - score hors bornes, type invalide, JSON incomplet, citation introuvable, ancrage sans citation ;
  - critères `null` non transformés en 0, couverture et score global, config invalide / valide, deux projets avec configs différentes ;
  - `LECTEUR` non applicable au domaine pur.
- **Critère de sortie** : suites unitaires vertes ; aucun accès Prisma/réseau.

### 4a-2.3 — Migration additive et configuration projet (S/M)

- **Dépend de** : P2 + 4a-2.1 + 4a-2.2.
- **Fichiers concernés** :
  - `backend/prisma/schema.prisma`
  - nouvelle migration additive (nom proposé `..._add_craap_evaluation`)
  - `backend/src/craap/craap-config.ts` (raccordement au stockage)
  - `backend/src/qualification/configuration/project-configuration.service.ts` ou service CRAAP dédié (selon choix d'emplacement des routes config)
  - `backend/src/craap/dto/craap-settings.dto.ts`
- **À faire** :
  - ajouter enums/tables `CraapEvaluation`, `CraapCriterionAssessment`, `CraapEvaluationReview` (option B recommandée) ;
  - ajouter `Project.craap_config Json?` et `craap_config_version` ;
  - relations additives et index/contraintes d'unicité ;
  - aucun backfill, aucune donnée modifiée ;
  - protéger l'append-only si retenu (trigger PostgreSQL ou droits) ;
  - prévoir rollback/nettoyage uniquement si la migration est additive et validée sur copie.
- **Tests** : migration sur copie locale ; contraintes composite projet/document ; unicité `(project_id, processed_item_id, version)` ; absence d'évaluation = pas de ligne ; aucune régression Prisma/génération client.
- **Critère de sortie** : migration appliquée sur copie locale de test uniquement après accord ; aucun impact sur les tables existantes.

### 4a-2.4 — Service de persistance, historique et permissions (M/L)

- **Dépend de** : 4a-2.3.
- **Fichiers concernés** :
  - `backend/src/craap/craap.service.ts`
  - `backend/src/craap/craap.module.ts`
  - `backend/src/app.module.ts` (enregistrement du module)
  - tests `backend/src/craap/__tests__/*.spec.ts` et tests d'intégration locale.
- **À faire** :
  - créer une évaluation déterministe (source `RULE`) et lire l'historique ;
  - création de nouvelle version lors d'une réévaluation, sans écraser l'ancienne ;
  - calcul du `input_hash` et réutilisation si inchangé (sauf `force`) ;
  - revue analyste append-only : `VALIDATED`, `CORRECTED` (nouvelle évaluation `ANALYST`), `REJECTED` ;
  - garantir que la dernière validation analyste reste effective face à une nouvelle proposition ;
  - lecture de l'évaluation effective + proposition plus récente non validée ;
  - isolation multi-projets par `project_id` et FK composite ;
  - aucune suppression, aucun `UPDATE` d'une évaluation/revue.
- **Tests** :
  - document sans évaluation ;
  - deux évaluations successives : versions 1 et 2 conservées ;
  - validation puis nouvelle proposition : validation toujours lisible et prioritaire ;
  - correction analyste : nouvelle évaluation + revue `CORRECTED` ;
  - rejet analyste conservé ;
  - document d'un autre projet refusé ;
  - permissions : `PROPRIETAIRE`/`MANAGER`/`EQUIPE_VEILLE` OK, `LECTEUR` 403 en écriture, non-membre 403/404 ;
  - absence de régression sur `DocumentQualification` et `Evidence`.
- **Critère de sortie** : toutes les évaluations et décisions sont traçables, immuables et isolées par projet.

### 4a-2.5 — API HTTP et DTO (M)

- **Dépend de** : 4a-2.4.
- **Fichiers concernés** :
  - `backend/src/craap/craap.controller.ts`
  - `backend/src/craap/dto/*.ts`
  - tests HTTP (`backend/src/craap/__tests__/craap.http.spec.ts` proposé).
- **Routes** (voir `docs/PROPOSITION_TECHNIQUE_LOT_4A_2.md` §6) :
  - `GET/PATCH /projects/:projectId/craap-config` ;
  - `GET /projects/:projectId/craap-evaluations` ;
  - `GET /projects/:projectId/processed-items/:processedItemId/craap-evaluations` ;
  - `POST /projects/:projectId/processed-items/:processedItemId/craap-evaluate` ;
  - `GET /projects/:projectId/craap-evaluations/:evaluationId` ;
  - `POST /projects/:projectId/craap-evaluations/:evaluationId/reviews`.
- **À faire** :
  - `OrgAccessService.assertProjectRead`/`assertProjectWrite` partout ;
  - DTO avec `@Allow()` et `ValidationPipe` global pour refuser les clés inconnues ;
  - messages d'erreur explicites ; codes 400/403/404 conformes à l'existant ;
  - pas d'exposition de secrets ni de sorties LLM non validées.
- **Tests** : HTTP verts ; LECTEUR lecture seule ; non-membre refusé ; config invalide refusée ; corps vide/type invalide ; document inexistant ou hors projet.

### 4a-2.6 — Proposition LLM optionnelle et non bloquante (L)

- **Dépend de** : 4a-2.5 + P3.
- **Fichiers concernés** :
  - `backend/src/craap/craap-llm.service.ts` (ou méthode dédiée) ;
  - `backend/src/craap/prompt-templates/craap.prompt.ts` (proposé, versionné) ;
  - `backend/src/craap/craap-schema.ts` et `craap-anchors.ts` ;
  - éventuelle intégration dans `backend/src/ai-enrichment/ai-enrichment.service.ts` **derrière configuration et `try/catch` non bloquant**.
- **À faire** :
  - prompt CRAAP dédié, une seule demande par document/version si `llm_enabled` ;
  - transmission du contenu utile, titre, dates, URL, source ; jamais de données inter-projets ;
  - validation stricte + ancrages exacts vérifiés ;
  - ne jamais demander de score global au LLM ;
  - ne persister aucune évaluation LLM si indisponible/timeout/JSON invalide/ancrage introuvable ;
  - journaliser l'erreur côté serveur ; conserver l'évaluation déterministe ;
  - réutilisation via `input_hash` ; pas d'appel pendant la lecture GET ;
  - version de prompt et modèle enregistrés.
- **Tests (LLM mocké exclusivement, aucun appel réel)** :
  - réponse valide complète ;
  - critère manquant accepté à `null` ;
  - score hors bornes / type invalide refusé ;
  - citation inventée rejetée ;
  - `evidence_sufficient`/JSON vide/incomplet ;
  - timeout/erreur fournisseur : enrichissement non échoué, aucune note inventée ;
  - LLM désactivé : aucun appel ;
  - `input_hash` identique : aucun nouvel appel, sauf `force` ;
  - non-régression des tests `ai-enrichment.two-stage.spec.ts` et `ai-enrichment.reassignment.spec.ts`.

### 4a-2.7 — Frontend : affichage, configuration et actions analyste (M)

- **Dépend de** : 4a-2.5 (et 4a-2.6 si LLM activé).
- **Fichiers proposés / existants** :
  - `frontend/src/components/CraapEvaluationPanel.tsx` (nouveau) ;
  - `frontend/src/services/api.ts` (ajout `craapService`) ;
  - `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx` ;
  - `frontend/src/pages/projects/ProjectProcessedItemsPage.tsx` ;
  - `frontend/src/pages/projects/ProjectSourceReliabilityPage.tsx` (rappel de séparation) ;
  - `frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` ou nouvelle page de config CRAAP.
- **À faire** :
  - panneau par document/preuve : 5 critères, score/`Non évalué`, justification, ancrages, limites, couverture, source, version ;
  - actions Valider / Corriger / Rejeter / Réévaluer avec messages de succès et d'erreur ;
  - affichage distinct de la fiabilité source, de la pertinence, du QCV et de la confiance LLM ;
  - formulaire config avec bornes, erreurs backend lisibles, gestion 403/404 et bouton Réessayer ;
  - état de chargement et absence d'action pour `LECTEUR` si rôle disponible ;
  - ne pas recalculer à l'affichage.
- **Vérifications** : `cd frontend && npm run build` ; campagne navigateur documentée (aucun runner frontend) couvrant les cas de `docs/CADRAGE_FONCTIONNEL_LOT_4A_2.md` §9.

### 4a-2.8 — Non-régression, documentation et clôture (S/M)

- **Dépend de** : 4a-2.2 à 4a-2.7.
- **À faire** :
  - lancer les suites backend ciblées puis la suite complète ;
  - vérifier typage backend et build frontend ;
  - rédiger `docs/IMPLEMENTATION_LOT_4A_2.md`, `docs/TESTS_LOT_4A_2.md` et un rapport de validation navigateur ;
  - documenter les limites (auteur absent, date de mise à jour absente, LLM indisponible, pas de corroboration inter-documents en 4a-2).
- **Critère de sortie** : toutes les suites passent, aucun fichier hors périmètre, aucun commit/push sans demande.

---

## 3. Ordre, dépendances et complexité

```
4a-2.1 Arbitrages (S)
   ├──> 4a-2.2 Domaine pur (M) ──> 4a-2.3 Migration + config (S/M, après P2)
   │                                      └──> 4a-2.4 Service + permissions (M/L)
   │                                                ├──> 4a-2.5 API (M) ──> 4a-2.7 Frontend (M)
   │                                                └──> 4a-2.6 LLM optionnel (L, après P3)
   └──────────────────────────────────────────────────────────────────────> 4a-2.8 Non-régression (S/M)
```

| Sous-tâche | Complexité | Blocage principal |
|---|---:|---|
| 4a-2.1 Arbitrages | S | décideur métier |
| 4a-2.2 Domaine pur | M | aucune (démarrable après arbitrages) |
| 4a-2.3 Migration/config | S/M | autorisation migration |
| 4a-2.4 Persistance/permissions | M/L | migration |
| 4a-2.5 API | M | service |
| 4a-2.6 LLM optionnel | L | fournisseur disponible pour tests réels ; tests mockés possibles avant |
| 4a-2.7 Frontend | M | API |
| 4a-2.8 Non-régression | S/M | tout le reste |

---

## 4. Stratégie de tests détaillée

### 4.1 Tests unitaires (sans base ni réseau)

- **Currency** : date récente, date ancienne, date absente, date invalide, date future ou incohérente, fenêtres projet.
- **Relevance** : qualification existante reprise, absence de qualification = `null`, deux projets avec seuils différents.
- **Authority** : auteur explicite ancré, organisme ancré, auteur inconnu = `UNKNOWN`, mention inventée rejetée.
- **Accuracy** : présence de chiffres/dates/références, citation vérifiée/localisée, citation introuvable rejetée, document incomplet, document contradictoire interne.
- **Purpose** : publicité détectée, contenu informatif, opinion, promotion, `UNKNOWN`, tonalité ≠ intention.
- **Scoring** : `null` exclu, couverture, score global absent si couverture insuffisante, poids invalides refusés, bornes.
- **Config** : défauts, patch valide/invalide, clés inconnues, conservation des clés existantes, bornes.

### 4.2 Tests LLM (mock uniquement)

- réponse structurée valide ;
- réponse incomplète avec critères `null` ;
- borne dépassée / type incorrect / JSON non parsable ;
- citation ou ancrage introuvable ;
- erreur/timeout fournisseur : aucune évaluation LLM inventée, enrichissement non bloqué ;
- vérification qu'aucun appel n'a lieu à l'affichage, ni si `llm_enabled=false`, ni si `input_hash` est identique ;
- absence de fuite de données d'un autre projet dans le prompt (mock inspecté).

### 4.3 Tests persistance/intégration

- création version 1, réévaluation version 2, conservation de la version 1 ;
- validation analyste non écrasée par une nouvelle proposition ;
- correction analyste crée une nouvelle évaluation `ANALYST` et une revue `CORRECTED` ;
- rejet append-only ;
- contraintes d'unicité et FK composite projet/document ;
- documents existants sans évaluation = lecture `NON EVALUEE` ;
- aucune suppression de ligne.

### 4.4 Tests permissions/API

- `PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE` : lecture + écriture ;
- `LECTEUR` : lecture autorisée, écriture 403 ;
- non-membre : 403/404 ;
- lecture d'une évaluation d'un autre projet refusée ;
- config invalide : 400 avec message explicite, aucune écriture ;
- corps inconnu refusé par `ValidationPipe`.

### 4.5 Non-régression

- `qcv-status.spec.ts`, `qcv-config.spec.ts`, `qualification-settings.service.spec.ts` ;
- `evidence.service.spec.ts` (provenance/localisation inchangées) ;
- `ai-enrichment.two-stage.spec.ts`, `ai-enrichment.reassignment.spec.ts`, `ai-enrichment.p0.spec.ts` ;
- `tagging.integration.spec.ts`, `project-configuration.http.spec.ts` ;
- suite backend complète : objectif zéro régression par rapport au dernier bilan 4a-1 (86 suites, 702 tests passés).

### 4.6 Frontend

- `npm run build` (`tsc -b && vite build`).
- Vérification navigateur manuelle/documentée :
  - document récent/ancien, pertinent/non pertinent ;
  - auteur identifié/inconnu ;
  - contenu avec/sans références ;
  - contenu promotionnel/informatif ;
  - document incomplet ;
  - erreur/indisponibilité LLM ;
  - `LECTEUR` lecture seule ; non-membre ;
  - séparation visuelle CRAAP / fiabilité source / QCV / confiance LLM ;
  - persistance et historique après rechargement.

### 4.7 Jeu de données de test

- Créer un jeu synthétique local isolé, ou réutiliser les identifiants synthétiques 4a-1 déjà présents **sans modifier** les données de test existantes non autorisées à être touchées. Toute nouvelle donnée doit être identifiable et ne jamais réutiliser un projet d'un autre utilisateur. Aucun nettoyage sans confirmation explicite.

---

## 5. Critères d'acceptation

| # | Critère | Vérification |
|---:|---|---|
| 1 | Un document peut recevoir plusieurs évaluations CRAAP versionnées | tests persistance |
| 2 | Chaque critère expose score ou `NON EVALUE`, justification, ancrages/limites | tests unitaires + UI |
| 3 | Une citation non vérifiée n'entre jamais dans une justification | tests ancrages |
| 4 | La fiabilité source n'est jamais fusionnée dans CRAAP | test de séparation + revue UI |
| 5 | Le QCV et `Evidence.weight` sont inchangés | tests de non-régression QCV/enrichissement |
| 6 | Une validation analyste n'est jamais écrasée par une proposition IA | test de version + revue |
| 7 | Les permissions backend sont respectées | tests HTTP rôles/non-membre |
| 8 | Aucun recalcul à l'affichage ; `input_hash` évite les appels inutiles | tests service/LLM mocké |
| 9 | L'indisponibilité LLM ne produit aucune note inventée | test erreur fournisseur |
| 10 | La migration est additive et sans perte | revue migration + test sur copie |
| 11 | Build frontend et suites backend complètes réussis | commandes de validation |
| 12 | Aucun appel LLM réel pendant l'audit 4a-2 | absence d'exécution de prompt |

---

## 6. Risques d'implémentation et mitigations

| Risque | Impact | Mitigation |
|---|---|---|
| Modification involontaire du QCV | Régression conclusions | Interdire toute modification de `qcv-status.ts` / `Evidence.weight` dans 4a-2 ; tests ciblés |
| Couplage de l'enrichissement à l'échec CRAAP | Perte d'enrichissements valides | Appel CRAAP dans un `try/catch` non bloquant ou déclenchement séparé |
| Explosion d'appels LLM | Coût/latence | `llm_enabled=false` par défaut ; `input_hash` ; pas de recalcul au GET ; limite par lot |
| Données absentes mal notées | Injustice méthodologique | `null`/`UNKNOWN` + couverture + limites |
| Confusion UI avec la fiabilité source | Mauvaise décision | Libellés et sections séparés ; note d'aide |
| Migration bloquante | Arrêt local | Migration additive testée sur copie ; aucune suppression ; autorisation préalable |
| Pas de runner frontend | Régressions UI | Build + campagne navigateur documentée à chaque étape UI |
| Fournisseurs LLM indisponibles | Partie sémantique non vérifiable | Livrer d'abord la partie déterministe ; tests LLM mockés ; ne pas déclarer LLM validé sans essai réel |
| Double implémentation de la pertinence | Incohérence | Choisir A1 avant tout code ; réutiliser `DocumentQualification` |

---

## 7. Ce qui ne doit pas être fait

- Ne pas commencer le développement avant validation explicite des arbitrages et de la migration.
- Ne pas modifier la formule QCV, les poids de `Evidence` ou les seuils QCV.
- Ne pas modifier le registre de source ou fusionner sa note A–E dans CRAAP.
- Ne pas appeler de LLM réel pendant la phase d'audit.
- Ne pas créer de migration pendant la phase d'audit.
- Ne pas présenter `confidence_score` LLM comme score CRAAP ou comme preuve.
- Ne pas supprimer d'évaluation ou de décision humaine.
- Ne pas modifier les données de test existantes.
- Ne pas effectuer de commit, push, déploiement ou accès production.
