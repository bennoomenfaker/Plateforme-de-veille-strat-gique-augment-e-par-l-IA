# Audit fonctionnalités d'analyse — VeilleAI

> **Date** : 2026-12-05
> **Méthode** : lecture du code, du schéma Prisma, des routes HTTP, des tests et de la base
> locale (`veille-db-1`, PostgreSQL). **Aucune fonctionnalité n'est déclarée existante sur la
> seule base d'un type, d'une interface, d'un test ou d'un nom de service.** Chaque ligne de
> la matrice renvoie au fichier réel.
> **Contraintes respectées** : aucun changement de schéma, aucune migration, aucune
> modification de données, aucun changement fonctionnel, aucun commit/push/déploiement.
> **Statut** : audit read-only.

---

## 0. État de la base locale au moment de l'audit

| Table | Lignes | Commentaire |
|---|---:|---|
| `Project` | 1 | Un projet de démonstration |
| `RawItem` | 25 | Collecte réelle |
| `ProcessedItem` | 25 | Traitement réel |
| `EnrichedItem` | 25 | Enrichissement réel |
| `Evidence` | 4 | Très peu de citations retenues |
| `HypothesisEvaluation` | 1 | `NEEDS_MORE_RESEARCH` / `LOW_RELEVANCE_ONLY`, 4 vérifiées, 0 exploitable, 0 indépendante |
| `SourceRegistry` | 4 | Registre peu peuplé |
| `WeakSignal` | 20 | Top 20 |
| `TrendPoint` | 160 | Historique quotidien |
| `Insight` | 26 | Agrégats |
| `ProjectKeyword` | 6 | Mots de qualification |
| `Competitor` | 0 | Aucun concurrent configuré |
| `DocumentQualification` | 0 | **Jamais écrit** |

**Lecture directe** : le pipeline est **techniquement fonctionnel** sur un petit volume, mais
l'évaluation d'hypothèse n'est pas concluante (0 preuve exploitable) et la qualification ne
tourne pas (0 ligne).

---

## 1. Matrice d'audit (7 colonnes)

> Priorités : **P0** = bloquant scientifique/sécurité, **P1** = structurant,
> **P2** = important, **P3** = amélioration.

### 1.1 Collecte

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Collecte RSS | ✅ Réelle | `collection-engine/connectors/rss.service.ts` | `rss-parser`, hash `title+link` | Pas de gestion de `pubDate` manquante ni de fuseau | Tester flux sans date, normaliser UTC | P2 |
| Collecte WEB | ✅ Réelle | `web.service.ts` | `cheerio`, hash `title+url` ; détecte flux RSS déguisé | Extraction d'article fragile (sélecteurs) | Ajouter extracteur de contenu principal + tests | P2 |
| Collecte PDF (URL) | ✅ Réelle | `pdf-scraper.service.ts` | `pdf-parse`, hash `title+pdfUrl` | **Pas d'OCR** ; PDF scanné = vide | Documenter la limite ; OCR en roadmap | P1 |
| Upload PDF | ✅ Réelle | `upload.service.ts` | `pdf-parse`, hash = octets | Dédup **globale** par `RawItem.hash` → peut renvoyer l'item d'un **autre projet** | Scoper la dédup par projet/source | P1 |
| Filtre de mots-clés de collecte | ⚠️ Partiel | `collection-engine/keyword-filter.ts` | présence de mots | Logique non alignée sur `ProjectKeyword` de qualification | Unifier les deux moteurs | P2 |
| Déduplication | ⚠️ Partielle | `RawItem.hash @unique` | SHA-256 | Voir ci-dessus (portée globale) ; pas de dédup sémantique | Dédup par `(project_id, hash)` + similarité | P1 |
| Cron de collecte | ✅ Réel | `scheduler.service.ts` | `@Cron(EVERY_HOUR)` | N'enchaîne **aucun** étage suivant | Orchestrateur en roadmap | P1 |
| Compteur de doublons | ✅ Réel | `collection.manager.ts` | `duplicates / collected` | Non persisté comme indicateur de bruit | Persister un `CollectionJob` avec stats | P1 |

