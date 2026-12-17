# Audit technique et fonctionnel — Lot 4a-2 : évaluation CRAAP du contenu

> Date : 2026-12-17
> Type : audit uniquement. Aucune implémentation, aucun schéma modifié, aucune migration, aucun appel LLM.
> Périmètre : dépôt local `veille`, backend NestJS/Prisma/PostgreSQL, frontend React/Vite, base locale `veille-db-1`.
> Documents de référence lus : `docs/IMPLEMENTATION_LOT_4A_1.md`, `docs/TESTS_LOT_4A_1.md`, `docs/VALIDATION_FRONTEND_LOT_4A_1.md`, `docs/CORRECTIONS_UI_LOT_4A_1.md`, `docs/AUDIT_CADRAGE_LOT_4A_PIPELINE_ANALYTIQUE.md`, `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`, `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`, `docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`, `docs/CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md`, `docs/METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`, `docs/FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`.
> État Git avant mission sauvegardé dans `/tmp/opencode/git_status_before_4a2.txt` et `/tmp/opencode/git_diffstat_before_4a2.txt`.

---

## 1. Résumé exécutif

L'évaluation **CRAAP du contenu n'existe pas** dans le code ou le schéma actuel. La seule évaluation de fiabilité disponible est celle de la **source** : registre `SourceRegistry` avec notes A–E, justifications versionnées, overrides par projet et photographie sur chaque `Evidence`.

Ce qui peut être réutilisé sans le réécrire :

| Brique existante | Réutilisation pour CRAAP contenu | Limite |
|---|---|---|
| `ProcessedItem` + `RawItem` | document, contenu nettoyé, titre, URL, dates, type de source | pas de champ auteur dédié, pas de date de mise à jour |
| `metadata.content_quality` (`content-quality.ts`) | signaux déterministes de complétude et d'exploitabilité | évalue la forme, pas la crédibilité |
| `metadata.advertisement` (`advertisement.ts`) | signal déterministe pour **Purpose** | couvre surtout la publicité/sponsoring, pas l'opinion ou la persuasion |
| `metadata.duplicate` (`near-duplicate.ts`) | contexte de reprise/redondance | pas une corroboration entre sources |
| `metadata.paragraphs` + `paragraph-index.ts` + `quote-verification.ts` | ancrage exact des justificatifs dans le texte | aucune citation vérifiée = critère non démontré |
| `DocumentQualification` | pertinence déterministe (`relevance_score`, mots-clés, géo, concurrents) et historique append-only | mesure le lien au périmètre, pas la qualité du contenu |
| `EnrichedItem` + `EnrichedItemVersion` | versions d'analyse, `relevance_score` LLM, `confidence_score` | la confiance LLM n'est pas une crédibilité |
| `Evidence` | citations exactes vérifiées, polarité, fiabilité source figée, localisation | rattachée à une hypothèse via `EnrichedItem` ; une preuve n'est pas une évaluation du document |
| `SourceRegistry` / `SourceRegistryHistory` / `ProjectSourceOverride` | affichage séparé de la fiabilité de la source | ne doit pas être fusionné dans le score contenu |
| `Project.qcv_config`, `Project.qualification_config` + `ProjectConfigurationService` | modèle de configuration projet, validation, version/hash | aucun `craap_config` n'existe |
| `OrgAccessService` + `JwtAuthGuard` | contrôle d'accès projet lecture/écriture | rôles réels : 4 rôles, pas d'`ANALYSTE` |
| `EvidenceController` / `DocumentQualification` / `DocumentQualificationReview` | modèle de lecture, d'historique et de décision humaine append-only | à adapter, pas à remplacer |

Ce qui manque :

- modèle `CraapEvaluation` (et éventuellement critères enfants et revue analyste) ;
- configuration projet CRAAP et version ;
- service de calcul déterministe + proposition LLM encadrée ;
- validation de schéma dédiée aux sorties CRAAP ;
- API de lecture, réévaluation et validation analyste ;
- écran et libellés distincts « crédibilité du contenu » / « fiabilité de la source » / « QCV » / « confiance LLM » ;
- tests dédiés.

Recommandation générale : livrer d'abord la **partie déterministe** (métadonnées, dates, complétude, publicité, pertinence existante), rendre la **proposition LLM optionnelle et non bloquante**, conserver toutes les évaluations en lignes immuables et ne pas modifier la formule QCV en 4a-2. La suite du document détaille l'état réel et les arbitrages à valider.

