# Contexte d'exécution VeilleAI — état réel et plan (P2b/P3)

> **⚠️ Document historique (2026-12-06).** Les statuts sont désormais suivis dans
> [`ETAT_AVANCEMENT_VEILLEAI.md`](./ETAT_AVANCEMENT_VEILLEAI.md) (tâches
> `T-5.x`), et la planification dans
> [`ROADMAP_GLOBALE_VEILLEAI.md`](./ROADMAP_GLOBALE_VEILLEAI.md). Ce document reste
> la référence détaillée du contexte P2b/P3.

> Source de vérité opérationnelle pour reprendre sans perte de contexte.
> Complète : `docs/PLAN_AMELIORATION_VEILLEAI.md`, `docs/P3_AUDIT_SCHEMA_VEILLEAI.md`, `docs/P3_1_MIGRATION_FONCTIONNEL_TECHNIQUE.md`, `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`, `docs/P3_2_BACKFILL_PROJECT_KEYWORDS_2026-12-04.md`, `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md`, `docs/BRIEF_UX_EVALUATION_COEUR_METIER_VEILLEAI.md`, `docs/AUDIT_UX_COEUR_METIER_VEILLEAI_2026-12-04.md`.
> Mode : **local uniquement**. Aucun commit/push, aucune modif prod, aucune suppression de données sans autorisation explicite.

## 1. Où on en est (réel)

### Terminé (vérifié localement)
- **P2b clôturé (2026-12-03)** : E1/E2/E6.
  - E1 : la confiance LLM n'est plus une conclusion QCV (stockée seulement pour audit interne). Rapport/insights/UI basés sur QCV + motif + preuves exploitables/exclues + sources indépendantes.
  - E2 : `UNKNOWN` visible et distinct de C ; API preuves `GET /projects/:projectId/evidence` + `GET /projects/:projectId/evidence/summary` ; onglet « Preuves ».
  - E6 : `exploitable_evidence_count` / `excluded_low_relevance_count` stockés + affichés (API/UI/rapport/insights).
- Migration additive `20261203140000_qcv_evidence_visibility` appliquée localement. Backfill idempotent `backend/scripts/backfill-qcv-visibility.js` exécuté (1 mise à jour, 0 inchangée).
- Vérification réelle projet `78232924-3c2b-4a02-9fa6-9c37c4dfa5d1` : 4 preuves, toutes `UNKNOWN`, 4 vérifiées, 0 exploitable, 4 exclues (pertinence 0,1–0,3 < 0,5), 2 sources indépendantes (total), 0 évaluée. Hypothèse test `1954c94e-d4bf-415c-92af-385b94a76c7b` : `NEEDS_MORE_RESEARCH`, `status_reason=LOW_RELEVANCE_ONLY`, `weighted_score=null`.
- Tests P2b : `npx jest src/ai-enrichment src/source-registry src/evidence src/insight-engine --runInBand` → 5 suites / 20 tests OK. `npx tsc --noEmit` backend et frontend OK. Suite complète antérieure 28/29 (1 échec préexistant `scheduler.service.spec.ts` DI `PrismaService`).

