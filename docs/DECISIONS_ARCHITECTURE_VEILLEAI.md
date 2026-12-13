# Décisions d'architecture — VeilleAI

> **Date** : 2026-12-06
> **Format** : chaque décision est un ADR court (contexte → décision → conséquences).
> **Statuts** : `ACCEPTÉE` · `REJETÉE` · `PROPOSÉE` · `OUVERTE` · `REMPLACÉE`.
> **Règle** : une décision `ACCEPTÉE` ne se modifie pas silencieusement ; elle est
> remplacée par une nouvelle ADR qui cite l'ancienne.

---

## Index

| ADR | Sujet | Statut |
|---|---|---|
| ADR-001 | Déduplication `RawItem` par projet (`@@unique([project_id, hash])`) | ACCEPTÉE |
| ADR-002 | `RawData` legacy : stratégie A-legacy-min, sans migration | ACCEPTÉE |
| ADR-003 | Gestion typée de `P2002` par cible, jamais de `catch {}` muet | ACCEPTÉE |
| ADR-004 | Aucun backfill de hash (hash déjà basé sur le contenu) | ACCEPTÉE |
| ADR-005 | Migration production interdite jusqu'à sauvegarde restaurable | ACCEPTÉE |
| ADR-006 | Rester sur NestJS/Node pour le cœur ; Python seulement si valeur prouvée | ACCEPTÉE |
| ADR-007 | Playwright en connecteur additionnel, pas en remplacement | PROPOSÉE |
| ADR-008 | Déplacer les jetons vers des cookies `HttpOnly` | PROPOSÉE |
| ADR-009 | Stockage documentaire : disque + volume d'abord, objet ensuite | PROPOSÉE |
| ADR-010 | Redis/BullMQ seulement après l'orchestrateur | PROPOSÉE |
| ADR-011 | Périmètre des migrations en production (5 ensemble ou dédup seule) | ACCEPTÉE (exécution NO-GO) |
| ADR-012 | Référentiel canonique `CH-x` / `T-x.y` pour les tâches | ACCEPTÉE |
| ADR-013 | `auto_exclude` et `gate_collection` désactivés par défaut | ACCEPTÉE |
| ADR-014 | Checkpoint git obligatoire avant toute nouvelle mission | PROPOSÉE |
| ADR-015 | Recollecte des documents perdus : décision métier | OUVERTE |
| ADR-016 | Isolation multi-tenant : défense en profondeur (service → HTTP → RLS) | ACCEPTÉE |

---

## ADR-001 — Déduplication `RawItem` par projet

**Contexte.** `RawItem.hash` était `@unique` globalement. La production stocke
`sha256(title ‖ article_url)` **sans identifiant de projet** (15 819/15 819 lignes
vérifiées). Un même article ne pouvait donc exister que dans **un seul projet** ;
le second projet recevait `P2002`, transformé en « doublon » par un `catch {}` muet.

**Décision.** La contrainte devient `@@unique([project_id, hash])`. L'upload, la
collecte moderne, la collecte legacy et l'ETL sont scopés au projet.

**Conséquences.**
- (+) Un document peut appartenir à N projets, une fois par projet.
- (+) La déduplication intra-projet reste identique (même fonction de hash).
- (−) L'unicité inter-projets n'est plus garantie au niveau base ; c'est voulu.
- (−) La migration doit être appliquée en production (T-0.3) pour être effective.

**Preuves.** `schema.prisma`, migration `20261206150000_dedup_rawitem_project_hash`,
24 tests dédiés, `IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md`.

---

## ADR-002 — `RawData` legacy : A-legacy-min

**Contexte.** Le pipeline legacy (`Source`/`RawData`/`WatchResult`) coexiste avec
`RawItem`. `RawData.contentHash` est globalement unique.

**Décision.** Ne pas migrer `RawData`. Préfixer le hash par `projectId` à l'écriture
(stratégie **A-legacy-min**), sans backfill ni changement de schéma.

**Conséquences.** Le legacy reste fonctionnel sans risque de collision inter-projets ;
il n'est pas modernisé. Sa suppression relève de T-9.6.

**Preuve.** `etl.service.ts`, `IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md` §3.