---

## 2. Méthode et état local observé

Méthode : lecture du code, du schéma Prisma, des contrôleurs, des pages frontend et des tests ; lecture seule de la base locale. Aucun test n'a été rejoué pendant cet audit.

Base locale `veille-db-1` (comptage lecture seule, 2026-12-17) :

| Table | Lignes |
|---|---:|
| `Project` | 5 |
| `CollectionPlan` | 3 |
| `RawItem` / `ProcessedItem` | 30 / 30 |
| `DocumentQualification` | 5 |
| `EnrichedItem` / `EnrichedItemVersion` | 26 / 19 |
| `Evidence` | 5 |
| `InformationTag` / `ProjectTagDefinition` | 1 / 26 |
| `HypothesisEvaluation` | 1 |
| `SourceRegistry` | 5 |

Aucune table CRAAP n'existe. Aucune ligne n'a été créée, modifiée ou supprimée par cet audit.

---

## 3. Audit du backend

### 3.1 Modèles Prisma existants

Fichier : `backend/prisma/schema.prisma`.

| Modèle | Rôle actuel | Champs utiles CRAAP | Limite pour CRAAP |
|---|---|---|---|
| `RawItem` | document collecté | `source_type`, `source_name`, `source_url`, `article_url`, `file_path`, `title`, `content_raw`, `published_at`, `fetched_at`, `metadata`, `hash`, unicité `(project_id, hash)` | pas de champ `updated_at` de publication, pas d'auteur, pas de lien entre versions d'un même article |
| `ProcessedItem` | document nettoyé | `title`, `content_clean`, `content_excerpt`, `language`, `word_count`, `char_count`, `source_type`, `source_name`, `source_url`, `article_url`, `published_at`, `processed_at`, `metadata`, relation `raw_item`, unicité `(project_id, id)` | pas d'auteur ; `published_at` propagé depuis `RawItem` ; métadonnées JSON non typées |
| `EnrichedItem` | analyse LLM versionnée d'un document | `hypothesis_id`, `relevance_score`, `hypothesis_impact`, `confidence_score`, `raw_response` (`factual`, `strategic`), `model_used`, `prompt_version`, `analysis_version`, unicité `processed_item_id` | une seule ligne courante par document ; pas de champ CRAAP |
| `EnrichedItemVersion` | archive de l'ancienne analyse | `payload`, `analysis_version`, `hypothesis_id` | archive `EnrichedItem` seulement, pas les `Evidence` dans un snapshot |
| `Evidence` | preuve vérifiée | `quote`, `quote_hash`, `verified`, `polarity`, `weight`, `reliability`, `reliability_grade`, `relevance`, photographie registre, `independence_key`, `source_url`, localisation `paragraph_index`/`char_start`/`char_end`/`page_number`, unicité `(enriched_item_id, analysis_version, quote_hash)` | reliée au document via `enriched_item_id`, pas de FK directe vers `ProcessedItem` ; `relevance` est actuellement le `relevance_score` **du document** recopié sur chaque preuve |
| `DocumentQualification` | décision automatique de qualification | `decision`, `geo_decision`, `relevance_score`, `keyword_score`, `geo_score`, `competitor_score`, `reasons`, `config_snapshot`, `config_hash`, `evaluated_at`, `supersedes_id` | append-only mais lié à `ProcessedItem` ; sa pertinence n'est pas une crédibilité de contenu |
| `DocumentQualificationReview` | décision humaine | `decision`, `reviewer_user_id`, `comment`, `created_at` | à reprendre comme modèle de gouvernance, pas comme évaluation |
| `SourceRegistry` | fiabilité de la source | `domain`, `category`, `reliability_grade`, `reliability_score`, `authority`, `expertise`, `justification`, `is_official`, `version`, `last_evaluated_at` | évalue l'émetteur, pas le contenu ; `authority`/`expertise` sont des textes de registre, pas un score d'article |
| `SourceRegistryHistory` | versions de la note source | `version`, note, score, justification, `changed_by` | historique source uniquement |
| `ProjectSourceOverride` | override projet | note/score/justification | pas d'historique des overrides (écart E3 déjà documenté) |
| `InformationTag` / `ProjectTagDefinition` | étiquetage multi-dimensions d'une preuve | dimensions, source `LLM`/`ANALYST`/`RULE`, validation, justification | étiquettes de preuve, pas évaluation de document |
| `HypothesisEvaluation` | QCV par hypothèse | statut, motif, score pondéré, compteurs, `confidence` LLM séparée | conclusion d'hypothèse, ne doit pas intégrer CRAAP implicitement |
| `Project` | configuration projet | `qcv_config`, `qualification_config`, `qualification_config_version` | aucun `craap_config` |