### P3.1 — migration appliquée localement (2026-12-04, autorisation explicite)
- Audit données/contraintes/index/services effectué avant migration.
- Sauvegarde pré-application : `/tmp/opencode/veille_db_pre_p3_1_apply_20261204_170020.sql` (372 Ko), SHA-256 `792c507bfca9da50c0ab07ffc898b17631c29d005d726ab09eda67c0ec4bca7a`.
- Migration appliquée : `20261204170000_p3_qualification_schema`, SQL additif SHA-256 `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28` (identique au SQL préparé/validé).
- Migration conservée pour la prod : `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql` (même SHA-256).
- Vérifié après application : 8 enums, 3 tables (`ProjectKeyword`, `Competitor`, `DocumentQualification` vides), colonnes `Project`/`ProjectPerimeter`, FK composite `ON DELETE RESTRICT`, self-FK `SET NULL`, index attendus, aucune contrainte UNIQUE `(project_id, processed_item_id)`.
- Volumes métier identiques avant/après. `prisma validate` / `generate` OK, `migrate status` à jour (15 migrations).
- **Particularité tracée** : enregistrement `_prisma_migrations` par insertion SQL contrôlée après succès (URL `.env` `db:5432` non joignable depuis l'hôte). À ne pas reproduire : utiliser `prisma migrate deploy` en prod. Détail : `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`.

## 2. Décision de schéma P3.1 (figée et appliquée)

Règles : additif uniquement ; pas de doublon (`Scope` gelé, `ProjectPerimeter` étendu, `CollectionPlanKeyword` ≠ `ProjectKeyword`, `ProjectStakeholder` ≠ `Competitor`) ; `auto_exclude=false` ; `gate_collection=false` ; aucune suppression/réécriture historique.

### ProjectKeyword (nouveau)
- `project_id` FK cascade ; `phrase`, `normalized_phrase` ; `group` REQUIRED/CONTEXT/EXCLUDED ; `weight` default 1 ; `language` default `und` ; `aliases[]` ; `match_mode` CONTAINS/WORD/EXACT default WORD ; `source` MANUAL/BACKFILL ; `is_active` ; timestamps.
- `@@unique([project_id, normalized_phrase, group, language])`, `@@index([project_id, group, is_active])`.
- P3.2 : backfill idempotent `Project.keywords` (String[]) -> `ProjectKeyword` CONTEXT, sans suppression.

### ProjectPerimeter (étendu, référence unique)
- Ajouts : `normalized_value?`, `aliases[] default []`, `level?` (COUNTRY/REGION/CITY/MARKET/CUSTOM), `iso_code?`, `is_active default true`.
- Aucun dictionnaire géographique global codé en dur ; alias/niveau déclarés par projet.

### Competitor (nouveau)
- `project_id` FK cascade ; `name`, `normalized_name` ; `aliases[]` ; `type` DIRECT/INDIRECT ; `website?` ; `is_active` ; timestamps.
- `@@unique([project_id, normalized_name])`, `@@index([project_id, type, is_active])`.

### DocumentQualification (nouveau, append-only, multi-projets)
- FK composite `(project_id, processed_item_id) -> ProcessedItem(project_id, id)` `ON DELETE RESTRICT ON UPDATE CASCADE` : empêche le cross-projet et protège l'historique. Pas de relation directe vers `Project` (évite la réutilisation de `project_id` dans deux FK Prisma).
- `decision` KEEP/REVIEW/EXCLUDE ; `geo_decision` DIRECT/INDIRECT/OUT_OF_SCOPE/UNKNOWN.
- Scores : `relevance_score`, `keyword_score`, `geo_score`, `competitor_score`.
- Traces : `found_required/context/excluded/perimeters/competitors[]`, `matches?`, `reasons` JSON.
- Config/snapshot : `config_version` default 1, `config_hash`, `config_snapshot`, `trigger` MANUAL/COLLECTION/RECONFIGURATION.
- Historisation : `supersedes_id?` self-relation `onDelete SetNull` ; **PAS d'unique (project_id, processed_item_id)** (on garde l'historique).
- Index : `(project_id, processed_item_id, evaluated_at)`, `(project_id, decision, evaluated_at)`, `(project_id, geo_decision, evaluated_at)`, `(supersedes_id)`.
- `ProcessedItem` gagne seulement la relation inverse `qualifications`.

### Project (additif)
- `qualification_config Json?`, `qualification_config_version Int @default(1)`.
- Défauts métier P3 : `auto_exclude=false`, `gate_collection=false`.

### Règles moteur (P3.3, conservatrices)
- `REQUIRED` absent / `EXCLUDED` trouvé / geo `UNKNOWN` / conflit => `REVIEW` (pas exclusion auto).
- `EXCLUDE` seulement si règle explicite projet l'autorise — désactivée en P3.
- Même contenu peut être KEEP pour projet A et REVIEW pour projet B ; aucune décision/score partagé entre projets.

## 3. Ce qui est fait / en cours / reste à faire