### 1.2 Traitement

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Nettoyage HTML | ✅ Réel | `processing/processing.service.ts` | `cheerio`, retrait `script/style/nav/...` | Sélecteurs génériques, pas de `Readability` | Ajouter extracteur principal | P2 |
| Détection de langue | ⚠️ Heuristique | `processing.service.ts` | comptage caractères arabes / mots FR / mots EN | Peu fiable sur textes courts/mixtes | Remplacer par `franc`/`cld3` | P2 |
| Statistiques (`word_count`, `char_count`) | ✅ Réel | `processing.service.ts` | comptage | — | — | — |
| Segmentation paragraphe / offsets | ❌ Absent | — | — | Unité d'analyse = article entier | Segmenter + offsets en roadmap | P2 |
| OCR | ❌ Absent | — | — | PDF scannés non exploitables | Roadmap | P1 |

### 1.3 Qualification (module P3.3)

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Moteur de décision | 🟡 Présent, **non branché** | `qualification/qualification.engine.ts` | `KEEP/REVIEW/EXCLUDE` (voir formules §6) | `DocumentQualification` jamais écrit ; aucun controller | Brancher (P3.4) derrière un endpoint | P1 |
| Matching mots-clés | 🟡 Présent | `keyword-matcher.ts` | REQUIRED/CONTEXT/EXCLUDED, langue compatible | Non utilisé en prod | Brancher + UI | P1 |
| Matching géographique | 🟡 Présent, **hardcodé** | `geo-matcher.ts` | liste de **24 pays** en dur | `OUT_OF_SCOPE` impossible hors liste (Allemagne, Chine → `UNKNOWN`) | Externaliser la liste en config projet | P1 |
| Matching concurrents | 🟡 Présent | `competitor-matcher.ts` | nom/alias/host | `Competitor` = 0 ligne ; jamais exécuté | Brancher | P1 |
| Scores descriptifs | 🟡 Présent | `scoring.ts` | `Σ(score×poids)/Σpoids` | Score `INDIRECT` (0.6) mort (jamais émis) | Nettoyer ou activer | P3 |
| Historique idempotent | 🟡 Présent, testé avec DB | `qualification.service.ts` | append-only + `pg_advisory_xact_lock` | Test `08` **ignoré** sans base locale | Rendre le test CI-capable | P2 |
| Endpoint / UI de qualification | ❌ Absent | — | — | Aucun moyen d'obtenir une décision `KEEP/EXCLUDE` | Endpoint + écran de revue | P1 |

### 1.4 Enrichissement LLM

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Appel LLM | ✅ Réel | `ai-enrichment.service.ts`, `llm-provider.service.ts` | Mistral → Groq → Ollama | Repli silencieux, pas de traçabilité du fournisseur au niveau preuve | Logger fournisseur/modèle par item **et** par preuve | P1 |
| Prompt d'enrichissement | ✅ Réel | `prompt-templates/enrichment.prompt.ts` | JSON strict, v2.0 | **Aucune validation de schéma** | Ajouter zod/ajv + clamp des plages | P0 |
| `relevance_score` | ⚠️ LLM | `enrichment.prompt.ts` | valeur 0–1 demandée | Stockée sans clamp ; opinion LLM | Valider + annoter un échantillon | P0 |
| `confidence_score` | ⚠️ LLM | idem | valeur demandée | Confondue avec un soutien à l'écran (article) | Renommer « confiance de génération » dans l'UI | P1 |
| `sentiment` | ⚠️ LLM | idem | normalisé en 3 classes | Jugement LLM non validé | Garder, mais documenter | P2 |
| `hypothesis_impact` | ⚠️ LLM | idem | statut par article | Utilisé par les alertes comme si c'était une conclusion | Aligner sur le QCV | P1 |
| `entities` / `topics` | ⚠️ LLM | idem | listes JSON | Non normalisées, pas de référentiel | Normaliser + dédoublonner | P2 |
| Troncature | ⚠️ Limitante | `ai-enrichment.service.ts` | 3 000 caractères | Au-delà ignoré | Passer à un chunking/segmentation | P1 |
| Versionnement | ✅ Réel | `EnrichedItemVersion` | snapshot avant réécriture | — | — | — |