Constats structurants :

- **Aucun modèle, aucune table, aucun champ ne porte les critères CRAAP.** Aucune occurrence de `CraapEvaluation`, `currency`, `accuracy` (hors `concurrency`), `purpose` dans le code métier ; seul `authority` existe dans le registre de source.
- **Le rattachement d'une évaluation à un document est possible** via `ProcessedItem` (`project_id`, `id`, unique composite `(project_id, id)` déjà utilisé par `DocumentQualification`) ou via `EnrichedItem` (`processed_item_id` unique). Le modèle existant permet donc plusieurs évaluations par document si la nouvelle table utilise une clé de version et n'écrase jamais l'historique.
- **La conservation des versions existe déjà** pour `EnrichedItemVersion`, `Evidence` (`analysis_version`) et `SourceRegistryHistory`, mais pas pour une évaluation CRAAP.
- **La contrainte d'isolation multi-projets existe** via `@@unique([project_id, id])` sur `ProcessedItem` et `Evidence`. Une nouvelle table CRAAP devrait reprendre une FK composite `(project_id, processed_item_id)`.
- **Les anciennes données restent compatibles** avec une migration additive : aucune colonne existante n'a besoin d'être modifiée ; l'absence d'évaluation doit signifier « non évalué », jamais une note par défaut.

### 3.2 Collecte, extraction et normalisation

| Fichier | Rôle | Données utiles pour CRAAP | Limite |
|---|---|---|---|
| `backend/src/collection-engine/published-date.ts` | normalisation UTC des dates de publication (`PUBLISHED_DATE_VERSION = 'lot3-v1'`) | date réelle ou `null`, jamais inventée ; conserve la date brute dans `metadata.published_date` | pas de date de mise à jour distincte |
| `backend/src/collection-engine/collection.manager.ts` | collecte RSS/WEB/API/PDF et écriture `RawItem` | `source_type`, `source_name`, URL source/article, `published_at`, `fetched_at`, `metadata.provenance` (HTTP/BROWSER) | pas de champ auteur normalisé ; pas de versionnement d'un même article |
| `backend/src/processing/processing.service.ts` | nettoyage HTML→texte, paragraphes, qualité, publicité, quasi-doublon | écrit `metadata.content_quality`, `metadata.advertisement`, `metadata.duplicate`, `metadata.paragraphs`, `metadata.transformation` | aucune extraction d'auteur, de références bibliographiques ou de date de mise à jour |
| `backend/src/processing/content-quality.ts` | classification `OK`, `EMPTY`, `TITLE_ONLY`, `TOO_SHORT`, `BOILERPLATE`, `EXTRACTION_FAILED`, `NO_TEXT_LAYER`, `PDF_LIMIT`, `EXTRACTION_MISSING` | signaux déterministes de complétude ; version `t4.4-v1` | mesure la forme, pas l'exactitude |
| `backend/src/processing/advertisement.ts` | détection conservatrice de contenu sponsorisé | `isAdvertisement`, `matches`, `version = t6.2-v1` | ne couvre pas l'opinion, la persuasion ou la propagande hors marqueurs |
| `backend/src/processing/near-duplicate.ts` | quasi-doublons titre/contenu | `status`, `of_processed_item_id`, `score`, `method`, `version = t4.5-v1` | indicateur local à un projet, pas une corroboration |
| `backend/src/pdf-extraction/*` | extraction PDF, plages de pages | `metadata.pdf.pages`, pagination, texte tronqué | pas d'OCR ; texte possiblement tronqué ; aucune page inventée |

#### 3.2.1 Disponibilité réelle des données pour chaque critère CRAAP