### Fait
- [x] S0/P0/P1/P2/P2b (local, vérifié).
- [x] Audit P3.1 + sauvegarde DB + proposition schéma documentée.
- [x] Brief UX/évaluation cœur métier conservé (`docs/BRIEF_UX_EVALUATION_COEUR_METIER_VEILLEAI.md`).
- [x] **P3.1 appliquée localement** (migration `20261204170000_p3_qualification_schema`, sauvegarde préalable, vérifications OK, migration conservée pour la prod).
- [x] Audit post-P3.1 lecture seule (`docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md`).
- [x] Correctif chemins endpoints frontend sources/mots-clés (`frontend/src/services/api.ts`) + `tsc --noEmit` OK (test d'intégration HTTP restant).
- [x] CI GitHub Actions préparée (`.github/workflows/ci.yml`), non exécutée (aucun push).
- [x] **P3.2 backfill exécuté localement** : `backend/scripts/backfill-project-keywords.js`, 6 `ProjectKeyword` `CONTEXT/BACKFILL` créés, 0 `MANUAL` avant/après, 0 doublon, idempotence vérifiée (2e passage : 0 création), données métier inchangées, `prisma validate` OK. Rapport : `docs/P3_2_BACKFILL_PROJECT_KEYWORDS_2026-12-04.md`.

### En cours
- [ ] **Plan P3.3 validé (D1–D7) le 2026-12-04, précisions A/B/C intégrées** ; **attente de l'autorisation explicite d'implémentation**. Aucune exécution P3.3/P3.4 sans feu vert.
- [x] Plan technique P3.3 rédigé puis révisé (sans code) : `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md` — architecture pure/service, règles de décision, scores, `config_hash` canonique, empreinte documentaire, concurrence, 9 tests, décisions validées.

### À faire (ordre imposé)
- [x] **P3.2 backfill** : script idempotent `Project.keywords` -> `ProjectKeyword` (CONTEXT, BACKFILL) ; double exécution = aucun doublon ; ne pas écraser les entrées `MANUAL`, ne rien supprimer.
- [ ] **P3.3 moteur de qualification** (pur, multi-projets) + 9 tests obligatoires. La liste normative des 9 tests et les règles de décision sont dans `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md` (§11) ; les exigences initiales restent couvertes :
  1. deux projets qualifient différemment le même contenu → plan test 7 (isolation concurrents) + test 1 ;
  2. alias géographiques reconnus → plan test 6a ;
  3. aucun périmètre importé d’un autre projet → plan tests 1 et 6d ;
  4. `EXCLUDED` → `REVIEW` par défaut → plan test 4 ;
  5. géographie `UNKNOWN` → `REVIEW` → plan test 6c ;
  6. `REQUIRED` absent n’exclut pas → plan tests 3 et 5 ;
  7. nouvelle config conserve l’ancienne qualification → plan test 8 ;
  8. backfill deux fois sans doublon → **déjà prouvé P3.2** (idempotence) ;
  9. aucun document ni historique supprimé → plan test 8 (append-only) + test 1.
- [ ] **P3.4 API + UI** de configuration qualification (seulement après moteur validé). Garder `auto_exclude=false` et `gate_collection=false`.
- [ ] Vérification finale P3 : tests ciblés backend/frontend, `tsc --noEmit`, migrations, données locales, mise à jour docs (`PLAN_AMELIORATION_VEILLEAI.md`, `MODIFICATIONS_VEILLEAI.md`, doc fonctionnelle/convention si nécessaire), bilan terminé/restant.
- [ ] Puis **P7** (bruit/statuts/raisons/taux) -> P8 -> P4 -> P9 -> P10 -> P11 -> P12 -> P6 -> P13 (voir plan).

### Explicitement hors périmètre maintenant
- P4, P7+ (sauf cadrage doc) ; automatisation des retries (E5 non résolu) ; exclusion/gate auto ; rapport final avant consolidation cœur métier.
- E3 (historique overrides) / E4 (`qcv_config` configurable UI) après P3 ; E7 lié à P9.

## 4. Risques / limites connues

- `RawItem.hash` unique global : ingestion actuelle ne peut pas créer deux RawItem pour le même article dans deux projets. Test multi-projets P3.3 devra utiliser deux `ProcessedItem` de contenu identique appartenant à deux projets distincts (ou stratégie documentée) ; partage physique RawItem inter-projets = risque suivi.
- `confidence` LLM conservée en base mais non concluante.
- Seuils QCV encore codés jusqu’à E4 ; overrides source non historisés (E3) ; syndication = citation exacte seulement.
- Aucune preuve réelle avec snapshot registre à ce jour ; retries non automatisés.
- Prod injoignable ; Gmail/Google Alerts bloqué manuellement ; Mistral 402 ; Groq quota ; Ollama arrêté.

## 5. Commandes utiles (local)

```bash
# DB (psql non installé sur l'hôte)
docker exec veille-db-1 psql -U eya -d veille_db -c "..."

# Sauvegarde
docker exec veille-db-1 pg_dump -U eya veille_db > /tmp/opencode/veille_db_pre_p3_YYYYMMDD.sql

# Backend (prisma/migrations) — utiliser localhost:5434 côté hôte
cd workSpace/veille/backend
# mot de passe : voir backend/.env (non versionné)
DATABASE_URL="postgresql://eya:<mot_de_passe_local>@localhost:5434/veille_db?schema=public" npx prisma migrate status
npx tsc --noEmit
npx jest src/ai-enrichment src/source-registry src/evidence src/insight-engine --runInBand

# Frontend
cd workSpace/veille/frontend
npx tsc --noEmit
```

## 6. Prochaine action attendue

1. **Plan P3.3 validé** (`docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md`) : D1–D5 validées, D6 validée sous condition (empreinte contenu + concurrence), D7 validée sous réserve (seuil diagnostic, dimensions non configurées neutralisées). **Attendre l'autorisation explicite d'implémentation.**
2. P3.3 : moteur pur + service append-only + 9 tests, sans toucher schéma/collecte/upload/endpoints.
3. Puis P3.4 (API/UI) après validation du moteur.
4. En parallèle (chantiers séparés, après accord) : test d'intégration HTTP endpoints sources/mots-clés, validation CI sur GitHub après push autorisé, correction transactionnelle du remplacement PDF.