---

## ADR-003 — `P2002` typé par cible

**Contexte.** `catch { duplicates++ }` comptait toute erreur (panne DB, FK, timeout)
comme un doublon, masquant les pertes.

**Décision.** Vérifier `err instanceof Prisma.PrismaClientKnownRequestError`,
`err.code === 'P2002'` **et** `err.meta.target` attendu (`project_id`, `hash`).
Sinon, l'erreur remonte et le compteur `failed` est incrémenté.

**Conséquences.** Une panne devient visible ; un vrai doublon reste silencieux côté
utilisateur mais est compté. Tests dédiés.

---

## ADR-004 — Aucun backfill de hash

**Contexte.** Question ouverte : faut-il recalculer les hash avec `project_id` ?

**Décision.** Non. Le hash est déjà une empreinte de contenu ; l'ajouter au hash
n'apporterait rien et casserait la reconnaissance des documents existants.

**Conséquences.** Migration purement structurelle (index), aucun risque de réécriture.
La déduplication intra-projet conserve exactement le comportement actuel.

**Preuve.** `PRECONTROLES_PRODUCTION_DEDUP.md` §5.1 (100 % des lignes RSS/WEB).

---

## ADR-005 — Migration production conditionnée à une sauvegarde

**Contexte.** La seule sauvegarde disponible date du 2026-03-06, ne contient **pas**
`RawItem`, et aucun cron de sauvegarde n'existe.

**Décision.** Aucune migration production avant : (1) `pg_dump -Fc` frais,
(2) restauration vérifiée dans une base jetable, (3) arrêt du scheduler.

**Conséquences.** Verdict **NO-GO** jusqu'à ces prérequis. C'est une règle d'exploitation,
pas une préférence.

**Preuve.** `PRECONTROLES_PRODUCTION_DEDUP.md` §7, §11, §12.

---

## ADR-006 — NestJS pour le cœur, Python seulement si nécessaire

**Contexte.** Tentations de réécrire des briques en Python (NLP, ML).

**Décision.** Conserver NestJS/Node pour l'API, l'authentification, les projets, la
collecte, l'orchestration et les tâches. Introduire Python **uniquement** pour une
brique où il apporte une valeur mesurable (NLP avancé, modèles, évaluation), via un
service isolé.

**Conséquences.** Une seule stack à exploiter au quotidien ; pas de double
infrastructure prématurée. Toute introduction exige un ADR et un benchmark.

---

## ADR-007 — Playwright en connecteur additionnel

**Contexte.** Les connecteurs actuels (RSS, WEB `cheerio`, PDF, API) ne rendent pas
le JavaScript. De nombreux sites cibles sont des SPA.

**Décision proposée.** Ajouter Playwright comme **connecteur supplémentaire**,
sélectionnable par source, après un prototype comparatif. Ne pas remplacer les
connecteurs HTTP, plus rapides et moins coûteux.

**Conséquences.** Coût d'exploitation (navigateurs, mémoire) et complexité de reprise ;
à réserver aux sources qui en ont besoin. Détection de changement de structure et
rate limiting inclus dans le chantier.

**Statut.** `PROPOSÉE` — nécessite une autorisation et un prototype (T-1.5).

---

## ADR-008 — Jetons vers cookies `HttpOnly`

**Contexte.** `frontend/src/services/api.ts` stocke `access_token` et
`refresh_token` dans `localStorage`, lisible par toute XSS. Le refresh token est
aussi stocké **en clair** en base.

**Décision proposée.** Access token en cookie `HttpOnly` + `Secure` + `SameSite`
adapté ; refresh token en cookie `HttpOnly` avec rotation et révocation ; hash du
refresh token en base ; protection CSRF (token anti-CSRF + vérification
`Origin`/`Referer`).

**Conséquences.** Nécessite de revoir le frontend, les tests et la configuration
nginx ; ne peut pas être fait « en passant » pendant la fenêtre de dédup.

**Statut.** `PROPOSÉE` — séquencer après J2 (production débloquée).

---

## ADR-009 — Stockage documentaire : disque + volume d'abord

