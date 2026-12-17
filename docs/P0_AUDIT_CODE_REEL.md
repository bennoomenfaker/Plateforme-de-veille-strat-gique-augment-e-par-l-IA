# Lot P0 — Audit du code réel

Date : 2026-12-16
Périmètre : lecture statique du code backend, du schéma Prisma et des tests existants. Aucune migration, aucune base interrogée, aucun déploiement.

## 1. Synthèse

Les cinq problèmes signalés dans la revue critique sont **confirmés** dans le code réel. Deux points nécessitent un arbitrage ou une évolution de schéma et ne peuvent pas être traités complètement dans le Lot P0 sans migration.

## 2. Problèmes confirmés

| Réf. | Problème | Preuve dans le code réel | Statut |
|---|---|---|---|
| P0.1 | `enrichProject` ne filtre pas sur la qualification | `backend/src/ai-enrichment/ai-enrichment.service.ts` : la requête `processedItem.findMany` sélectionne tous les documents du projet, sans jointure ni condition sur `DocumentQualification`. | Confirmé |
| P0.1 bis | `enrichPlan` est un second chemin d'enrichissement sans filtre | `enrichPlan` parcourt tous les `raw_item` du plan et appelle `enrichItemWithTwoStages` sans vérifier la qualification. | Confirmé |
| P0.1 ter | `retryFailed` relance via `enrichProject` | `retryFailed` appelle `enrichProject(projectId, true, ...)` : il hérite du filtre une fois celui-ci ajouté. | Confirmé |
| P0.2 | `WeakSignalService` supprime l'historique | `persistWeakSignals` exécute `weakSignal.deleteMany({ where: { project_id } })` puis `createMany`. | Confirmé |
| P0.2 | `entityType` forcé | Le type est déduit de `allItemIds.length > 0` (`TOPIC` sinon `ENTITY`) au lieu de la source réelle (`topics` ou `entities`). | Confirmé |
| P0.2 | `allItemIds` contient des timestamps | `d.allItemIds.push(enrichedAt.toISOString())` stocke des dates ISO au lieu des `processed_item_id`. | Confirmé |
| P0.3 | Insights dupliqués | `InsightGeneratorService.persistInsights` fait `insight.createMany` sans lire ni filtrer les insights existants. | Confirmé |
| P0.4 | AiCopilot sans contrôle d'accès projet/organisation | `AiCopilotController` a `JwtAuthGuard` mais aucune injection ni appel de `OrgAccessService`. Aucun endpoint ne reçoit de projet. | Confirmé |
| P0.4 | Sorties LLM non validées | `parseJsonResponse` retourne `any` ou `null` ; `suggest` et `project` renvoient la sortie brute sans schéma ; `refine` retourne `parsed?.champ || []` sans vérifier le type. | Confirmé |
| P0.5 | Indicateurs d'alerte non QCV | `AlertesService.checkProjectAlerts` utilise `EnrichedItem.relevance_score` (score documentaire unique) et `EnrichedItem.hypothesis_impact` (jugement LLM par document), pas `HypothesisEvaluation` (QCV). | Confirmé |
| P0.5 | Seuils en dur | `0.8` et `0.6` sont écrits dans le service, sans configuration projet. | Confirmé |

## 3. Problèmes non reproduits ou partiellement confirmés

| Réf. | Constat | Détail |
|---|---|---|
| P0.1 | Validation humaine d'un document `REVIEW` | **Non disponible dans le schéma et l'API actuels.** `DocumentQualification` ne contient aucun champ de validation humaine (`validated_by`, `validated_at`, `override`). Les routes de qualification sont en lecture + `qualify` (append-only, décision calculée par le moteur). Il est donc impossible d'enregistrer une validation humaine d'un `REVIEW` sans décision métier et évolution de schéma. Comportement P0 retenu : seuls les `KEEP` sont enrichis ; `REVIEW` reste bloqué. |
| P0.4 | Endpoints AiCopilot liés à un projet | Les trois routes (`suggest`, `refine`, `project`) ne lisent aucune donnée projet en base : elles reçoivent un texte ou un objet fourni par le client. Il n'y avait donc pas de fuite directe inter-projets via une lecture serveur, mais aucun contrôle n'existait si un identifiant de projet était fourni. |
| P0.2 | Champ `allItemIds` en base | Le modèle `WeakSignal` ne stocke pas `allItemIds` : seule la liste en mémoire et `mention_count` en dérivent. La correction porte sur la liste en mémoire et le comptage. |
| P0.3 | Contrainte unique en base | Aucune contrainte unique n'existe sur `Insight` (hors clé primaire). La déduplication P0 est applicative ; une contrainte unique Prisma est reportée. |
| P0.2 | Contrainte unique en base | Aucune contrainte unique n'existe sur `(project_id, entity_name, entity_type)` pour `WeakSignal` ; la mise à jour par clé métier est applicative. |

## 4. Fichiers concernés

- `backend/src/ai-enrichment/ai-enrichment.service.ts`
- `backend/src/ai-enrichment/ai-enrichment.controller.ts` (déjà protégé par `OrgAccessService`)
- `backend/src/insight-engine/weak-signal.service.ts`
- `backend/src/insight-engine/insight-generator.service.ts`
- `backend/src/ai-copilot/ai-copilot.controller.ts`
- `backend/src/ai-copilot/ai-copilot.module.ts`
- `backend/src/alertes/alertes.service.ts`
- `frontend/src/services/api.ts`, `frontend/src/pages/dashboard/DashboardPage.tsx`, `frontend/src/components/ai/ProjectCopilot.tsx`
- Schéma Prisma consulté : `backend/prisma/schema.prisma` (aucune modification)

## 5. Tests existants identifiés

- `backend/src/ai-enrichment/ai-enrichment.two-stage.spec.ts` (8 tests de la chaîne à deux étages)
- `backend/src/ai-enrichment/ai-enrichment.evidence.spec.ts`, `two-stage-flow.spec.ts`, `factual-extraction.spec.ts`, `strategic-analysis.spec.ts`, `enrichment-schema.spec.ts`, `qcv-status.spec.ts`, `project-context.service.spec.ts`
- `backend/src/insight-engine/hypothesis-insight.service.spec.ts`
- Aucun test dédié n'existait pour `WeakSignalService`, `InsightGeneratorService`, `AiCopilotController` ni `AlertesService`.

## 6. Risques techniques

1. **`REVIEW` bloqué sans voie de validation** : des documents utiles restent hors enrichissement tant qu'un mécanisme de validation humaine n'existe pas. Décision métier et évolution de schéma requises.
2. **Déduplication applicative non atomique** : deux exécutions concurrentes peuvent créer des doublons (insights, signaux) en l'absence de contrainte unique en base.
3. **Changement de comportement attendu** : des documents auparavant enrichis sans qualification ne le seront plus. Les tests existants qui mockaient `processedItem.findMany` sans qualification ont été adaptés pour fournir une qualification `KEEP`.
4. **AiCopilot** : le contrôle d'accès n'est effectué que si un `projectId` est fourni (ou `project.id` en mode projet). Les endpoints ne lisent aucune donnée projet ; rendre `projectId` obligatoire casserait les usages de génération sans projet existant.
5. **Alertes** : les messages ont été clarifiés (indicateurs non QCV) mais les seuils restent en dur et les alertes ne s'appuient toujours pas sur le QCV ; c'est volontaire dans P0 (pas de nouveau moteur QCV).
