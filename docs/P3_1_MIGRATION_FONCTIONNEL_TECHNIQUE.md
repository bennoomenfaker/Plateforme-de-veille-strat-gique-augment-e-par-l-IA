# P3.1 — Documentation fonctionnelle et technique (migration appliquée localement)

> **Date** : 2026-12-04  
> **Statut** : P3.1 appliquée sur la base **locale** uniquement. P3.2/P3.3/P3.4 non démarrés. Aucun commit/push.  
> **Documents liés** : `docs/P3_AUDIT_SCHEMA_VEILLEAI.md` (audit/proposition), `docs/P3_1_AUDIT_POST_MIGRATION_2026-12-04.md` (audit post-migration), `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md` (état d'exécution), `docs/PLAN_AMELIORATION_VEILLEAI.md` (plan).

## 1. Documentation fonctionnelle

### 1.1 Ce que P3.1 apporte (fondation, pas encore d'effet visible)

P3.1 prépare la **qualification multi-projets** des documents collectés : déterminer, pour un projet donné, si un document est dans le périmètre (mots-clés requis/contexte/exclus, géographie, concurrents) et conserver la décision avec sa traçabilité.

**Aucun changement de comportement utilisateur en P3.1** :
- pas de nouvelle règle d'exclusion automatique ;
- pas de nouveau moteur de décision ;
- pas de backfill des mots-clés existants ;
- pas de nouvelle API/UI de configuration ;
- `auto_exclude` et `gate_collection` restent désactivés par défaut.

### 1.2 Concepts métier préparés

| Concept | Rôle fonctionnel |
|---|---|
| `ProjectKeyword` | Mots-clés **du projet** (et non d'un plan de collecte), répartis en `REQUIRED` / `CONTEXT` / `EXCLUDED`, avec poids, alias, langue et mode de correspondance. |
| `ProjectPerimeter` (étendu) | Périmètres géographiques/segmentés du projet, avec valeur normalisée, alias, niveau (`COUNTRY`/`REGION`/`CITY`/`MARKET`/`CUSTOM`), code ISO et activation. |
| `Competitor` | Concurrents déclarés du projet (nom, alias, `DIRECT`/`INDIRECT`), distincts des acteurs organisationnels `ProjectStakeholder`. |
| `DocumentQualification` | Décision historique de qualification d'un document pour un projet : `KEEP` / `REVIEW` / `EXCLUDE`, décision géographique, scores, traces, configuration utilisée (version + hash + snapshot), chaîne d'historique `supersedes_id`. |
| `Project.qualification_config` | Réglages de qualification par projet (JSON) + version. Valeurs par défaut conservatrices. |

### 1.3 Règles métier prévues (P3.3, non actives)

- `REQUIRED` absent → `REVIEW` (pas d'exclusion automatique).
- `EXCLUDED` trouvé → `REVIEW` par défaut.
- Géographie `UNKNOWN` → `REVIEW`.
- `EXCLUDE` seulement si une règle explicite du projet l'autorise (désactivé en P3).
- Même document peut être `KEEP` pour un projet et `REVIEW` pour un autre : aucune décision partagée entre projets.

## 2. Documentation technique

### 2.1 Migration

- **Nom** : `20261204170000_p3_qualification_schema`
- **Fichier conservé** : `backend/prisma/migrations/20261204170000_p3_qualification_schema/migration.sql`
- **SHA-256** : `71ec3ba68acd2f9c660d071137dee72d5ad6bf1f5f247ecafeab9b1e32db1d28`
- **Nature** : strictement additive (aucun `DROP`, `DELETE`, `TRUNCATE`, `UPDATE`, `ALTER COLUMN` destructif).
- **Contenu** :
  - 8 enums : `KeywordGroup`, `KeywordMatchMode`, `KeywordSource`, `CompetitorType`, `PerimeterLevel`, `QualificationDecision`, `GeoDecision`, `QualificationTrigger`.
  - `Project` : `qualification_config` (JSONB, nullable), `qualification_config_version` (int, default 1, NOT NULL).
  - `ProjectPerimeter` : `normalized_value`, `aliases[]`, `level`, `iso_code`, `is_active`.
  - Tables : `ProjectKeyword`, `Competitor`, `DocumentQualification`.
  - `ProcessedItem` : `@@unique([project_id, id])` + relation inverse `qualifications`.
- **Contraintes clés** :
  - `DocumentQualification(project_id, processed_item_id) -> ProcessedItem(project_id, id)` `ON UPDATE CASCADE ON DELETE RESTRICT`.
  - `DocumentQualification.supersedes_id -> DocumentQualification(id)` `ON DELETE SET NULL`.
  - Aucun `UNIQUE(project_id, processed_item_id)` sur `DocumentQualification` (historique conservé).

### 2.2 Sauvegarde et application (local)

- Sauvegarde : `/tmp/opencode/veille_db_pre_p3_1_apply_20261204_170020.sql` (372 Ko), SHA-256 `792c507bfca9da50c0ab07ffc898b17631c29d005d726ab09eda67c0ec4bca7a`.
- Application : `docker exec -i veille-db-1 psql -U eya -d veille_db -v ON_ERROR_STOP=1 -f - < <sql>`, exit 0.
- Volumes métier identiques avant/après (Project 1, RawItem 25, ProcessedItem 25, Evidence 4, ProjectPerimeter 4, CollectionPlanKeyword 6, EnrichedItem 25, SourceRegistry 4, EnrichedItemVersion 19).
- Tables P3 vides après migration (`ProjectKeyword=0`, `Competitor=0`, `DocumentQualification=0`).
- `prisma validate` et `prisma generate` OK ; `prisma migrate status` : `Database schema is up to date!` (15 migrations).

### 2.3 Particularité `_prisma_migrations`

L'enregistrement de la migration a été fait par **insertion SQL contrôlée** après succès de l'application, car `prisma migrate resolve --applied` ne pouvait pas s'authentifier depuis l'hôte (URL `.env` `db:5432`, inaccessible hors réseau Docker). Le checksum enregistré est le SHA-256 du fichier migration.

> **Règle pour la production** : ne pas reproduire cette méthode. Utiliser `prisma migrate deploy` (ou `migrate resolve --applied` si réellement nécessaire) avec une `DATABASE_URL` accessible depuis l'environnement d'exécution, après sauvegarde et vérification de l'état des migrations.

### 2.4 Procédure de déploiement production (à faire plus tard, après autorisation)

> ⚠️ `prisma migrate deploy` applique **toutes les migrations en attente**, pas seulement P3.1. Si la production n'a pas encore les migrations P2/P2b (`20261202192919`, `20261203120000`, `20261203140000`), elles seront appliquées dans le même passage. Vérifier et valider l'écart avant.

1. Sauvegarde complète de la base de production (fichier non vide + SHA-256 conservé).
2. Vérifier que la production est au même état de migrations antérieur (les 14 migrations déjà appliquées localement avant P3.1), sinon analyser l'écart avant toute action.
3. Vérifier que le dossier `backend/prisma/migrations/20261204170000_p3_qualification_schema/` est bien présent dans la version déployée.
4. Lancer `npx prisma migrate deploy` avec la `DATABASE_URL` de production.
5. Vérifier : 8 enums, 3 tables, colonnes, FK composite `RESTRICT`, index, compteurs métier inchangés, ligne `_prisma_migrations` terminée.
6. `npx prisma generate` dans l'environnement de build/déploiement.
7. Ne pas lancer P3.2/P3.3 sans autorisation distincte.

### 2.5 Impacts et risques connus

| Point | Impact | Statut |
|---|---|---|
| `upload.service.ts` (`deleteUpload`) | Supprime `EnrichedItem` avant de supprimer `ProcessedItem` ; avec `RESTRICT`, la suppression échouera si le document est qualifié, après avoir déjà supprimé des enrichissements (pas de transaction). | **À corriger dans un chantier séparé** avant usage réel du remplacement de PDF. Non modifié en P3.1. |
| `RawItem.hash` unique global | Ingestion ne peut pas créer deux `RawItem` pour le même article dans deux projets. Test multi-projets P3.3 = deux `ProcessedItem` de contenu identique sur deux projets. | Inchangé, risque suivi. |
| Endpoints sources/mots-clés (frontend) | Chemins corrigés dans `frontend/src/services/api.ts` ; `tsc` OK mais **pas de test d'intégration HTTP**. | À vérifier manuellement. |
| CI GitHub Actions | Workflow préparé, jamais exécuté (aucun push). | À valider après push autorisé. |
| `Project.keywords` (String[]) | Coexiste avec `ProjectKeyword` jusqu'à P3.2/P3.4 ; pas de double écriture en P3.1. | Attendu. |

## 3. Suivi : fait / en cours / à faire / bloqué

### Fait
- [x] Audit P3.1 + sauvegarde + proposition de schéma.
- [x] Validation technique + autorisation explicite.
- [x] Migration P3.1 appliquée localement, vérifiée, migration conservée pour la prod.
- [x] Audit post-migration lecture seule.
- [x] Correctif chemins endpoints sources/mots-clés (frontend).
- [x] CI GitHub Actions préparée.
- [x] Documentation fonctionnelle/technique mise à jour.

### En cours
- [ ] Attente d'autorisation explicite pour **P3.2** (backfill des mots-clés). Aucune exécution en cours.

### À faire
- [ ] **P3.2** : backfill idempotent `Project.keywords` → `ProjectKeyword` (`CONTEXT`, `BACKFILL`), sans écraser `MANUAL`, sans suppression ; double exécution = aucun doublon.
- [ ] **P3.3** : moteur de qualification multi-projets + 9 tests obligatoires.
- [ ] **P3.4** : API + UI de configuration qualification (après moteur validé).
- [ ] Test d'intégration HTTP des endpoints sources/mots-clés.
- [ ] Validation réelle de la CI après push autorisé.
- [ ] Correction transactionnelle du remplacement PDF (`upload.service.ts`).

### Bloqué (volontairement)
- P3.2/P3.3/P3.4 : en attente d'autorisation explicite.
- Commit/push : non autorisés.
- Production : aucune action tant que le mode reste local ; procédure §2.4 à appliquer plus tard.