| Critère | Données disponibles | Ce qui manque / ne doit pas être inventé |
|---|---|---|
| **Currency** | `RawItem.published_at`, `RawItem.fetched_at`, `ProcessedItem.published_at`, `ProcessedItem.processed_at`, `metadata.published_date` | date de mise à jour de l'article absente ; sans date de publication, le critère doit être `UNKNOWN`, pas « mauvais » |
| **Relevance** | `DocumentQualification.relevance_score` (déterministe : mots-clés + géo + concurrents) ; `EnrichedItem.relevance_score` (LLM, portée document, recopiée sur chaque `Evidence`) | deux mesures de pertinence coexistent ; il faut choisir laquelle alimente CRAAP sans créer un troisième nombre contradictoire |
| **Authority (contenu)** | `title`, `content_clean`, entités/acteurs extraits par l'étage 1 (`EnrichedItem.entities`) ; `SourceRegistry.authority`/`expertise` pour le **contexte source** | aucun champ auteur ; pas de vérification des diplômes/qualifications ; l'autorité de la source ne doit pas être recopiée comme autorité du contenu |
| **Accuracy** | citations exactes vérifiées et localisées (`Evidence` + `quote-verification.ts`), chiffres/dates cités par l'étage 1 dans `raw_response.factual.facts[].figures/dateOrPeriod`, `content_quality`, `metadata.duplicate` | pas de détection de références internes (bibliographie, liens), pas de contradiction inter-documents, pas de corroboration par source indépendante au niveau d'un fait |
| **Purpose** | `metadata.advertisement` (règles), `SourceRegistry.category` (contexte source), tonalité LLM de l'étage 2 (`sentiment`, non fiable pour qualifier la nature) | pas de classification d'intention éditoriale ; le `sentiment` n'est pas un `Purpose` |

### 3.3 Enrichissement IA et QCV

| Fichier | Rôle | Constat | Limite pour CRAAP |
|---|---|---|---|
| `backend/src/ai-enrichment/ai-enrichment.service.ts` | orchestre `enrichProject` et `enrichPlan`, chaîne à deux étages, persistance | `enrichItemWithTwoStages` : Prompt 1 → validation → vérification des citations → Prompt 2 sur faits vérifiés uniquement ; `saveEvidence` fixe `weight = reliability × relevance` ; `saveEnrichment` archive l'ancienne analyse (E7) | aucune évaluation CRAAP ; `relevance_score` est au niveau document et identique pour toutes ses preuves ; les échecs LLM laissent le document non enrichi |
| `backend/src/ai-enrichment/prompt-templates/factual-extraction.prompt.ts` | Prompt 1, version `3.0-factual` | extrait sujet, résumé, thèmes, acteurs, organisations, faits (avec `figures`, `dateOrPeriod`, `actor`), citations exactes, pertinence, limites (`missing`, `ambiguities`, `unverifiable`, `noEvidence`) | aucune interrogation CRAAP ; contenu tronqué à `MAX_DOCUMENT_CHARS = 6000` |
| `backend/src/ai-enrichment/prompt-templates/strategic-analysis.prompt.ts` | Prompt 2, version `3.0-strategic` | analyse stratégique uniquement sur faits vérifiés, chaque conclusion cite des `factIds` | pas une évaluation du contenu ; ne doit pas être détourné pour produire CRAAP |
| `backend/src/ai-enrichment/two-stage-schema.ts` | validation stricte des sorties | champs bornés, citations cohérentes, identifiants du contexte vérifiés, erreurs avec chemin ; aucune réparation silencieuse | pas de schéma CRAAP |
| `backend/src/ai-enrichment/project-context.service.ts` / `project-context.types.ts` | contexte projet par requête imbriquée unique | identité, objectifs, axes, hypothèses, questions (`CollectionPlan.question`), mots-clés, périmètres, concurrents | exporte déjà tout ce dont une pertinence contextualisée a besoin ; ne contient pas de règles CRAAP |
| `backend/src/ai-enrichment/quote-verification.ts` | vérification exacte des citations | rejette une citation inventée | réutilisable pour vérifier les ancrages textuels d'une justification CRAAP |
| `backend/src/common/paragraph-index.ts` | index de paragraphes et localisation | offsets, page, fallback si index absent | réutilisable |
| `backend/src/ai-enrichment/qcv-status.ts` + `backend/src/common/qcv-config.ts` | moteur QCV pur, configurable | `E = Σ(w·p)/Σw`, `w = fiabilité × pertinence`, indépendance par union-find domaine + `quote_hash`, seuils configurables | ne dépend pas de CRAAP ; ne pas modifier la formule en 4a-2 |
| `backend/src/ai-enrichment/llm-provider.service.ts` | fournisseur LLM | cascade Mistral → Groq → Ollama, retries 429/5xx, `temperature 0.3`, timeout 120 s, `parseJsonResponse` | aucun mode « dry-run » ; toute nouvelle tâche IA partage la même indisponibilité fournisseur ; pas de version de prompt au niveau fournisseur |

