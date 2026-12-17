# Lot P0 — Rapport d'implémentation

Date : 2026-12-16
Périmètre : corrections P0 de fiabilisation uniquement. Aucune migration Prisma, aucune modification de `.env`/`JWT_SECRET`, aucun commit.

## 1. Corrections réalisées

### P0.1 — Filtre de qualification dans l'enrichissement

- Ajout de `getLatestQualificationDecisions(projectId, processedItemIds)` dans `AiEnrichmentService` : lit la qualification courante (`superseded_by: { none: {} }`) de chaque document, filtrée par `project_id` et `processed_item_id`.
- `enrichProject` ne conserve que les documents dont la dernière qualification est `KEEP`. `REVIEW`, `EXCLUDE` et qualification absente sont bloqués avant tout appel LLM. Le nombre de documents écartés est compté dans `skipped` (et dans le job).
- `enrichPlan` applique le même filtre avant l'appel `enrichItemWithTwoStages`.
- `retryFailed` passe par `enrichProject` : il est donc protégé sans code supplémentaire.
- Aucune validation humaine de `REVIEW` n'existe dans le schéma/API : traité comme bloqué et documenté (voir Audit §3).

### P0.2 — WeakSignalService

- Suppression de `deleteMany` + `createMany` : les signaux existants sont lus, mis à jour par clé `(project_id, entity_type, entity_name)`, et les nouveaux sont créés. Les signaux absents de la passe restent en base. Une relance ne crée pas de doublon.
- `first_seen_at` conserve la date historique si elle est plus ancienne que le recalcul ; `created_at` n'est pas modifié.
- `entityType` provient de la source réelle : `TOPIC` pour `topics`, `ENTITY` pour `entities`. La clé d'agrégation inclut le type pour éviter la fusion de libellés identiques de types différents.
- `allItemIds` (en mémoire) stocke les `processed_item_id` réels (Set), et `mention_count` est le nombre d'items distincts.
- Aucun changement du modèle Prisma.

### P0.3 — Déduplication des insights

- `persistInsights` lit les insights existants du projet (y compris lus ou masqués) et calcule une clé métier `(type, titre, description)`.
- Seuls les insights nouveaux sont écrits via `createMany` ; les doublons de la même passe et les insights déjà présents sont ignorés. Les insights historiques ne sont ni modifiés ni supprimés.
- La clé est isolée par projet (`project_id`).
- Contrainte unique Prisma reportée (aucune migration).

### P0.4 — Sécurisation AiCopilot

- Injection de `OrgAccessService` dans `AiCopilotController`.
- Si la requête fournit `projectId` (ou `project.id` en mode projet), `assertProjectWrite(projectId, userId)` est appelé avant toute génération ; un projet d'une autre organisation ou sans droit renvoie `403`.
- Les endpoints ne lisaient déjà aucune donnée projet en base ; le contrôle s'applique aux identifiants fournis.
- Validation des sorties LLM :
  - `validateLlmObject` exige un objet JSON non nul et non tableau, sinon `502 BadGatewayException('Réponse invalide du LLM')`.
  - `suggest` : `options` doit être un tableau de chaînes, ou `raw` une chaîne ; sinon erreur contrôlée.
  - `refine` : `hypotheses_corrigees` et `questions_corrigees` doivent être des tableaux de chaînes (champ absent → tableau vide) ; sinon erreur contrôlée.
  - `project` : mode limité à `generate`, `correct`, `chat` (`400` sinon) ; en mode `generate`, `project_name` non vide requis (`502` sinon).
  - Les erreurs du fournisseur LLM deviennent `502 Service IA momentanément indisponible` sans fuite de détails ni de sortie brute.
- Frontend : `DashboardPage` transmet `effectiveProjectId` à `suggest`, `ProjectCopilot` transmet `projectId: project?.id`.

### P0.5 — Clarification des alertes

- Ajout et export de `ALERT_THRESHOLDS` (`HIGH_SCORE: 0.8`, `RELEVANT_SUPPORTED: 0.6`) et `ALERT_INDICATORS` avec commentaire explicite : ces règles n'utilisent pas le QCV.
- Les messages d'alerte indiquent l'indicateur utilisé et précisent « non QCV » ; les clés d'idempotence existantes (`high_score:`, `contradicted:`, `relevant:`) sont conservées.
- Comportement fonctionnel inchangé : mêmes seuils, mêmes conditions, mêmes clés, même email pour le score élevé.

## 2. Fichiers modifiés

Code backend :
- `backend/src/ai-enrichment/ai-enrichment.service.ts`
- `backend/src/insight-engine/weak-signal.service.ts`
- `backend/src/insight-engine/insight-generator.service.ts`
- `backend/src/ai-copilot/ai-copilot.controller.ts`
- `backend/src/alertes/alertes.service.ts`