### 1.5 Preuves et QCV

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Vérification de citation | ✅ Réel | `ai-enrichment.service.ts::findExactQuote` | contigu, 15–600 car., ≥3 tokens | Vérifie le **texte**, pas la fidélité du `claim` | Ajouter vérification sémantique (NLI) en roadmap | P1 |
| Poids de preuve | ✅ Réel | `saveEvidence` | `w = fiabilité × pertinence` | Dépend d'une pertinence LLM non validée | Documenter la semi-détermination | P2 |
| Indépendance | ✅ Réel | `qcv-status.ts` | union-find domaine + `quote_hash` | Ne détecte pas les **reformulations** | Similarité sémantique en roadmap | P2 |
| Score QCV | ✅ Réel | `qcv-status.ts` | `E = Σ(w·p)/Σw` | Seuils non configurables (0.4/0.1/−0.4) | Rendre les seuils paramétrables | P2 |
| Statut + motif | ✅ Réel | `qcv-status.ts` | 5 statuts + motifs | — | — | — |
| Exception source officielle | ✅ Réel | `qcv-status.ts` | `allowSingleOfficial` | — | — | — |
| Recalcul QCV | ✅ Réel | `updateHypothesisEvaluation` | à chaque enrichissement | Peut écraser sans garde-fou de version | Vérifier `analysis_version` | P2 |
| Lecture preuves | ✅ Réel (read-only) | `evidence.service.ts` | `exploitable` calculé à la lecture | Drapeau recalculé, non rétroactif | Documenter | P3 |

### 1.6 Signaux et insights

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Tendances | ✅ Réel | `trend-detection.service.ts` | 30j vs 30j, `>20%` | `sources` non alimenté dans la map, recalculé ensuite | Corriger la map | P2 |
| Signaux faibles | ✅ Réel, **buggé** | `weak-signal.service.ts` | `0.3n+0.3g+0.25c+0.15f` | `entityType` toujours `TOPIC` ; `itemIds` = timestamps ; `deleteMany` détruit l'historique | Corriger les 3 bugs | P1 |
| Anomalies | ✅ Réel | `anomaly-detection.service.ts` | ratios vs baseline | Pas de test de significativité | Ajouter z-score/IC | P2 |
| Insights d'hypothèse | ✅ Réel | `hypothesis-insight.service.ts` | fondé sur QCV | — | — | — |
| Génération d'insights | ✅ Réel | `insight-generator.service.ts` | agrégation + `createMany` | `createMany` peut dupliquer si relancé | Upsert / dédup | P2 |
| Orchestration automatique | ❌ Absent | — | — | Tout est manuel | Roadmap | P1 |

### 1.7 Analyse, rapports, alertes, copilote

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Dashboard projet | ✅ Réel | `analyse.service.ts::getProjectDashboard` | sentiments, impacts, entités, topics, sources | Requêtes correctes | — | — |
| `analyseProject` | ⚠️ **Stub** | `analyse.service.ts` | renvoie `analysed: 0` | Aucune analyse produite | Implémenter ou retirer | P1 |
| Méthodes mortes | ⚠️ Dead code | `analyse.service.ts` | `detectSentiment`, `detectTrend`, `extractKeywords` | Jamais appelées | Supprimer (avec autorisation) | P3 |
| Statistiques / résultats | ✅ Réel | `analyse.service.ts` | agrégations SQL | — | — | — |
| Rapport HTML | ✅ Réel | `reports.service.ts` | projet + 50 meilleurs items + QCV | Pas d'appel LLM ; pas de criticité | Enrichir (risques, bruit) | P2 |
| Alertes | ⚠️ Seuils fixes | `alertes.service.ts` | `relevance ≥ 0.8`, `≥0.6 + SUPPORTED`, `CONTRADICTED` | Non configurables, pas de sévérité/dédup | Paramétrer + dédupliquer | P1 |
| Copilote (suggest/refine/generate/chat) | ✅ Réel | `ai-copilot.controller.ts` | prompts inline | Sortie non validée par schéma | Valider la sortie | P2 |
| Pipeline legacy (`EtlService`) | ⚠️ Mort | `etl/` (modèles `RawData`/`WatchResult`) | cron commenté | Double pipeline, endpoint non gardé | Supprimer (avec autorisation) | P2 |

### 1.8 Sécurité et isolation

| Fonctionnalité | État réel | Fichier / service | Formule / logique | Problème | Recommandation | Priorité |
|---|---|---|---|---|---|---|
| Auth JWT | ✅ Réel | `auth/*` | access + refresh | — | — | — |
| Politique mot de passe | ✅ Réel | `auth.utils.ts` | NIST/OWASP | — | — | — |
| Isolation projet | ⚠️ Partielle | `OrgAccessService` | `assertProjectRead/Write` | Tous les controllers ne l'appellent pas | Audit endpoint par endpoint | **P0** |
| Secret JWT de repli | ✅ **Corrigé depuis** | `auth/jwt-secret.ts` | échec au démarrage si `JWT_SECRET` absent (T-2.1) | Constat historique du 2026-12-05 | — | — |
| Validation d'entrée | ⚠️ Légère | DTO | `ValidationPipe` global | DTO minimalistes | Compléter les DTO | P2 |
| Secrets dans `.env` | ⚠️ Risque | `.env` | clés réelles | Ne pas committer / rotation | Vérifier `.gitignore` + vault | **P0** |