Point important : la chaîne actuelle **n'appelle jamais deux fois le LLM pour un même étage réussi** et ne relance que les échecs temporaires via `retryFailed`. Une évaluation CRAAP déclenchée à chaque affichage recréerait des appels inutiles ; elle doit être calculée à l'écriture, stockée et relue.

### 3.4 Qualification et configuration projet

| Fichier | Rôle | Réutilisation | Limite |
|---|---|---|---|
| `backend/src/qualification/qualification-config.ts` | configuration effective de qualification | défauts, `weights`, `thresholds`, normalisation tolérante | orienté qualification |
| `backend/src/qualification/qualification.engine.ts` + `scoring.ts` | décision `KEEP`/`REVIEW`/`EXCLUDE` et scores déterministes | `relevance_score` exploitable pour le critère Relevance | seuils et signaux propres à la qualification |
| `backend/src/qualification/tagging/*` | étiquetage multi-dimensions, validation manuelle | modèle de règles (`tag-rules.ts`) et validation humaine ; `DELETE` ajouté en 4a-1 | les étiquettes sont supprimables, donc **ne conviennent pas** comme stockage append-only d'une validation CRAAP |
| `backend/src/qualification/configuration/project-configuration.controller.ts` | routes de configuration projet | modèle de routes `GET/PATCH /projects/:projectId/...` avec `OrgAccessService` | aucune route CRAAP |
| `backend/src/qualification/configuration/project-configuration.service.ts` | lecture/écriture validée des configs | modèle de validation par champ, transaction, version de config, conservation des clés inconnues | `qcv_config` n'a pas de numéro de version propre ; CRAAP devrait en avoir un |
| `backend/src/common/qcv-config.ts` | normalisation/validation QCV | modèle à reprendre pour `craap-config.ts` | ne pas mélanger les deux configs |

Configuration existante exploitable pour un futur `Project.craap_config` : `Project.qcv_config` et `Project.qualification_config` sont des `Json?` ; `qualification_config_version` est un entier. Aucun champ `craap_config` ni `craap_config_version` n'existe.

### 3.5 API, preuves et permissions

| Contrôleur | Routes principales | Accès | Constat |
|---|---|---|---|
| `backend/src/evidence/evidence.controller.ts` | `GET /projects/:projectId/evidence`, `GET .../evidence/summary` | `OrgAccessService.assertProjectRead` | lecture seule ; expose déjà source, fiabilité, polarité, relevance, provenance document et localisation ; aucune route d'écriture |
| `backend/src/qualification/qualification.controller.ts` | `GET/POST /projects/:projectId/qualifications*`, `.../review*`, `.../processed-items/:id/qualify` | `OrgAccessService` lecture/écriture | modèle de décision automatique + revue humaine acceptable |
| `backend/src/qualification/tagging/tagging.controller.ts` | `GET/POST/PATCH/DELETE` définitions, étiquettes, validation, localisation | lecture/écriture séparées | pas d'historique append-only des étiquettes |
| `backend/src/source-registry/source-registry.controller.ts` | `GET/POST/PUT /source-registry*`, overrides projet | à vérifier selon les routes ; service séparé | registre global + override projet |
| `backend/src/ai-enrichment/ai-enrichment.controller.ts` | `POST /projects/:projectId/enrich`, `.../retry-failed`, `GET .../enriched-items`, `.../hypothesis-evaluations`, jobs | `assertProjectWrite` pour les actions, `assertProjectRead` pour les lectures | aucune route CRAAP |
| `backend/src/qualification/configuration/project-configuration.controller.ts` | `GET/PATCH qualification-config/settings`, `GET/PATCH qcv-config`, CRUD keywords/competitors | `assertProjectRead` / `assertProjectWrite` | modèle exact à reprendre |

