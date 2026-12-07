# P3.3 — Résultat d'implémentation (moteur de qualification)

> **Date** : 2026-12-04
> **Statut** : implémenté en local (P3.3 uniquement), **non commit, non push, non production**.
> **Autorisation** : explicite du demandeur, limitée au plan validé.
> **Plan de référence** : `docs/P3_3_PLAN_TECHNIQUE_ET_TESTS_2026-12-04.md` (SHA-256 `c8c39661ae130208475d66c59d21c9f3964b27d0ba223d323ea6452331b627cf`, 538 lignes).

## Périmètre exécuté

- P3.3 uniquement : moteur pur + service de persistance + module Nest sans controller + 9 tests.
- Aucun P3.4, aucun endpoint, aucune UI, aucun backfill réel, aucun commit/push.

## Fichiers créés

- `backend/src/common/text-normalize.ts`
- `backend/src/qualification/qualification.types.ts`
- `backend/src/qualification/config-canonicalizer.ts`
- `backend/src/qualification/qualification-config.ts`
- `backend/src/qualification/keyword-matcher.ts`
- `backend/src/qualification/geo-matcher.ts`
- `backend/src/qualification/competitor-matcher.ts`
- `backend/src/qualification/scoring.ts`
- `backend/src/qualification/document-fingerprint.ts`
- `backend/src/qualification/qualification.engine.ts`
- `backend/src/qualification/qualification.service.ts`
- `backend/src/qualification/qualification.module.ts`
- `backend/src/qualification/__tests__/test-fixtures.ts`
- `backend/src/qualification/__tests__/01-isolation.spec.ts`
- `backend/src/qualification/__tests__/02-required-direct-keep.spec.ts`
- `backend/src/qualification/__tests__/03-context-only-review.spec.ts`
- `backend/src/qualification/__tests__/04-excluded-disabled-review.spec.ts`
- `backend/src/qualification/__tests__/05-exclude-boundaries.spec.ts`
- `backend/src/qualification/__tests__/06-geography.spec.ts`
- `backend/src/qualification/__tests__/07-competitors-scores.spec.ts`
- `backend/src/qualification/__tests__/08-history-idempotency.spec.ts`
- `backend/src/qualification/__tests__/09-config-hash-normalize.spec.ts`
- `docs/P3_3_IMPLEMENTATION_RESULT_2026-12-04.md` (ce rapport)

## Fichier modifié

- `backend/src/app.module.ts` : enregistrement de `QualificationModule` (sans controller), conformément à D5.

## Architecture effectivement implémentée

- `common/text-normalize.ts` : normalisation de base **identique** à `normalizeForMatch` (apostrophes/guillemets, espaces, trim, minuscules) + folding diacritiques optionnel de comparaison uniquement + helpers `findPhraseOffsets` (WORD/CONTAINS/EXACT), `snippetAt`, `canonicalizeUrl`.
- `qualification.engine.ts` : moteur **pur** (`qualifyDocument(input) -> result`), aucune I/O/DB/date aléatoire. Assemble keyword/geo/competitor matchers, scoring, raisons et décision.
- `qualification-config.ts` : `buildEffectiveConfig` (défauts conservateurs), `buildConfigSnapshot` (ids inclus, audit), `buildConfigHashPayload` (sémantique, ids exclus) + `computeConfigHash`.
- `document-fingerprint.ts` : empreinte SHA-256 canonique du contenu documentaire stable (titre + contenu + langue + published_at ISO UTC + URL canonique + source_type + source_name). Métadonnées instables exclues.
- `qualification.service.ts` : persistance append-only. Vérifie l'appartenance projet/document (`findFirst` par `id + project_id`), charge la config active (keywords/perimeters/competitors), prépare snapshot/hash/fingerprint, puis transaction : `pg_advisory_xact_lock(hashtext(...))` **avant** lecture du latest, comparaison `config_hash + document_fingerprint` → no-op ou `create` avec `supersedes_id`. Aucun `update/delete` sur `DocumentQualification`.
- `qualification.module.ts` : module Nest exportant le service, **sans controller**.

## Règles métier implémentées

- `CONTEXT` seul ne produit jamais `KEEP` (test 3).
- Sans `REQUIRED` configuré : `REVIEW` + raison `NO_REQUIRED_CONFIGURED` (sévérité `CONFIG`), message non alarmant, scores/preuves calculés (D1/A).
- `KEEP` uniquement si signal fort (`REQUIRED` trouvé) **et** géographie `DIRECT` (ou `INDIRECT` seulement si option explicitement activée, désactivée par défaut).
- Conflit `REQUIRED` + `EXCLUDED` → `REVIEW` (`CONFLICT_REQUIRED_EXCLUDED`, bloquant).
- `EXCLUDE` uniquement si `auto_exclude=true`, EXCLUDED présent, **aucun** REQUIRED, géo **non DIRECTE**. Sinon `REVIEW` avec `wouldExclude` si pertinent.
- D6 : empreinte contenu stable ; no-op si même config + même empreinte ; nouvelle ligne si config ou contenu change ; verrou consultatif avant lecture, tenu jusqu'au commit ; concurrence couverte.
- D7 : `diagnostic_relevance` (0,35) = classement/diagnostic uniquement (`LOW_RELEVANCE` INFO, jamais bloquant). Aucune décision `KEEP`/`EXCLUDE` ne dépend du score.
- Dimensions non configurées neutralisées (poids renormalisé), raisons `*_NOT_CONFIGURED` / `NO_QUALIFICATION_CONFIGURATION` ; jamais un score 0 artificiel.
- Accents neutralisés au matching uniquement (`accentInsensitive` par défaut), `normalized_phrase` stocké inchangé.
- `config_hash` = SHA-256 du JSON canonique sémantique (ids/created_at/updated_at/libellés non décisionnels exclus) ; inclut `engine_version`.