---

## 2. Separation des notions (exigence méthodologique)

| Notion | Où elle vit réellement | Ne pas confondre avec |
|---|---|---|
| **Pertinence** | `EnrichedItem.relevance_score` (LLM) | Fiabilité, crédibilité, criticité |
| **Fiabilité de source** | `SourceRegistry` A–E | Pertinence du document |
| **Crédibilité du contenu** | ❌ absente | Fiabilité de source |
| **Criticité** | ❌ absente | `Anomaly.severity`, `hypothesis_impact` |
| **Force du signal** | `WeakSignal.score`, `TrendPoint` | QCV, pertinence |
| **Bruit** | ❌ absent comme indicateur | Compteur de doublons |
| **Conclusion d'hypothèse** | `HypothesisEvaluation` (QCV) | `confidence_score` (LLM) |

---

## 3. Audit du dossier `entity` / `entities`

**Conclusion : aucun dossier `entity` ou `entities` n'existe dans le code applicatif de
VeilleAI. Rien à supprimer.**

Vérifications :

```
find backend/src backend/test frontend/src -iname '*entit*'                       → rien
find . -type d \( -name entities -o -name entity \) -not -path '*/node_modules/*'  → rien
grep -rE '@Entity|typeorm|EntityRepository' backend/src frontend/src              → aucun
```

- Le backend utilise **Prisma**, pas TypeORM : il n'y a pas de classes « entity ».
- Le mot « entity » n'apparaît que comme **donnée** :
  - `EnrichedItem.entities Json?` (champ JSON) ;
  - `UserActivityLog.entityType` / `entityId` ;
  - `TrendPoint.entity_name` / `entity_type` ;
  - `WeakSignal.entity_name` / `entity_type` ;
  - types frontend correspondants.