Tests :
- `backend/src/ai-enrichment/ai-enrichment.two-stage.spec.ts` (mock de qualification `KEEP` ajouté au harness)
- `backend/src/ai-enrichment/ai-enrichment.p0.spec.ts` (nouveau)
- `backend/src/insight-engine/weak-signal.service.spec.ts` (nouveau)
- `backend/src/insight-engine/insight-generator.service.spec.ts` (nouveau)
- `backend/src/ai-copilot/ai-copilot.p0.spec.ts` (nouveau)
- `backend/src/alertes/alertes.service.spec.ts` (nouveau)

Frontend :
- `frontend/src/services/api.ts`
- `frontend/src/pages/dashboard/DashboardPage.tsx`
- `frontend/src/components/ai/ProjectCopilot.tsx`

## 3. Choix techniques

- **Filtre de qualification en mémoire après la requête** : la relation `DocumentQualification` est append-only avec historique (`supersedes_id`/`superseded_by`). Lire les lignes courantes (`superseded_by: { none: {} }`) et retenir la plus récente par `evaluated_at` évite un faux positif avec une ancienne décision `KEEP` remplacée par `EXCLUDE`.
- **Pas de nouvelle table ni de champ** : aucune migration.
- **Mise à jour par clé métier pour WeakSignal** : le schéma n'a pas de contrainte unique composite ; le code regroupe les lignes existantes et met à jour la plus récente. Les doublons historiques éventuels ne sont pas supprimés.
- **Déduplication applicative des insights** : lecture des clés existantes puis filtrage avant `createMany`. Simple, sans migration, idempotent en exécution séquentielle.
- **Validation AiCopilot** : erreurs HTTP explicites (`400`, `403`, `502`) au lieu d'objets d'erreur à HTTP 200. Les contrôleurs renvoient désormais des exceptions NestJS contrôlées.
- **Alertes** : constantes exportées + messages enrichis, sans changer les seuils ni la logique de création.

## 4. Tests effectués et résultats

Tests ciblés P0 et non-régression enrichissement :

```
npx jest src/ai-enrichment/ai-enrichment.p0.spec.ts src/ai-enrichment/ai-enrichment.two-stage.spec.ts \
  src/insight-engine/weak-signal.service.spec.ts src/insight-engine/insight-generator.service.spec.ts \
  src/ai-copilot/ai-copilot.p0.spec.ts src/alertes/alertes.service.spec.ts --runInBand
```
Résultat : **6 suites passées, 27 tests passés, 0 échec**.

Suite complète backend :

```
npx jest --runInBand
```
Résultat : **82 suites passées, 4 suites ignorées sur 86 ; 646 tests passés, 24 ignorés sur 670 ; 0 échec**.

Couverture des cas obligatoires :
- Document `KEEP` autorisé : test P0.1, LLM appelé, `total: 1`.
- `REVIEW` non validé interdit : test P0.1, aucun appel LLM.
- `EXCLUDE` interdit : test P0.1, aucun appel LLM.
- Qualification absente interdite : test P0.1.
- Historique `WeakSignal` conservé : test P0.2, `deleteMany` non appelé, ancien signal non supprimé.
- `allItemIds` / identifiants réels et vrais types : tests P0.2 (`mentionCount` = 2 documents distincts, `TOPIC`/`ENTITY` corrects).
- Relance `InsightGenerator` sans doublon : tests P0.3.
- AiCopilot autre organisation refusé : tests P0.4 (`ForbiddenException`).
- AiCopilot réponse LLM invalide : tests P0.4 (`BadGatewayException`).
- Alertes : tests P0.5 (constantes de seuils, libellés d'indicateurs, clés conservées).

## 5. Vérifications TypeScript, build

- `npx tsc --noEmit` : aucune sortie d'erreur.
- `npm run build` : `nest build` terminé sans erreur.

## 6. Problèmes restants

- `REVIEW` ne peut pas être validé puis enrichi : aucune validation humaine n'existe dans le schéma/API. Blocage documenté.
- Déduplication `Insight` et `WeakSignal` non garantie en concurrence (pas de contrainte unique en base).
- Le message d'erreur de `refine` change : les échecs renvoient maintenant `502` au lieu d'un objet vide à `200`. Le frontend `RefineButton` ignore les erreurs dans un `catch` silencieux ; `SuggestionPanel` et `ProjectCopilot` affichent le message d'erreur.
- Les endpoints `suggest`/`refine` ne vérifient l'accès projet que si `projectId` est fourni. Les appels sans projet ne lisent aucune donnée projet.
- Les alertes ne sont pas encore basées sur le QCV ni configurables par projet.

## 7. Modifications reportées

- Migration additive pour `Fact`, `FactEvidence`, `PertinenceEvaluation`, `AnalysisRun`, `AnalysisStep` (Lot 4a).
- Contrainte unique Prisma sur `Insight` (clé métier) et `WeakSignal` (projet + type + nom).
- Champ/endpoint de validation humaine des `DocumentQualification` `REVIEW` (décision métier requise).
- Configuration projet des seuils d'alerte et bascule vers les indicateurs validés (Lot 4+).
- Rendre `projectId` obligatoire pour AiCopilot si le métier le décide.
