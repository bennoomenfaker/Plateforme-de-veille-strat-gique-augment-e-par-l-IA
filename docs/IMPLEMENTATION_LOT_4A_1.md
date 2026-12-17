# Implémentation — Sous-lot 4a-1

Date : 2026-12-17

Ce document décrit l'implémentation locale du sous-lot **4a-1** du pipeline analytique. Aucune migration de schéma n'a été générée ni appliquée. Aucun commit, push, déploiement, appel LLM ou changement de `.env` n'a été effectué.

---

## 1. Synthèse des fonctionnalités

| Fonctionnalité | Statut | Détail |
|---|---|---|
| Configuration QCV exposée et modifiable | **Terminé** | `GET/PATCH /projects/:id/qcv-config`, validation explicite, défauts historiques conservés. |
| Paramètres de qualification exposés | **Terminé** | `GET/PATCH /projects/:id/qualification-config/settings`, résumé existant inchangé. |
| Contrôle d'accès par projet | **Terminé** | `OrgAccessService` sur toutes les nouvelles routes (lecture/écriture). |
| Journalisation append-only des configurations | **Bloqué (en attente d'autorisation)** | Proposition de migration additive fournie au §5. Aucune table ni migration créée. |
| Étiquetage manuel côté frontend | **Terminé (non testé visuellement)** | Panneau d'étiquettes sur chaque preuve : définitions, ajout, validation, retrait. |
| Provenance et localisation des preuves | **Terminé** | Champs ajoutés à la sérialisation API et affichés dans l'interface. |
| Recalcul E7 des deux hypothèses | **Partiel / encadré** | Recalcul effectif lorsqu'une réaffectation réelle est détectée dans `saveEnrichment()`. Aucune route dédiée de réaffectation n'existe dans l'API actuelle (voir §4). |
| Libellés confiance LLM vs QCV | **Terminé (non testé visuellement)** | Libellés clarifiés dans la page d'enrichissement. |
| Tests backend | **Terminé** | Suite complète : 86 suites passées, 4 ignorées ; 702 tests passés, 24 ignorés. |
| Tests frontend | **Non applicable** | Pas de runner de tests configuré dans le frontend ; vérification par `npm run build` (`tsc -b && vite build`) réussie. |
| Validation visuelle navigateur | **Non testée** | Aucune capture ni parcours navigateur effectué dans cette session. |

---

## 2. Configuration QCV

### 2.1 Module partagé

Création de `backend/src/common/qcv-config.ts` :

- type `QcvConfig` complet : `minIndependent`, `allowSingleOfficial`, `officialMinGrade`, `minRelevance`, `minExploitable`, `thresholds.{supported, partiallySupported, contradicted}` ;
- défauts historiques inchangés :
  - `minIndependent = QCV_MIN_INDEPENDENT || 3`
  - `allowSingleOfficial = true`
  - `officialMinGrade = 'A'`
  - `minRelevance = QCV_MIN_RELEVANCE || 0.5`
  - `minExploitable = 1`
  - `supported = 0.4`, `partiallySupported = 0.1`, `contradicted = -0.4`
- normalisation tolérante des données stockées (snake_case et camelCase) ;
- validation stricte d'un patch avec messages explicites ;
- forme canonique stockée en snake_case dans `Project.qcv_config` ;
- conservation des clés inconnues du JSON existant.

### 2.2 Bornes et cohérence

- `minIndependent` : entier de 1 à 20.
- `minExploitable` : entier de 1 à 100.
- `minRelevance` : nombre strictement supérieur à 0 et inférieur ou égal à 1.
- `allowSingleOfficial` : booléen strict.
- `officialMinGrade` : `'A'` ou `'B'`.
- `thresholds.supported` / `partiallySupported` : nombres dans `[0, 1]`.
- `thresholds.contradicted` : nombre dans `[-1, 0]`.
- ordre obligatoire : `contradicted < partiallySupported < supported`.
- champ ou seuil inconnu refusé.

### 2.3 Moteur QCV

`backend/src/ai-enrichment/qcv-status.ts` utilise désormais les seuils configurés et `minExploitable`. Un nouveau motif additif est ajouté : `INSUFFICIENT_EXPLOITABLE_EVIDENCE` lorsque le nombre de preuves exploitables est inférieur à `minExploitable`. Les tests existants passent sans modification de comportement par défaut.

`SourceRegistryService.getQcvConfig()` délègue la normalisation au module partagé et retourne la configuration complète.

### 2.4 API

Routes ajoutées dans `ProjectConfigurationController`, toutes protégées par `OrgAccessService` :

- `GET /projects/:projectId/qcv-config` — lecture (accès projet).
- `PATCH /projects/:projectId/qcv-config` — écriture (accès écriture, rôle `LECTEUR` refusé).

`GET /projects/:projectId/qualification-config` conserve exactement sa réponse de résumé actuelle.

---

## 3. Paramètres de qualification

### 3.1 API rétrocompatible

- `GET /projects/:projectId/qualification-config` : résumé actuel inchangé (version, hash, compteurs).
- `GET /projects/:projectId/qualification-config/settings` : configuration complète.
- `PATCH /projects/:projectId/qualification-config/settings` : modification des paramètres autorisés.

Champs exposés dans les réglages :

- `autoExclude`
- `gateCollection`
- `keepPolicy` (lecture seule, verrouillé sur `REQUIRED_GATE`)
- `strongSignalCompetitor`
- `allowIndirectGeoKeep`
- `accentInsensitive`
- `weights.{keyword, geo, competitor}` (nombres dans `[0, 1]`, somme strictement positive)
- `thresholds.diagnosticRelevance` (nombre dans `[0, 1]`)
- `geoReferenceTerms` (tableau non vide, chaînes non vides, max 200 termes, 120 caractères par terme)

Toute valeur invalide ou clé inconnue est refusée avec un message explicite. `keepPolicy` différent de `REQUIRED_GATE` est refusé.

### 3.2 Persistance et version

- Le PATCH écrit une configuration canonique dans `Project.qualification_config`.
- `qualification_config_version` est incrémentée dans la même transaction (`runMutation`).
- Les clés inconnues du JSON existant sont conservées ; les doublons camelCase des champs réécrits sont supprimés.
- Aucune re-qualification automatique n'est déclenchée : `POST qualifications/run` reste le déclencheur explicite.
- Le hash de configuration est recalculé par le moteur après écriture.

### 3.3 DTO

- `UpdateQualificationSettingsDto` et `UpdateQcvSettingsDto` autorisent uniquement les clés connues via `@Allow()`. Avec le `ValidationPipe` global (`whitelist: true`, `forbidNonWhitelisted: true`), toute clé inconnue produit une erreur 400. La validation métier détaillée reste dans le service pour fournir des messages explicites.

---

## 4. E7 — réaffectation et recalcul des hypothèses

### 4.1 Fonctionnement vérifié avant modification

- `EnrichedItem` contient une ligne par `processed_item_id` avec l'hypothèse courante et `analysis_version`.
- `EnrichedItemVersion` archive l'ancienne analyse avant écrasement.
- `Evidence` conserve chaque preuve avec son `hypothesis_id` et son `analysis_version` ; la contrainte unique porte sur `(enriched_item_id, analysis_version, quote_hash)`.
- `saveEnrichment()` lit `existing` avant l'upsert. L'ancienne hypothèse est donc récupérable à cet instant précis (`existing.hypothesis_id`).
- `saveEvidence()` crée de nouvelles lignes avec la nouvelle version et la nouvelle hypothèse. Aucune preuve existante n'est déplacée, modifiée ou supprimée.
- `updateHypothesisEvaluation(hypothesisId, projectId)` ne retient que la preuve dont la version correspond à la version courante de l'élément enrichi rattaché à cette hypothèse.

### 4.2 Modification apportée

Dans `saveEnrichment()` :

1. capture de `previousHypothesisId` avant l'upsert ;
2. après l'écriture de la nouvelle preuve, si `previousHypothesisId` existe et diffère de la nouvelle hypothèse, appel de `updateHypothesisEvaluation(previousHypothesisId, projectId)` ;
3. la nouvelle hypothèse est recalculée par l'appelant existant, une seule fois.

`updateHypothesisEvaluation()` filtre aussi par `project_id` sur les éléments enrichis et les preuves.

### 4.3 Garanties

- **Preuves historiques préservées** : aucune suppression, aucun déplacement, aucune modification des preuves existantes.
- **Pas de double comptage** : pour l'ancienne hypothèse, l'élément n'est plus rattaché, donc son ancienne preuve n'est plus comptée ; pour la nouvelle, seule la version courante de l'élément est comptée.
- **Ancienne évaluation recalculée** : elle est mise à jour avec les seuls éléments encore rattachés à l'ancienne hypothèse (ou `OPEN / NO_EVIDENCE` s'il n'en reste aucun).
- **Nouvelle évaluation recalculée** : elle compte les nouvelles preuves de la nouvelle version.

### 4.4 Limite actuelle à connaître

Il n'existe pas de route dédiée « réaffecter cet élément enrichi à une autre hypothèse » dans l'API actuelle. `updateCollectionPlan()` n'accepte pas `hypothesis_id`, et `enrichProject(force, hypothesisId)` filtre les éléments par les plans de l'hypothèse ciblée.

Le recalcul E7 s'applique donc dès qu'une réaffectation réelle se produit dans `saveEnrichment()` (par exemple si l'hypothèse résolue du plan/contexte change ou via une future route de réaffectation). Le test couvre ce cas réel de changement d'hypothèse à la ré-enrichissement. Une route dédiée de réaffectation n'a pas été ajoutée dans 4a-1 car elle ne fait pas partie du contrat validé ; elle devra être arbitrée dans un lot ultérieur si le besoin fonctionnel est confirmé.

---

## 5. Étiquetage manuel et provenance des preuves

### 5.1 Backend

- Ajout de `DELETE /projects/:projectId/tags/:tagId` dans `TaggingController` (accès écriture).
- Ajout de `TaggingService.deleteTag(projectId, tagId)` avec vérification d'isolation par projet et retour `404` si l'étiquette n'appartient pas au projet.
- Routes existantes réutilisées sans changement de contrat :
  - `GET /projects/:id/tag-definitions`
  - `POST /projects/:id/tag-definitions/seed`
  - `GET /projects/:id/evidences/:evidenceId/tags`
  - `POST /projects/:id/evidences/:evidenceId/tags`
  - `PATCH /projects/:id/tags/:tagId/validation`
- Aucune génération automatique par LLM ajoutée.

### 5.2 Provenance et localisation des preuves

`EvidenceService.serialize()` renvoie désormais en plus, sans migration ni dénormalisation :

- `paragraph_index`
- `char_start`
- `char_end`
- `page_number`
- `location: { paragraph_index, char_start, char_end, page_number }`

Les informations de provenance existantes restent fournies via `document` : `title`, `source_name`, `source_type` (canal), `source_url`, `article_url`, `published_at`.

### 5.3 Frontend

- Nouveau composant `frontend/src/components/EvidenceTagPanel.tsx` intégré à chaque preuve dans l'onglet « Preuves » du tableau de bord insights :
  - consultation des définitions du projet (liste par dimension) ;
  - création des définitions de base si le projet n'en a pas ;
  - association manuelle d'une valeur définie (`source: ANALYST`, `requireDefinition: true`) ;
  - validation analyste ;
  - retrait d'une étiquette ;
  - affichage de la source, de la validation et des messages d'erreur métier.
- La carte preuve affiche : source, canal, date de publication, URL, page, paragraphe et offsets.
- `frontend/src/services/api.ts` étend `projectConfigService` et `taggingService` avec les nouvelles opérations.

---

## 6. Libellés de confiance

Dans `frontend/src/pages/projects/ProjectEnrichedItemsPage.tsx` :

- « Confiance » devient « Confiance LLM » dans le détail et le tableau ;
- la carte statistique devient « Confiance LLM moy. » avec le sous-titre « génération LLM (≠ QCV) » ;
- un texte d'aide précise que la confiance LLM est la confiance de génération du modèle, pas un score QCV ni une preuve de validité ; le soutien documentaire d'une hypothèse est indiqué par la QCV.

---

## 7. Proposition de migration additive — audit append-only des configurations

**Statut : proposition uniquement. Aucune migration générée ou appliquée. Aucune modification de `schema.prisma` dans le cadre de 4a-1.**

### 7.1 Objectif

Tracer de façon append-only chaque modification de configuration : utilisateur, date, ancienne valeur, nouvelle valeur, champ modifié. Ne pas présenter les logs serveur ou les métadonnées écrasables du JSON comme un historique append-only équivalent.

### 7.2 Schéma Prisma proposé

```prisma
enum ConfigChangeType {
  QUALIFICATION
  QCV
}

model ConfigChangeAudit {
  id                  String           @id @default(cuid())
  project_id          String
  config_type         ConfigChangeType
  field_path          String
  old_value           Json?
  new_value           Json?
  changed_by_user_id  String
  changed_at          DateTime         @default(now())
  config_version      Int?

  project Project @relation(fields: [project_id], references: [id], onDelete: Restrict)
  user    User    @relation(fields: [changed_by_user_id], references: [id], onDelete: Restrict)

  @@index([project_id, changed_at])
  @@index([project_id, config_type, changed_at])
  @@index([changed_by_user_id, changed_at])
}
```

Relations à ajouter sur les modèles existants :

- `Project` : `config_change_audits ConfigChangeAudit[]`
- `User` : `config_change_audits ConfigChangeAudit[]`

### 7.3 Choix de modélisation

- Une ligne par champ modifié (`field_path`, par exemple `weights.keyword`, `thresholds.supported`, `geoReferenceTerms`) pour conserver précisément l'ancienne et la nouvelle valeur.
- `old_value` / `new_value` en `Json?` : gère booléens, nombres, chaînes, tableaux et objets sans colonnes spécifiques.
- `changed_at` en base : date serveur, non fournie par le client.
- `changed_by_user_id` : utilisateur authentifié à l'origine du PATCH.
- `config_version` : renseigné pour la qualification (numéro de version après incrément). Pour la QCV, aucune version n'existe actuellement ; la colonne reste nullable dans un premier temps, ou une version QCV pourra être ajoutée dans un lot ultérieur.
- `onDelete: Restrict` : protège l'audit contre la suppression accidentelle de l'utilisateur ou du projet. Impact : la suppression d'un projet ou d'un utilisateur ayant un audit devra être traitée explicitement (archivage/anonymisation décidé séparément).

### 7.4 Append-only

Le schéma Prisma seul n'empêche pas `UPDATE`/`DELETE`. La migration devra ajouter une protection en base, par exemple :

- révocation des droits `UPDATE`/`DELETE` sur la table pour le rôle applicatif, ou
- trigger PostgreSQL rejetant `UPDATE` et `DELETE` sur `ConfigChangeAudit`.

Cette protection devra être testée après autorisation de migration.

### 7.5 Impacts

- Migration purement additive : nouvelle table + nouvel enum, aucune colonne existante modifiée.
- Aucun historique rétroactif fiable : les modifications passées ne peuvent pas être reconstituées ; l'audit commence à l'activation.
- Les écritures de configuration (`updateQualificationSettings`, `updateQcvSettings`) devront insérer les lignes d'audit dans la même transaction que la mise à jour, après migration.
- En attendant l'autorisation, les modifications restent tracées uniquement par `qualification_config_version` et par l'état courant du JSON ; ce n'est **pas** un historique append-only.
- Les tests d'intégration actuels ne dépendent pas de cette table et continuent de passer sans migration.

---

## 8. Fichiers modifiés / créés

### Backend

- `backend/src/common/qcv-config.ts` (nouveau)
- `backend/src/common/qcv-config.spec.ts` (nouveau)
- `backend/src/ai-enrichment/qcv-status.ts`, `qcv-status.spec.ts`
- `backend/src/source-registry/source-registry.service.ts`, `source-registry.service.spec.ts`
- `backend/src/qualification/configuration/project-configuration.controller.ts`
- `backend/src/qualification/configuration/project-configuration.service.ts`
- `backend/src/qualification/configuration/dto/qualification-settings.dto.ts` (nouveau)
- `backend/src/qualification/configuration/dto/qcv-settings.dto.ts` (nouveau)
- `backend/src/qualification/configuration/__tests__/qualification-settings.service.spec.ts` (nouveau)
- `backend/src/qualification/configuration/__tests__/project-configuration.http.spec.ts`
- `backend/src/qualification/tagging/tagging.controller.ts`
- `backend/src/qualification/tagging/tagging.service.ts`
- `backend/src/qualification/tagging/__tests__/tagging.integration.spec.ts`
- `backend/src/evidence/evidence.service.ts`, `evidence.service.spec.ts`
- `backend/src/ai-enrichment/ai-enrichment.service.ts`
- `backend/src/ai-enrichment/ai-enrichment.reassignment.spec.ts` (nouveau)

### Frontend

- `frontend/src/services/api.ts`
- `frontend/src/components/EvidenceTagPanel.tsx` (nouveau)
- `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx`
- `frontend/src/pages/projects/ProjectQualificationConfigPage.tsx`
- `frontend/src/pages/projects/ProjectEnrichedItemsPage.tsx`

### Documentation

- `docs/IMPLEMENTATION_LOT_4A_1.md` (ce document)
- `docs/TESTS_LOT_4A_1.md`

Aucun fichier `.env`, aucun secret, aucune migration et aucune dépendance (LangChain/LangGraph ou autre) n'ont été modifiés.