- Les dossiers `entities` trouvés sont tous dans `node_modules` :
  - `entities` (paquet npm d'encodage HTML, dépendance transitive de `cheerio`/`rss-parser`) ;
  - gabarit `@nestjs/schematics/.../entities/` (génération uniquement) ;
  - `@reduxjs/toolkit/src/entities/` dans `frontend/node_modules` (**non importé** par le
    frontend, dépendance résiduelle).

**Décision** : ne rien supprimer. Les champs `entities`/`entity_*` sont des données métier
nécessaires (thèmes/entités des tendances et signaux faibles) et doivent être conservés.

---

## 4. Audit des hardcodes (hors tests)

| Hardcode | Fichier | Nature | Verdict |
|---|---|---|---|
| 24 noms de pays | `qualification/geo-matcher.ts` | **Comportement runtime** | À externaliser (config projet) |
| `hotellerie`, `algerie` (commentaire) | `common/text-normalize.ts` | Commentaire | Sans effet |
| Sources tunisiennes (seed) | `scripts/seed-source-registry.js` | **Données de seed** | Neutraliser ou documenter comme exemple |
| `GRADE_SCORES` (double) | `source-registry.service.ts` + seed | Constante dupliquée | Factoriser |
| Défauts QCV (double) | `qcv-status.ts` + `source-registry.service.ts` | Constante dupliquée | Factoriser |
| Seuils QCV `0.4/0.1/−0.4` | `qcv-status.ts` | Comportement | Paramétrable souhaitable |
| Poids qualification `0.5/0.2/0.3` | `qualification-config.ts` | Comportement | Acceptable (documenté) |
| Seuils alertes `0.8/0.6` | `alertes.service.ts` | Comportement | Paramétrable souhaitable |
| Seuils tendance `±20 %` | `trend-detection.service.ts` | Comportement | Acceptable |
| Seuils signal `0.3` et poids | `weak-signal.service.ts` | Comportement | Acceptable |
| Seuils anomalie `1.5/0.2/3` | `anomaly-detection.service.ts` | Comportement | Acceptable |
| Modèle Ollama `'mistral'` | `ai-enrichment.service.ts` | Repli | Acceptable (env) |
| `SECRET_KEY_SUPER_FORTE` | ~22 modules | **Faille** | Corriger (P0) |

**Aucun** « Booking », « Expedia », « Traveltodo », « tourisme » n'existe dans le code de
production hors tests/docs. La checklist `docs/PLAN_AMELIORATION_VEILLEAI.md:92` est donc
**fausse** pour `geo-matcher.ts` (Algérie/France/Tunisie/Maroc) et `text-normalize.ts`.

---

## 5. Métriques automatiques vs annotation humaine

### 5.1 Automatiques (déjà calculables sans vérité terrain)

- preuves vérifiées / exploitables / exclues ;
- sources indépendantes ;
- score QCV + statut + motif ;
- variations de tendance ;
- score de signal faible ;
- alertes ;
- compteur de doublons de collecte.

### 5.2 Nécessitant une annotation humaine (absentes)

| Métrique | Dénominateur explicite | État |
|---|---|---|
| Précision de qualification | documents `KEEP` prédits | ❌ |
| Rappel de qualification | documents pertinents annotés | ❌ |
| F1 | — | ❌ |
| Précision de la pertinence LLM | items jugés pertinents | ❌ |
| Taux de bruit | items collectés | ❌ |
| Faux positifs de citation | citations acceptées | ❌ |
| Accord inter-annotateurs | paires annotées | ❌ |

**Règle** : aucune de ces métriques ne doit être publiée sans dénominateur et sans protocole
d'annotation (voir `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md` §4).

---

## 6. Rôles réels de Mistral et Groq

| Question | Réponse constatée |
|---|---|
| Qui appelle Mistral ? | `LlmProviderService` si `MISTRAL_API_KEY` présent |
| Qui appelle Groq ? | `LlmProviderService` si Mistral échoue/absent et `GROQ_API_KEY` présent |
| Tâches spécialisées ? | **Non** : mêmes prompts (enrichissement + copilote) |
| Modèles | `mistral-large-latest`, `llama-3.3-70b-versatile` |
| Ollama | Dernier repli local (`OLLAMA_MODEL`, défaut `mistral`) |
| Traçabilité | `EnrichedItem.model_used` (niveau item), **pas** au niveau preuve |
| Retries | 429 / 5xx (Mistral, Groq) |
| Température | 0.3 |

---

## 7. Tests exécutés (lecture + exécution non destructive)

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit` | ✅ 0 erreur |
| `npm run build` | ✅ OK |
| `npx jest src/qualification --runInBand` | ✅ 9 suites / 28 tests |
| `npx jest --runInBand` (complet) | ⚠️ 16 suites OK, **1 échec préexistant** : `scheduler.service.spec.ts` (DI `PrismaService`/`CollectionManager` manquante) → 60/61 tests |
| `frontend` | ❌ aucun test configuré |

> **Mise à jour 2026-12-07 (T-0.7)** : l'échec `scheduler.service.spec.ts` a été corrigé ;
> la suite complète est passée à **21 suites / 100 tests, 100 %** (rejouée lors du
> checkpoint, voir `ETAT_AVANCEMENT_VEILLEAI.md` §1). Le tableau ci-dessus reste le
> constat de l'audit du 2026-12-05.

**Constat** : la suite complète n'est pas verte ; l'échec est connu et documenté dans
`.github/workflows/ci.yml`. La suite d'intégration qualification `08` est **ignorée** sans
base locale (`TEST_DATABASE_URL` / `.env.dev`).

---

## 8. Synthèse des priorités

| Priorité | Nombre | Exemples |
|---|---:|---|
| **P0** | 2 restants (+1 corrigé) | Validation schéma LLM ; isolation projet sur tous les endpoints ; ~~secret JWT de repli~~ (**T-2.1 `DONE`**) |
| **P1** | ~15 | Brancher qualification ; externaliser la géo ; corriger signaux faibles ; OCR ; orchestrateur ; seuils d'alerte ; fidélité `claim`/citation ; traçabilité modèle par preuve |
| **P2** | ~15 | Segmentation paragraphe ; similarité sémantique ; statistiques de significativité ; validation copilote ; dédup scopée ; rapport enrichi |
| **P3** | ~5 | Nettoyage dead code ; suppression pipeline legacy (avec autorisation) ; uniformisation constantes |

---

## 9. Ce qui ne doit pas être touché sans autorisation

- Suppression du pipeline legacy (`EtlService`, `RawData`, `WatchResult`).
- Suppression des méthodes mortes de `analyse.service.ts`.
- Toute modification de schéma Prisma ou migration.
- Tout backfill de données réelles.
- Toute correction de code : les problèmes listés restent dans la **roadmap**, non appliqués
  pendant cette mission.

---

## 10. Renvois

- Fonctionnel : `FONCTIONNEL_VEILLEAI.md`
- Méthodologie : `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- Formules : `FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- Architecture : `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- Roadmap : `ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
