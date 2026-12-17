# Validation — Processing et Qualification (mots-clés et sémantique)

Date : 2026-12-15 · Environnement : local uniquement (PostgreSQL local, MinIO local).
Aucun commit, aucun push, aucune migration, aucune dépendance ajoutée.

## 1. Traitement par plan (`ProcessingService.processByPlan`)

Fichier : `backend/src/processing/processing.service.ts`.

| Contrôle | Constat | Preuve |
|---|---|---|
| Création du `ProcessingJob` | Job créé avant la sélection, `status: RUNNING`, `plan_id`, `trigger_type` (`MANUAL` ou `SCHEDULED`), `started_at` | `processing-qualification.spec.ts` + S4/S6 |
| Sélection des `RawItem` | `collection_plan_id = planId` **et** `processed_item` absent. Aucun `orderBy` : l'ordre n'est pas garanti | Test unitaire « borne la sélection » |
| Limite de 100 | `take: 100` ; la relance reprend les items restants | Test unitaire (contrat d'appel) ; pas de test avec 101 lignes réelles |
| Idempotence | La relation `processed_item` exclut les items déjà traités ; `processOneItem` vérifie aussi `processedItem.findUnique(raw_item_id)` | S5 : second passage `total: 0`, aucune décision en plus |
| Statut et compteurs | `DONE` si au moins un item n'échoue pas ; `FAILED` **seulement** si `failed === total` et `total > 0` ; un lot 1 réussi + 3 échoués reste `DONE` (partiel non signalé) | Code + S4 (DONE, 3/0/0) + S5 (DONE, 0/0/0) |
| Gestion des erreurs | Exception dans la boucle → job `FAILED`, erreur tronquée à 500 caractères, exception relancée ; le scheduler l'attrape par plan | Code + test unitaire scheduler |
| Absence de doublons | `ProcessedItem.raw_item_id` unique ; décision de qualification unique à config et empreinte constantes | S5 + `processing-qualification.integration.spec.ts` |
| Appel réel à `QualificationService` | Appel après persistance, seulement pour un `ProcessedItem DONE`, avec `trigger: 'COLLECTION'`. Un `SKIPPED` (contenu insuffisant) ou un échec de persistance n'est jamais qualifié | Tests unitaires + S4 |
| Décisions réellement écrites en base | `DocumentQualification` contient **KEEP**, **REVIEW** et **EXCLUDE** pour les trois documents du plan de test (chacun une seule ligne) | `catch-up.integration.spec.ts` S4 |

### Points d'attention

1. **Job vide sur relance** : `processByPlan` crée toujours un `ProcessingJob`,
   même quand 0 item reste (constaté S5 : 2 jobs pour le même plan). Sans impact
   sur les données, mais bruite l'historique des jobs.
2. **Statut partiel masqué** : 1 succès + 3 échecs donne `DONE` ; aucun statut
   `PARTIAL` n'existe dans l'enum `ProcessingStatus`.
3. **Pas de verrou** : deux appels simultanés sur le même plan peuvent créer
   deux jobs et tenter les mêmes items (la contrainte unique sur
   `raw_item_id` empêche le doublon de `ProcessedItem`).
4. **Pas de filtre d'âge** : voir la stratégie dans
   `VALIDATION_FINALE_COLLECTION_ENGINE.md` § 2.5.

---

## 2. Qualification : audit de la correspondance lexicale

Moteur : `backend/src/qualification/qualification.engine.ts` +
`keyword-matcher.ts`. Pur, déterministe, sans I/O.

### 2.1 Ce que fait le moteur

- Trois groupes : `REQUIRED` (conditionne `KEEP`), `CONTEXT` (ne suffit jamais),
  `EXCLUDED` (auto-exclusion).
- Correspondance **littérale** sur titre et contenu normalisés, mode `WORD` ou
  `PHRASE`, avec `aliases` déclarés à la main, insensible aux accents si la
  config le permet. **Aucune racinisation, aucun synonyme automatique, aucune
  traduction.**
- Décision : `KEEP` exige un `REQUIRED` (ou concurrent fort) **et** une
  géographie `DIRECT` (ou `INDIRECT` autorisée) ; sinon `REVIEW`. `EXCLUDE`
  exige un `EXCLUDED` présent, `auto_exclude` armé, aucun `REQUIRED`, une
  géographie non `DIRECT` et au moins un `REQUIRED` configuré. Un quasi-doublon
  `SUSPECTED` plafonne `KEEP` à `REVIEW`.
- Preuves tracables : `matches.keywords` contient phrase, forme normalisée,
  groupe, mode, champ, offset, extrait (40 caractères), poids ;
  `matches.meta.document_fingerprint` (SHA-256) ; `config_hash` et
  `engine_version` dans la décision.

### 2.2 Cas de test exécutés

Fichier : `backend/src/qualification/__tests__/15-semantic-audit.spec.ts`.
Config : `REQUIRED acquisition`, `CONTEXT tourisme`, périmètre `Tunisie`.
Aucun appel LLM : ces tests décrivent le comportement réel du moteur, rien de plus.

| Cas | Document | Résultat observé | Interprétation |
|---|---|---|---|
| 1 | Contient « acquisition » + « Tunisie » | **KEEP** (`REQUIRED_SATISFIED`, `GEO_DIRECT`) | correspondance exacte |
| 2a | Synonyme « OPA » / « offre publique d'achat », sans alias | **REVIEW** (`REQUIRED_MISSING`) | le sens est présent, le mot-clé exact manque |
| 2b | Même texte, alias `opa` ajouté à la main | **KEEP** (preuve sur `normalized: opa`) | seul l'alias manuel comble le synonyme |
| 3 | « prise de contrôle », « rachat », « hébergement » (aucun mot-clé) | **REVIEW** (`REQUIRED_MISSING`, aucun `CONTEXT`) | même idée, aucun signal |
| 4 | « Acquisition de compétences dans le tourisme en Tunisie » | **KEEP** | **faux positif lexical** : le moteur ne distingue pas le sens |
| 5 | « Rumeur d'acquisition dans le tourisme en Tunisie » | **REVIEW** (`CONFLICT_REQUIRED_EXCLUDED`) | cas ambigu laissé à l'humain |
| 6 | Texte arabe, mot-clé français `acquisition` | **REVIEW** (`LANGUAGE_MISMATCH`, `REQUIRED_MISSING`, `GEO_UNKNOWN`) | ni le mot ni « Tunisie » ne sont reconnus |

Contrôle complémentaire fait par les tests existants : `EXCLUDED` seul avec
auto-exclusion et hors périmètre direct → **EXCLUDE** ; hors périmètre seul →
**REVIEW** ; quasi-doublon → **REVIEW**.

### 2.3 Distinction pertinence sémantique / correspondance lexicale

Ce que le moteur sait faire : prouver qu'une **chaîne** est présente (avec offset
et extrait). Ce qu'il ne sait pas faire :