**Contexte.** `./uploads/pdfs` sur disque, **aucun volume** en production, accès
statique public. MinIO/S3 sont évoqués.

**Décision proposée.**
1. Court terme : volume Docker persistant + accès authentifié + validation
   MIME/taille.
2. Moyen terme : abstraction de stockage (`StorageProvider`) pour permettre
   disque/MinIO/S3 sans réécrire le pipeline.
3. Long terme : objet si multi-instance, volume important ou besoins de URLs signées.

**Conséquences.** Corriger la perte de fichiers est urgent ; migrer vers objet ne
l'est pas. Ne pas introduire MinIO avant d'avoir mesuré le besoin.

**Statut.** `PROPOSÉE`.

---

## ADR-010 — Redis/BullMQ après l'orchestrateur

**Contexte.** Aucune file : scheduler `@Cron` + endpoints manuels. Les jobs sont
traçables en base mais non repris automatiquement.

**Décision proposée.** Concevoir d'abord l'orchestrateur et le journal `PipelineRun`
(T-7.1/T-7.2). N'introduire Redis/BullMQ que si la charge ou la reprise l'exigent.

**Conséquences.** Évite une dépendance d'exploitation prématurée ; l'ajout ultérieur
reste possible si l'orchestrateur est découplé du transport.

**Statut.** `PROPOSÉE`.

---

## ADR-011 — Périmètre des migrations production

**Contexte.** `prisma migrate deploy` appliquerait **5** migrations (4 P3 + dédup),
pas seulement la déduplication. Les 4 migrations P3 sont techniquement peu risquées
(aucun `UPDATE`/`DELETE`/`SET NOT NULL` sans défaut), mais dépassent l'autorisation
initiale.

**Options.**

| Option | Avantages | Inconvénients |
|---|---|---|
| **A. Appliquer les 5** | base alignée sur le code ; une seule fenêtre | périmètre plus large que l'autorisation « dédup » |
| **B. SQL dédup seul + `migrate resolve --applied`** | strictement conforme à l'autorisation | base désalignée du code déployé (P3 absentes) |
| **C. Déployer sans migration** | aucun risque immédiat | la perte de documents continue |

**Recommandation technique (2026-12-08).** Scénario **A** — appliquer les 5
migrations dans une même fenêtre contrôlée — car le code du worktree contient déjà
les fonctionnalités P3 et une base à moitié migrée est plus dangereuse qu'une base
alignée. Sous conditions : sauvegarde restaurée, image alignée, fenêtre sans trafic,
répétition à blanc.

*Cette recommandation est un avis technique ; elle ne vaut pas autorisation.*

**Mise à jour 2026-12-08 — atomicité transactionnelle vérifiée.**

L'hypothèse « un échec annule tout automatiquement » a été testée empiriquement
(Prisma 6.19.3, PostgreSQL 15.18, bases jetables locales) :