## Résultats des 9 tests

Commande : `npx jest src/qualification --runInBand` (backend)

| # | Test | Résultat |
|---|---|---|
| 1 | Isolation inter-projets (négatif) | **PASS** (2 assertions : NotFound + aucune transaction) |
| 2 | REQUIRED + géographie DIRECT → KEEP | **PASS** |
| 3 | « Tunisie » seul (CONTEXT) → REVIEW | **PASS** |
| 4 | EXCLUDED + `auto_exclude=false` → REVIEW | **PASS** |
| 5 | Frontières EXCLUDE / conflits | **PASS** (a,b,c) |
| 6 | Géographie (alias/ISO, hors périmètre, inconnu, non configuré) | **PASS** (a,b,c,d) |
| 7 | Concurrents + scores bornés + dimensions non configurées + déterminisme | **PASS** |
| 8 | Historique/supersedes/idempotence/concurrence/FK composite/rollback | **PASS** (a-h, intégration DB locale) |
| 9 | config_hash canonique + parité normalisation + accents | **PASS** (a-d) |

**Total : 9 suites / 28 tests PASS, 0 échec.**

## TypeScript / build / tests pertinents

- `npx tsc --noEmit` (backend) : **OK** (exit 0).
- `npm run build` (Nest) : **OK**.
- `npx prisma validate` (depuis `backend/`, charge `.env`) : **OK** (`The schema at prisma/schema.prisma is valid`).
- Note : `prisma validate` lancé depuis la racine sans `DATABASE_URL` hôte échoue à résoudre `env("DATABASE_URL")` (`db:5432`) — contrainte d'environnement, non liée à P3.3.

## Vérifications d'intégrité

- `DocumentQualification` : **0** ligne après les tests.
- Projets/rows de test (`t8-*`) : **0** restant (nettoyage afterAll vérifié).
- Données métier inchangées : `Project=1`, `ProjectKeyword=6`, `ProcessedItem=25`, `RawItem=25`.
- Aucune qualification métier réelle insérée.

## Schéma Prisma / migrations

- **Aucune modification P3.3** sur `backend/prisma/schema.prisma` ni sur `backend/prisma/migrations/`.
- `git status` montre `prisma/schema.prisma` modifié et des migrations untracked **préexistants** au worktree (antérieurs à P3.3, hors mon périmètre) ; je ne les ai pas touchés ni inclus.

## Données métier

- Aucune donnée métier modifiée/supprimée (lecture seule pour vérifications ; test 8 a créé puis supprimé ses propres fixtures isolées `t8-*`).

## Écarts / limites assumés

1. **Verrou consultatif** : `pg_advisory_xact_lock` renvoie `void`, ce que Prisma `$queryRaw` ne désérialise pas. Implémentation équivalente : `SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext($1))) AS lock` (même verrou, même portée transactionnelle). Conforme D6.
2. **Folding accents sur les termes** : le plan indiquait le folding au matching ; l'implémentation l'applique aux champs document **et** aux termes keyword/competitor (comparaison uniquement), sans modifier `normalized_phrase` stocké. C'est nécessaire pour satisfaire D2 (« `hotellerie` ↔ `hôtellerie` ») sans altérer les données.
3. **`foundPerimeters`** contient la valeur normalisée (`normalized_value` / nom normalisé) pour rester stable/déterministe ; l'alias/ISO d'origine est conservé dans `matches.perimeters[].matchedTerm`.
4. **`geoDecision` INDIRECT** réservé, jamais émis (D4).
5. Le service n'expose qu'une qualification unitaire (`qualifyDocument`) + préparation/persistance transactionnelle ; pas de CLI `--dry-run` ni d'écriture lot (hors autorisation P3.3, plan §10.4 le classe hors P3.3).
6. Pas de refactor de `ai-enrichment.service.ts` vers `common/text-normalize.ts` (chantier séparé) ; parité prouvée par test 9c.

## Confirmation périmètre

- Aucun P3.4, aucun endpoint/controller, aucune UI.
- Aucune migration, aucune modification de schéma Prisma.
- Aucun backfill réel de `DocumentQualification`.
- Aucun changement de `RawItem.hash`.
- Aucun changement collecte/upload/endpoints.
- Aucune donnée métier modifiée.
- Aucun commit, aucun push.