**Rôles réels** : `OrgRole` dans `backend/prisma/schema.prisma` contient `PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE`, `LECTEUR`. `backend/src/common/org-access.service.ts` définit `WRITE_ROLES = ['PROPRIETAIRE', 'MANAGER', 'EQUIPE_VEILLE']` ; `LECTEUR` est lecture seule. Il n'existe **pas** de rôle `OWNER`, `ADMIN` ou `ANALYSTE` dans le schéma actuel : les noms de la mission doivent être mappés sur ces quatre rôles.

Point de sécurité : toutes les routes projet examinées passent par `JwtAuthGuard` et `OrgAccessService`. Une nouvelle route CRAAP doit faire de même ; l'interface seule ne doit pas servir de contrôle d'accès.

---

## 4. Audit du frontend

| Page / composant | Fichier | État actuel | Ce qui manque pour CRAAP |
|---|---|---|---|
| Tableau de bord insights, onglet Preuves | `frontend/src/pages/projects/ProjectInsightDashboardPage.tsx` | affiche preuves, résumé, note de fiabilité, source, page/paragraphe/offsets, panneau `EvidenceTagPanel` par preuve | aucun panneau CRAAP ; la crédibilité du contenu n'est pas affichée |
| Panneau d'étiquetage | `frontend/src/components/EvidenceTagPanel.tsx` | définitions, association, validation, retrait ; mention analyste | pas de validation CRAAP |
| Informations enrichies | `frontend/src/pages/projects/ProjectEnrichedItemsPage.tsx` | libellés « Confiance LLM », `Pertinence`, `ImpactBadge`, avertissement confiance LLM ≠ QCV | pas de CRAAP ; `relevance_score` LLM reste affiché sans qualification de source |
| Fiabilité des sources | `frontend/src/pages/projects/ProjectSourceReliabilityPage.tsx` | registre A–E, recherche/filtre, détail, historique, override, `UNKNOWN` explicite | à ne pas mélanger avec CRAAP ; la séparation visuelle doit être renforcée |
| Configuration qualification/QCV | `frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` | formulaires paramètres qualification + QCV, validation, messages d'erreur, bouton Réessayer, gestion 403/404 | pas de configuration CRAAP |
| Qualités / documents traités | `frontend/src/pages/projects/ProjectProcessedItemsPage.tsx` | « Données nettoyées », détail source/contenu | aucun affichage CRAAP |
| Client API | `frontend/src/services/api.ts` | services `evidenceService`, `taggingService`, `projectConfigService`, etc. | aucun service CRAAP |

Absences confirmées : aucun écran, composant, libellé ou appel API CRAAP. Le frontend n'a **aucun runner de tests** (`frontend/package.json` : `dev`, `build`, `lint`, `preview` ; aucun Vitest/Jest/Playwright de test). La validation passerait par `npm run build` et une campagne navigateur documentée.

---

## 5. Tests existants et couverture

- Backend : **90 fichiers `*.spec.ts`** dans `backend/src` au 2026-12-17. Dernier bilan 4a-1 rapporté : 86 suites exécutées, 4 ignorées, 702 tests passés, 24 ignorés. Ces tests n'ont pas été rejoués pendant cet audit.
- Suites directement concernées par une future intégration CRAAP :
  - `backend/src/ai-enrichment/ai-enrichment.two-stage.spec.ts`
  - `backend/src/ai-enrichment/ai-enrichment.reassignment.spec.ts`
  - `backend/src/ai-enrichment/factual-extraction.spec.ts`, `strategic-analysis.spec.ts`, `two-stage-flow.spec.ts`
  - `backend/src/ai-enrichment/qcv-status.spec.ts`
  - `backend/src/evidence/evidence.service.spec.ts`
  - `backend/src/source-registry/source-registry.service.spec.ts`
  - `backend/src/qualification/configuration/__tests__/*`
  - `backend/src/qualification/tagging/__tests__/*`
  - `backend/src/processing/__tests__/*`
- Aucun test frontend automatisé. Aucun test CRAAP. Aucune dépendance LangChain/LangGraph dans `backend/package.json`.

---

## 6. Manques, dépendances et risques

### 6.1 Manques constatés