- aucun des 5 `migration.sql` ne contient `BEGIN`/`COMMIT`/`ROLLBACK` ;
- Prisma n'ajoute **pas** de transaction explicite (preuve : `CREATE INDEX
  CONCURRENTLY` passe) ;
- PostgreSQL annule néanmoins **tout le fichier** si une instruction échoue
  (transaction implicite du batch) : atomicité **par fichier** ;
- il n'existe **pas** de transaction globale des 5 : en cas d'échec, l'état est
  « préfixe des migrations réussies + migration en échec entièrement annulée » ;
- un échec bloque les déploiements suivants (`P3009`) jusqu'à
  `migrate resolve --rolled-back <nom>`.

Conséquence : la reprise est un **préfixe + `resolve`**, pas un rollback global ;
la restauration `pg_dump -Fc` reste la **seule** méthode de rollback base fiable.
L'atomicité par fichier est un comportement **vérifié**, non un contrat documenté :
à revalider après toute montée de version de Prisma.

Analyse complète (matrice de reprise M1→M5, verrous, critères de rollback,
prérequis GO/NO-GO) : `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`.

**Décision humaine (2026-12-08).** Le décideur a **officiellement validé le
scénario A** : appliquer les **cinq** migrations ensemble, dans une **fenêtre de
maintenance contrôlée**.

Conséquences actées :

- périmètre de migration **tranché** : A (les 5), plus de scénario B/C ;
- **ADR-011 close** (`ACCEPTÉE`) — la décision porte sur le périmètre, pas sur
  l'exécution ;
- l'exécution reste **NO-GO** tant que les prérequis P1, P4, P5, P6, P8 de
  `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` §7 ne sont pas satisfaits ;
- aucune modification de production n'est autorisée par cette ADR ;
- l'analyse technique et la décision humaine restent **distinctes** : la première
  peut être révisée, la seconde est un acte de gouvernance.

**État d'exécution.** ⛔ **NO-GO** — sauvegarde restaurable non encore produite
(T-0.6), image applicative non alignée, fenêtre non planifiée, répétition à blanc
non faite.

**Statut.** `ACCEPTÉE` (décision humaine) — exécution `NO-GO`.

---

## ADR-012 — Référentiel canonique des tâches

**Contexte.** Quatre numérotations coexistent (`P0–P3`, `P1–P13`, `P3.x`,
`Phase 0–7`), source d'ambiguïté (« P2/P3 ? »).

**Décision.** Adopter `CH-0…CH-9` (chantiers) et `T-<chantier>.<n>` (tâches
stables). Conserver les alias historiques dans une table de correspondance, sans
les renuméroter.

**Conséquences.** Les anciens documents restent lisibles ; les nouveaux identifiants
sont uniques et ne sont jamais recyclés.

---

## ADR-013 — Pas d'exclusion automatique par défaut

**Contexte.** La qualification peut exclure des documents hors périmètre.

**Décision.** `auto_exclude = false` et `gate_collection = false` par défaut. Les
documents hors périmètre sont `REVIEW`, jamais supprimés, tant que l'effet du
filtrage n'est pas mesuré (P7).

**Conséquences.** Pas de perte silencieuse de contenu ; coût de revue humaine au
début. Réversible par configuration projet.

---

## ADR-014 — Checkpoint git obligatoire

**Contexte.** 93 fichiers modifiés/non suivis, `HEAD = 408b6dc`, aucun commit depuis
plusieurs missions (Phase 0, P3.3, dédup). Une perte du worktree effacerait tout.

**Décision proposée.** Avant toute nouvelle mission : commit de checkpoint sur une
branche dédiée (ou archive du worktree), après vérification `tsc`/tests/build.

**Conséquences.** Aucune modification fonctionnelle ; réduit le risque n°1 du projet.
Nécessite une autorisation explicite (aucun commit n'est autorisé actuellement).

**Mise à jour 2026-12-07.** La **documentation** a été commitée et poussée
(`4680ca4`, `origin/main`, 33 fichiers `docs/`) sur autorisation explicite. Les
**92 fichiers de code** restent non commités : l'ADR s'applique donc encore au code.

**Statut.** `PROPOSÉE` (satisfaite pour la documentation, en attente pour le code).

---

## ADR-015 — Recollecte des documents perdus

**Contexte.** ≈ 6 463 documents manquants sur 10 projets (borne haute), non
récupérables en base. Ils ne peuvent revenir que par recollecte.

**Options.**

| Option | Avantage | Risque |
|---|---|---|
| Recollecter tout | récupération maximale | coût LLM/réseau, doublons potentiels |
| Recollecter les projets prioritaires | coût maîtrisé | perte partielle assumée |
| Ne pas recollecter | aucun coût | dette métier invisible |

**Décision.** `OUVERTE` — décision métier. Recommandation : recollecter les 4 projets
les plus impactés (≈ 6 000 des 6 463), mesurer, puis décider pour le reste.

**Statut.** `OUVERTE`.

---

## ADR-016 — Isolation multi-tenant en profondeur

**Contexte.** L'isolation est aujourd'hui applicative (`OrgAccessService`) et
partiellement prouvée par des tests de service. Les tests HTTP adversariaux manquent
et il n'y a pas de RLS.

**Décision.** Défense en profondeur en trois couches :
1. **Service** : `assertProjectRead/Write`, `hasProjectAccess` (fait, Phase 0).
2. **HTTP** : tests adversariaux JWT/guards/IDOR sur chaque domaine (T-0.5).
3. **Base** : RLS PostgreSQL en dernier recours (T-9.1), après stabilisation.

**Conséquences.** Aucune couche ne suffit seule ; on ne déclare pas le multi-tenant
« validé » avant la couche 2.

**Preuve.** `PHASE0_RAPPORT_SECURISATION.md`, `AUDIT_GENERICITE…` §10.

---

## ADR-017 — Référentiel géographique « hors périmètre » configurable par projet

**Contexte.** T-5.12 : `geo-matcher.ts` contenait 24 noms de pays codés en dur
pour distinguer `OUT_OF_SCOPE` de `UNKNOWN`. Cette liste imposait la même
logique à tous les projets et ne pouvait pas suivre un périmètre non couvert.

**Décision.** Le référentiel est une **configuration projet** :
`Project.qualification_config.geo_reference_terms` (JSON existant, **aucune
migration**). Il est normalisé, plafonné et entre dans le snapshot et le
`config_hash` (donc dans l'idempotence des décisions). En l'absence de champ, un
défaut **générique** (mêmes 24 formes pleines, aucun code ISO ambigu) est
utilisé ; un tableau vide retombe sur ce défaut plutôt que de désactiver
silencieusement la détection. `ENGINE_VERSION` passe à 2 et
`CONFIG_SCHEMA_VERSION` à 2.

**Conséquences.** Chaque projet peut étendre ou restreindre sa détection « hors
périmètre » sans redéploiement ni changement de schéma ; les décisions
antérieures restent lisibles, mais leur `config_hash` diffère : une nouvelle
qualification produit une nouvelle version, sans écraser l'historique.

**Preuve.** `geo-reference.ts`, `qualification-config.ts`, tests `06-geography`
(e, f, g) et `09-config-hash-normalize` (e).

---

## ADR-018 — Index de paragraphes dans `ProcessedItem.metadata` (sans migration)

**Contexte.** T-5.10 demandait une extraction par paragraphe avec offsets
vérifiables et la possibilité de retrouver le passage justifiant un fait. Le
pipeline ne conservait que l'article entier ; le nettoyage HTML fusionnait tous
les blocs en une seule ligne. Le modèle cible P9 (`InformationTag`,
`ProjectTagDefinition`, colonnes d'offsets sur `Evidence`) exige une migration
additive, non autorisée pendant cette série locale.

**Décision.** Stocker un **index de paragraphes** sérialisé dans le champ JSON
existant `ProcessedItem.metadata.paragraphs` :

- segmentation déterministe sur `content_clean` (blocs, puis sous-découpage
  borné), offsets absolus `charStart`/`charEnd`, version de segmentation et
  hash SHA-256 du texte source ;
- lecture défensive (`isParagraphIndex`) : toute forme invalide est ignorée ;
- recalcul à la volée si l'index est absent, invalide ou périmé (longueur/hash
  différents) — **aucun backfill, aucune réécriture** des documents existants ;
- citation rattachée à un paragraphe uniquement après vérification mot pour mot
  (`findQuoteRange`) ; les offsets sont ajoutés aux citations vérifiées dans
  `EnrichedItem.raw_response`, sans colonne dédiée.

**Conséquences.** La traçabilité `document → paragraphe → citation → fait` est
disponible immédiatement, sans changement de schéma ni migration, et les
documents déjà traités restent exploitables. L'index est un **cache
dérivé** : la vérité reste `content_clean`, et un contenu modifié invalide
l'index (détection par hash). La pagination PDF n'est pas disponible
(`pageNumber = null`) tant qu'un extracteur conservant les pages n'est pas
choisi. Les tables d'étiquetage et les offsets persistés sur `Evidence` font
l'objet d'une migration préparée (ADR-019), **non appliquée** à ce stade.

**Preuve.** `common/quote-range.ts`, `common/paragraph-index.ts`,
`processing.service.ts`, `processing.controller.ts`, `ai-enrichment.service.ts`,
tests `paragraph-index` et `processing-paragraphs` (30 tests),
`GET /processed-items/:id/paragraphs` et `…/paragraphs/locate`.

---

## ADR-019 — Migration additive d'étiquetage, isolation par FK composites

**Contexte.** T-5.10 exige l'étiquetage multi-dimensions de la convention §3.4
(`InformationTag`, `ProjectTagDefinition`) et la persistance des offsets de
preuve sur `Evidence`. L'utilisateur a d'abord autorisé la **préparation** d'une
migration additive, puis, le 2026-12-11, son **application en local uniquement**
(aucune production touchée).

**Décision.**

1. Le schéma Prisma contient la cible : `TagDimension` (8 dimensions),
   `TagSource`, `TagTargetType`, `ProjectTagDefinition`, `InformationTag` et
   quatre colonnes nullables sur `Evidence` (`paragraph_index`, `char_start`,
   `char_end`, `page_number`).
2. L'isolation multi-projets est portée par la base, pas seulement par le code :
   `InformationTag(project_id, evidence_id) → Evidence(project_id, id)` et
   `InformationTag(project_id, definition_id, dimension) →
   ProjectTagDefinition(project_id, id, dimension)`. `Evidence` reçoit
   `@@unique([project_id, id])` comme cible de FK.
3. `target_id` est non nullable avec `''` par défaut (au lieu de `NULL`), afin
   que l'unicité `(evidence_id, dimension, tag_value, target_id)` soit réellement
   appliquée par PostgreSQL ; `''` signifie « pas de cible » et les CHECK imposent
   une cible uniquement pour `ATTACHMENT`.
4. `definition_id` est facultatif mais, lorsqu'il est renseigné, la FK composite
   impose **même projet et même dimension** ; il permet d'amorcer des valeurs de
   base avant le paramétrage complet d'un projet.
5. Les contraintes que Prisma ne sait pas exprimer (confiance `[0,1]`, cohérence
   `ATTACHMENT`, LLM interdit de produire `VALIDE`/de valider, offsets cohérents,
   `page_number >= 1`) sont ajoutées en SQL dans la migration.
6. Le SQL est généré **hors ligne** par
   `prisma migrate diff --from-schema-datamodel … --to-schema-datamodel … --script`
   et stocké dans
   `prisma/migrations/20261210120000_t5_10_information_tags_and_evidence_offsets/`.
   Aucune commande `migrate dev`, `deploy` ou `reset` n'a été exécutée.
7. Les règles applicatives sont isolées dans un module pur
   `qualification/tagging/tag-rules.ts` (résolution projet + dimension + alias,
   statuts de revue, offsets), testé sans base. **Aucune écriture métier** n'est
   branchée avant l'application de la migration.

**Conséquences.** L'application future est **additive et sans réécriture** : les
tables sont nouvelles (vides), les colonnes `Evidence` sont nullables (les
preuves existantes restent valides), et `@@unique([project_id, id])` n'ajoute
qu'un index. La FK composite vers `Evidence` suppose que `evidence.project_id`
référence un projet existant ; c'est le cas des données produites par le
pipeline. Tant que la migration n'est pas autorisée puis appliquée, les tags et
offsets ne sont **pas persistés** : ils restent dans `raw_response` pour la
traçabilité des citations. Un modèle JSON parallèle pour les tags est refusé
(duplication métier, ADR-018).

**Preuve.** `prisma/schema.prisma`, migration SQL, `tag-rules.ts`,
`tag-rules.spec.ts`, `tag-schema.spec.ts` (47 tests), **36 suites / 264 tests
backend PASS**, `tsc` 0, builds OK.

**Mise à jour du 2026-12-11 — application locale + câblage.** Sur autorisation
explicite, la migration a été appliquée **uniquement** à la base locale/dev
`veille-db-1` (`127.0.0.1:5434`) via `prisma migrate deploy` (jamais `dev/reset`),
après précontrôle read-only et sauvegarde `pg_dump` restaurée dans une base
jetable (comptages identiques) puis supprimée. Post-application : 2 tables,
3 enums, 4 colonnes nullables, 12 index, 4 FK, 8 CHECK ; données existantes
intactes (offsets `NULL`). Le point 7 est complété : `TaggingService` +
`TaggingController` écrivent désormais définitions et étiquettes (LLM propose,
backend vérifie, analyste valide ; alias → valeur canonique ; validation
`LLM → ANALYST` pour respecter le CHECK) et `ai-enrichment.service.ts` persiste
les offsets des citations vérifiées. Preuves : **12 tests d'intégration DB**
(isolation, FK composites, unicité, CHECK, offsets, historique `NULL`) inclus
dans **37 suites / 276 tests backend PASS** ; `tsc` backend/frontend 0 ;
`nest build` + `vite build` OK. Aucune production, aucun commit/push.

---

## ADR-020 — Arbitrages de qualification : hors-périmètre et quasi-doublon

**Date** : 2026-12-12 · **Statut** : `ACCEPTÉE` · **Portée** : locale
(decision humaine explicite ; aucun effet production).

### Contexte

Deux comportements observés sur le lot contrôlé P7 n'étaient pas arbitrés :
un document dont le seul signal est `GEO_OUT_OF_SCOPE` restait `REVIEW`
(correct mais non décidé), et un quasi-doublon `SUSPECTED` (T-4.5) pouvait
rester `KEEP` alors qu'il gonfle le bruit.

### Décision

1. **Hors-périmètre seul ⇒ `REVIEW`**, jamais `EXCLUDE` automatique. Un seul
   signal géographique ne justifie pas une suppression ; un `EXCLUDE` ne peut
   venir que d'un mot-clé `EXCLUDED` (avec `auto_exclude`), et un `KEEP`
   exige un signal fort et un périmètre direct.
2. **Quasi-doublon `SUSPECTED` ⇒ plafond `REVIEW`** : la décision ne peut pas
   être `KEEP`. Un `EXCLUDE` déjà décidé n'est pas dégradé. Aucune suppression :
   le document est revu.
3. Le statut est lu dans `ProcessedItem.metadata.duplicate` (écrit par
   `ProcessingService` avant la qualification `COLLECTION`) et persisté dans
   `DocumentQualification.matches.meta.near_duplicate` (aucune migration).
4. Le statut fait partie de l'état décisionnel : un changement
   `NONE → SUSPECTED` rend la décision obsolète pour `onlyStale`, même à
   contenu et configuration identiques.
5. `ENGINE_VERSION` passe de `2` à `3` (le moteur rend des décisions
   différentes) ; le `config_hash` change en conséquence et les décisions
   existantes seront recalculées à la prochaine relance.

### Conséquences

- Nouveau motif `NEAR_DUPLICATE_SUSPECTED` (`severity: DECISION`), visible
  dans l'écran de revue sans changement d'UI.
- Aucune dimension supplémentaire dans le hash : la suspicion est une donnée
  du document, pas de la configuration.
- `runProject(onlyStale)` re-sélectionne les documents dont le statut de
  quasi-doublon a changé.
- Limite assumée : si la détection tourne après coup et que le document n'est
  pas rejoué, la décision reste `KEEP` jusqu'à la prochaine relance.

### Preuve

`13-business-arbitrations.spec.ts` (5 tests : hors-périmètre seul, REQUIRED +
hors-périmètre, plafond `KEEP → REVIEW`, témoin sans suspicion, `EXCLUDE`
préservé) et `14-near-duplicate.integration.spec.ts` (1 test DB : lecture du
métadonnée, obsolescence, décision append-only avec `supersedes_id`,
idempotence et `qualifyDocument` manuel). **20 suites / 150 tests** dans
`src/qualification`, backend complet **48 suites / 362 tests PASS**, `tsc` 0.
Aucune migration, aucun commit/push.

---

## Décisions rejetées (conservées pour mémoire)

| Décision rejetée | Raison |
|---|---|
| Backfill des hash avec `project_id` | inutile et risqué (ADR-004) |
| Migration production sans sauvegarde | irréversible (ADR-005) |
| `catch {}` générique | masque les pannes (ADR-003) |
| Fusionner pertinence/fiabilité/criticité en un score unique | interdit par les principes scientifiques |
| Remplacer tous les connecteurs par Playwright | coût et régression (ADR-007) |
| Réécrire le backend en Python | aucune valeur prouvée (ADR-006) |