- reconnaître un synonyme non déclaré (cas 2a) ;
- reconnaître une reformulation (cas 3) ;
- refuser un faux ami lexical (cas 4) ;
- lire une autre langue que les mots déclarés (cas 6) ;
- comprendre une négation (« ce n'est pas une rumeur »).

**La pertinence sémantique n'est donc pas mesurée aujourd'hui.** Tout document
qui n'a pas le mot exact finit en `REVIEW` : il n'est jamais perdu ni supprimé,
mais la file d'arbitrage se remplit.

### 2.4 Le LLM ne doit pas devenir une preuve

L'enrichissement par LLM existe déjà (`backend/src/ai-enrichment/`, fournisseurs
Ollama/Mistral/Groq via `MISTRAL_API_KEY`/`GROQ_API_KEY`), avec un
`relevance_score` par item enrichi. Il **n'est pas câblé** dans la décision
`DocumentQualification`. Ce n'est pas un oubli à corriger à la légère :

- une réponse de modèle est une **proposition**, pas une vérité vérifiée ;
- elle doit être stockée avec le modèle, la version de prompt et la date, et
  rester distincte des preuves lexicales (`matches`, offsets, empreinte) ;
- elle ne doit jamais produire un `KEEP` ni un `EXCLUDE` automatique ; au mieux
  elle crée un motif `SEMANTIC_CANDIDATE` qui laisse la décision en `REVIEW` ;
- un cas incertain reste `REVIEW` : c'est déjà ce que fait le moteur (cas 5).

Contraintes à traiter avant tout branchement (reprises de la note de passation) :
coût/latence par document, quotas, panne fournisseur, déterminisme, injection de
prompt par le texte du document, données sensibles envoyées à un tiers,
multilingue (fr/ar/en), documents sans texte à ne pas envoyer, troncature à
50 000 caractères, absence de jeu d'évaluation étiqueté, cohérence avec
`config_hash`, enrichissement non filtré par statut (`SKIPPED` inclus).

Proposition minimale si le chantier est autorisé : ajouter au résultat
d'enrichissement un champ `semantic_relevance` (score, phrases manquantes
proposées, langue, modèle, version de prompt) et le lire comme signal
supplémentaire en `REVIEW` seulement. Préalable : 50 documents étiquetés à la
main pour mesurer un seuil. Aucune de ces modifications n'a été faite ici.

---

## 3. Tests réellement exécutés pour ce périmètre

| Vérification | Résultat |
|---|---|
| TypeScript backend (`npx tsc --noEmit -p tsconfig.json`) | 0 erreur |
| Build backend (`npm run build`) | OK |
| TypeScript frontend (`npx tsc -b`) | 0 erreur |
| Suite complète avec MinIO + base locale | voir `VALIDATION_FINALE_COLLECTION_ENGINE.md` § 4 : **71 suites, 582 tests, 0 échec, 0 ignoré** |
| Qualification seule (`src/qualification`) | 15 suites, PASS (dont `15-semantic-audit.spec.ts`, 7 tests) |
| Processing (`src/processing/__tests__`) | PASS (dont le nouveau contrat `take: 100`) |
| Chaîne réelle rattrapage → processing → qualification | PASS (`catch-up.integration.spec.ts`, 4 tests, base locale) |

Tous les tests sont exécutables dans cet environnement (base et MinIO locaux
disponibles). Aucun test ignoré.

## 4. Verdict

**B — fonctionnement partiellement validé, réserves restantes.**

- Traitement par plan : validé en base réelle (job, compteurs, idempotence,
  décisions `KEEP`, `REVIEW`, `EXCLUDE` créées).
- Qualification : validée pour la correspondance **lexicale** avec preuves
  traçables ; la pertinence **sémantique** n'est pas assurée, et aucun LLM n'est
  branché sur la décision.
- Réserves : job vide sur relance, statut partiel `DONE`, absence de verrou de
  concurrence, borne d'âge des documents à définir, jeu d'évaluation sémantique
  inexistant.
- Cette validation est **locale** et n'autorise pas la production.