1. Aucun modèle ni migration CRAAP.
2. Aucune configuration CRAAP par projet, donc aucun poids ni seuil explicite.
3. Aucune séparation formalisée entre `reliability` (source) et crédibilité du contenu : le code ne manipule que la première ; seule la documentation cible évoque la seconde.
4. Aucun champ auteur ni date de mise à jour ; l'Authority et la Currency sont donc partiellement observables.
5. Aucune détection de références internes, de contradictions internes ou de corroboration inter-documents.
6. Aucune validation humaine CRAAP.
7. Aucune trace de version de prompt/modèle pour une évaluation de type CRAAP (les prompts d'enrichissement sont versionnés, ce qui est réutilisable).
8. Fournisseurs LLM actuellement indisponibles selon l'audit 4a-1 et l'audit E2E ; toute fonctionnalité qui exige un appel LLM ne pourra pas être validée en réel sans fournisseur disponible.

### 6.2 Dépendances

- `backend/src/ai-enrichment/ai-enrichment.service.ts` : point d'intégration probable pendant l'enrichissement ; toute modification risque de régresser les tests deux étages, E7 et QCV.
- `backend/src/evidence/evidence.service.ts` : réutilisation de la provenance et de la localisation ; ne pas casser la forme sérialisée actuelle.
- `backend/prisma/schema.prisma` : toute table CRAAP exige une migration additive, soumise à autorisation ; aucune migration ne doit être préparée comme déjà appliquée.
- `backend/src/common/org-access.service.ts` et les contrôleurs : nouvelles routes à sécuriser.
- `frontend/src/services/api.ts` : contrat d'API à étendre sans casser les écrans existants.
- `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` §5.2 : cible documentaire `CraapEvaluation` (une ligne par document et version d'analyse) ; les choix finaux restent à valider.

### 6.3 Risques principaux

| # | Risque | Nature | Impact | Mitigation / règle |
|---:|---|---|---|---|
| 1 | Confondre fiabilité source A–E et crédibilité du contenu | Méthodologique | Une source officielle pourrait blanchir un contenu ancien/promotionnel | Deux champs et deux libellés distincts ; jamais d'héritage automatique de la note source dans CRAAP |
| 2 | Note CRAAP inventée par le LLM | Méthodologique | Fausse assurance | Backend valide bornes, exige des ancrages exacts ou `null`, ne répare jamais une sortie invalide |
| 3 | Information manquante notée 0 | Méthodologique | Punition injustifiée d'un document incomplet | `null` / `UNKNOWN` distinct de 0 ; couverture affichée |
| 4 | Double comptage (CRAAP injecté dans QCV ou fiabilité source × contenu) | Méthodologique | Conclusion surpondérée | CRAAP indépendant en 4a-2 ; toute intégration QCV ultérieure explicitement configurée et arbitrée |
| 5 | Pertinence dupliquée (qualification, LLM, CRAAP) | Technique | Trois chiffres contradictoires | Choisir une source de vérité pour CRAAP Relevance (recommandation : réutiliser la pertinence de qualification) |
| 6 | Indisponibilité LLM | Externe | Aucune proposition sémantique | Partie déterministe livrée seule ; état « non évalué »/`UNKNOWN` ; aucune note inventée |
| 7 | Document actualisé non modélisé | Technique | Réévaluation impossible à détecter | Réévaluation sur nouvelle version d'enrichissement, changement de hash/contenu, changement de config, ou demande explicite ; pas de recalcul à l'affichage |
| 8 | Absence de runner frontend | Qualité | Régressions UI non détectées | Build + campagne navigateur documentée ; ne pas créer de runner lourd sans accord |
| 9 | Migration risquée | Technique | Blocage local | Migration purement additive, aucune suppression, autorisation explicite requise |
| 10 | Validation analyste écrasée par une nouvelle proposition | Gouvernance | Perte de décision humaine | Lignes immuables + table de revue append-only ; la dernière validation humaine reste prioritaire |

---

## 7. Constat final pour 4a-2

Le socle de données, la vérification exacte des citations, la localisation par paragraphe/offsets et le modèle de configuration projet sont prêts. L'évaluation CRAAP du contenu doit être ajoutée comme une brique **séparée**, **versionnée**, **traçable** et **non fusionnée** avec la fiabilité source, la pertinence, le QCV ou la confiance LLM. Les choix de scoring, de poids, de source de vérité pour Relevance et de validation humaine sont présentés dans `docs/CADRAGE_FONCTIONNEL_LOT_4A_2.md` et `docs/PROPOSITION_TECHNIQUE_LOT_4A_2.md`.
