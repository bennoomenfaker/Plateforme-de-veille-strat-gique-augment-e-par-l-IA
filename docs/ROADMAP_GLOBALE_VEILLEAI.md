# Roadmap globale — VeilleAI

> **Date** : 2026-12-06 (mises à jour : 2026-12-07 `T-0.7` publié, CI verte ;
> 2026-12-08 `T-0.10` clos — scénario **A** validé, exécution `NO-GO` ;
> 2026-12-08 **sécurité locale close** — `T-0.6` `DONE_LOCAL`, reste la production ;
> 2026-12-09 **`T-5.7` livré en local** — API + UI de qualification, 122/122 tests ;
> 2026-12-27 **correctifs d'analyse signaux faibles/tendances/anomalies
> (`4576ffc`, `d6e8b0e`, `8bdb567`), Lot 3 frontend collecte clos avec relance
> ciblée (`6ea94a2`), rôles/permissions vérifiés (`MANAGER` confirmé)**)
> **Statut** : document de référence (audit + planification). **Aucune tâche de cette
> roadmap n'est autorisée par sa seule présence ici** : chaque exécution exige une
> autorisation explicite et une tâche nommée.
> **Documents liés** : [`ETAT_AVANCEMENT_VEILLEAI.md`](./ETAT_AVANCEMENT_VEILLEAI.md)
> (suivi), [`DECISIONS_ARCHITECTURE_VEILLEAI.md`](./DECISIONS_ARCHITECTURE_VEILLEAI.md)
> (ADR), [`ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`](./ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md)
> (cible).
> **Note (2026-12-26)** : nettoyage documentaire — les anciens audits/rapports datés
> cités dans ce document (`AUDIT_GLOBAL_VEILLEAI_2026-12-06.md`,
> `ARCHITECTURE_CIBLE_VEILLEAI.md`, etc.) ont été supprimés du dépôt et restent
> consultables dans l'historique Git. Index : [`README.md`](./README.md).
> **Règle** : ce document décrit **le quoi et le pourquoi**. L'avancement réel, les
> preuves et les blocages vivent dans `ETAT_AVANCEMENT_VEILLEAI.md`, seule source
> de vérité sur les statuts.

---

## 0. Comment lire ce document (fin des ambiguïtés de numérotation)

Le projet a accumulé **quatre** systèmes de numérotation. Ils ne mesurent pas la
même chose et ne doivent plus être mélangés.

| Notation historique | Ce qu'elle mesure | Exemples | Existe encore ? |
|---|---|---|---|
| `P0` … `P3` | **Priorité** de sécurité / risque (0 = bloquant) | `P0-8` = déduplication globale | Oui, en colonne « Priorité » |
| `P1` … `P13` | **Phases fonctionnelles** de la roadmap scientifique | `P2` = SourceRegistry, `P3` = Qualification | Oui, comme alias historique |
| `P3.1` … `P3.4` | **Sous-étapes** de la phase Qualification | `P3.3` = moteur, `P3.4` = API/UI | Oui, comme alias historique |
| `Phase 0` … `Phase 7` | Autre découpage de la roadmap scientifique | `Phase 1` = brancher la qualification | Oui, mais **ne plus l'utiliser** |

**Référentiel canonique à partir du 2026-12-06 :**

- **`CH-0` … `CH-9`** : les 9 chantiers (ce document).
- **`T-<chantier>.<n>`** : les tâches stables (`T-0.3`, `T-5.7`…). Elles ne sont
  jamais renumérotées ; une tâche supprimée est marquée `ABANDONNÉE`, pas recyclée.
- La **priorité** (`P0`–`P3`) reste une colonne, pas un identifiant.

Table de correspondance des alias : `ETAT_AVANCEMENT_VEILLEAI.md` §6.

---

## 1. Vision et principes

VeilleAI est une plateforme **générique**, **multi-projets** et **multi-tenant** de
veille stratégique augmentée par l'IA. Un projet = une problématique, des objectifs,
des axes, des hypothèses, des questions, des sources, un pipeline documentaire et
des livrables de décision.

Principes non négociables (repris de `PLAN_AMELIORATION_VEILLEAI.md`) :

1. **Aucun secteur, pays, concurrent ou mot-clé codé en dur** dans le code métier.
2. **Le LLM propose, le backend vérifie, l'analyste valide.** Aucune donnée inventée.
3. **Mesurer avant de scorer** : pas d'indicateur sans dénominateur ni protocole.
4. **Ne pas fusionner les indicateurs** : pertinence ≠ fiabilité ≠ crédibilité ≠
   criticité ≠ bruit.
5. **Toute correction passe par un test** ; toute suppression exige une autorisation.
6. **Reproductibilité** : version de prompt, de modèle, de configuration et de corpus.
7. **Local d'abord, production sur autorisation** : aucune migration, collecte ou
   déploiement en production sans feu vert explicite.

---

## 2. Vue d'ensemble des chantiers

| ID | Chantier | Priorité | Dépend de | État global |
|---|---|---|---|---|
| **CH-0** | Stabilisation, isolation multi-tenant, sauvegardes | **P0** | — | 🟡 code publié (`6f23315`), prod bloquée |
| **CH-1** | Collecte intelligente (RSS/WEB/PDF/API/Playwright) | P1 | CH-0 | 🟡 4 connecteurs + sync incrémentale/sitemap/pagination (Lot 2), relance ciblée des sources en échec (Lot 3, `6ea94a2`) ; SPA/Playwright absent |
| **CH-2** | Authentification et sécurité des sessions | **P0** | — | 🟡 JWT durci, stockage frontend à refaire |
| **CH-3** | Gestion documentaire et stockage | **P0/P1** | CH-0 | 🔴 uploads non persistés en prod |
| **CH-4** | Prétraitement et qualité des données | P1 | CH-1, CH-3 | 🟡 nettoyage de base |
| **CH-5** | Qualification et analyse de l'information | P1 | CH-4 | 🟡 moteur + API/UI + branchement pipeline prêts (local) ; explicabilité des décisions ajoutée le 2026-12-29 (PR #30, T-5.14) ; CRAAP contenu (T-5.8) toujours TODO |
| **CH-6** | Scoring, bruit, criticité | P2 | CH-5 | 🟡 bruit mesuré (T-6.2) ; signaux faibles/tendances/anomalies fiabilisés le 2026-12-27 (`4576ffc`, `d6e8b0e`, `8bdb567`) ; criticité P×I expliquée le 2026-12-29 (PR #30, T-6.8) ; importance/nouveauté/urgence (T-6.3) toujours TODO |
| **CH-7** | Orchestration et intelligence augmentée | P2 | CH-5, CH-6 | 🟡 orchestration à la demande ajoutée le 2026-12-29 (PR #30, T-7.1 partiel) : traitement → IA seulement sur activation explicite ; pas de PipelineRun persistant ni de file |
| **CH-8** | Diffusion et aide à la décision | P2 | CH-6, CH-7 | 🟡 insights/alertes/rapports existants ; diffusion expliquée + évaluation méthodologique descriptive ajoutées le 2026-12-29 (PR #30, T-8.7 partiel) |
| **CH-9** | Architecture et industrialisation | P1/P2 | transverse | 🟡 CI verte (main post-PR #30) ; healthchecks + RLS défensive permissive ajoutés (PR #30) ; RLS stricte et job d'intégration MinIO en attente de décisions humaines |

Légende : ✅ fait · 🟡 partiel · 🔴 absent ou bloqué.

---

## 3. Chantiers détaillés

### CH-0 — Stabilisation et isolation multi-tenant

**Objectif** : qu'un même document puisse appartenir à plusieurs projets sans perte,
que chaque organisation soit isolée, et que la production dispose d'un point de
restauration. **C'est le prérequis de tout le reste.**

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-0.1 | `RawItem @@unique([project_id, hash])` + code scopé (upload, collecte, ETL) | P0 | ✅ local |
| T-0.2 | Précontrôles lecture seule de la base de production | P0 | ✅ |
| T-0.3 | Fenêtre de maintenance production (sauvegarde, périmètre migrations, arrêt scheduler) | P0 | ⛔ bloquée (autorisation) |
| T-0.4 | Recollecte des ≈ 6 463 documents perdus | P0 | ⬜ todo (après T-0.3) |
| T-0.5 | Tests HTTP adversariaux multi-tenant (JWT + guards + IDOR) | P0 | ⬜ todo |
| T-0.6 | Sauvegardes automatiques + test de restauration | P0 | 🟡 **chaîne prouvée en local le 2026-12-08** (dump chiffré, restauration jetable validée, base supprimée après contrôle) ; reste dump prod + copie offsite |
| T-0.7 | Checkpoint git : 8 commits C1–C8 publiés (`6f23315`), CI verte | P0 | ✅ fait |
| T-0.8 | Dettes de sécurité résiduelles (voir liste ci-dessous) | P1 | ⬜ todo |
| T-0.9 | Persistance des uploads en production (volume monté) | P0 | ⛔ bloquée |
| T-0.10 | Arbitrage des 5 migrations en attente (4 P3 + dédup) | P0 | ✅ **décision humaine 2026-12-08 : scénario A validé** (5 migrations, fenêtre contrôlée) ; ADR-011 `ACCEPTÉE` ; exécution `NO-GO` |

**Dettes de sécurité résiduelles (T-0.8)** :

- `createProject` rattache le projet à la première organisation trouvée (P2-1).
- Projets archivés listés en owner-only (P2-2).
- `UserActivityLog` non tenant-scopé (P2-5).
- `CollectionPlan*` sans `project_id` (P2-6).
- `SourceRegistry` global partagé, modifiable (P2-7).
- Absence d'unicité `MembreOrganisation(organisation_id, user_id)` (P3-1).
- `organisation_id` non indexé systématiquement (P3-2).
- Legacy camelCase `Source`/`RawData`/`WatchResult` (P3-3).
- Pas de RLS PostgreSQL (P3-4).
- `/uploads/*` servi en statique **sans authentification** (constaté dans `main.ts`).
- Refresh tokens stockés **en clair** en base (`auth.service.ts`).

**Critères d'acceptation CH-0** :

- Un même `(title, article_url)` peut exister dans N projets, une seule fois par projet.
- Une panne DB n'est plus comptée comme « doublon » (P2002 typé par cible).
- Un utilisateur d'une organisation ne peut lire/écrire aucun projet d'une autre.
- Une sauvegarde fraîche est restaurée avec succès dans une base jetable avant migration.
- Les 5 migrations sont soit appliquées ensemble et vérifiées, soit le SQL de dédup
  seul est appliqué puis marqué via `prisma migrate resolve --applied`.

**Risque principal** : il n'est **plus** la perte du code — les **124 fichiers**
sont publiés sur `origin/main` (`6f23315`, 8 commits C1–C8, CI verte) et
sauvegardés hors dépôt (archives chiffrées v1/v2/v3). Le risque n°1 devient
l'**écart production** : `/srv/veille` reste `408b6dc`, 5 migrations ne sont pas
appliquées, les uploads ne sont pas persistés et aucune sauvegarde fraîche
n'existe. Voir T-0.10, T-0.6, T-0.3, T-0.9.

---

### CH-1 — Collecte intelligente et Playwright

**Objectif** : couvrir les sources réelles (flux, web statique, PDF, API, SPA
JavaScript) avec des reprises et une observabilité mesurable.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-1.1 | Connecteur RSS (`rss-parser`) | P1 | ✅ |
| T-1.2 | Connecteur WEB statique (`cheerio`) | P1 | ✅ |
| T-1.3 | Connecteur PDF par URL (`pdf-scraper.service.ts`) | P1 | ✅ |
| T-1.4 | Connecteur API JSON (traitement générique) | P2 | 🟡 partiel |
| T-1.5 | Playwright pour SPA / rendu client | P1 | ⬜ todo |
| T-1.6 | Pagination, scroll infini, chargement différé | P2 | ⬜ todo |
| T-1.7 | Attente de sélecteurs, détection de changement de structure | P2 | ⬜ todo |
| T-1.8 | Rate limiting, backoff, reprise, journalisation | P1 | 🟡 partiel |
| T-1.9 | Filtrage par mots-clés réellement par projet (fin du OR pur) | P1 | 🟡 partiel |
| T-1.10 | Utilisation du registre de sources dans la collecte | P2 | 🟡 partiel |
| T-1.11 | Sessions/cookies de sites (si légalement autorisé) | P3 | ⬜ todo |
| T-1.12 | Relance ciblée d'un job `FAILED` : `POST /collection-jobs/:jobId/retry`, seules les sources `FAILED` sont rejouées (`retry_of_job_id` tracé) ; repli plan complet si non identifiables | P1 | ✅ fait le 2026-12-27 (`6ea94a2`) ; suite collection-engine 91 tests PASS |

**Constat d'audit** : `playwright` et `puppeteer` ne sont **pas** dans
`backend/package.json`. Les quatre types `RSS`/`WEB`/`PDF`/`API` sont bien présents
dans `collection.manager.ts`.

**Critères d'acceptation** : une source SPA de référence est collectée avec le même
niveau de qualité qu'un flux RSS ; une panne réseau produit un job `FAILED` traçable
et rejouable, sans doublon.

---

### CH-2 — Authentification et sécurité des sessions

**Objectif** : supprimer le risque XSS sur les jetons et préparer une session
multi-appareils révocable.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-2.1 | Suppression du secret JWT de repli (`getJwtSecret()`) | P0 | ✅ |
| T-2.2 | Sortir access/refresh tokens de `localStorage` | P0 | ✅ 2026-12-12 (frontend sans stockage de jeton) |
| T-2.3 | Cookies `HttpOnly` + `Secure` + `SameSite` | P0 | ✅ code ; `Secure` désactivé faute de TLS (§7 du rapport) |
| T-2.4 | Rotation, révocation, déconnexion, hash des refresh tokens | P1 | 🟡 rotation + révocation ✅ ; **hash en base non fait** (migration) |
| T-2.5 | CSRF/XSRF + vérification Origin/Referer (si cookies) | P0 | ✅ double soumission `X-CSRF-Token` ; `Origin` non vérifiée |
| T-2.6 | Tests HTTP de sécurité des sessions | P1 | 🟡 7 tests cookies/CSRF/refresh ; isolation inter-tenant toujours ouverte |
| T-2.7 | Gestion multi-appareils | P3 | 🟡 partiel |

**Constat d'audit** : `frontend/src/services/api.ts` lit et écrit
`access_token`/`refresh_token` dans `localStorage`. Le refresh token est **rotaté**
côté serveur mais stocké **en clair** (`RefreshToken.token`).

**Décision ouverte** : ADR-008. **Aucune modification d'authentification n'est
autorisée dans la mission documentaire actuelle.**

---

### CH-3 — Gestion documentaire et stockage

**Objectif** : garantir qu'un fichier uploadé n'est jamais perdu, n'est pas lisible
par n'importe qui, et entre dans le même pipeline que les documents collectés.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-3.1 | Upload PDF + extraction `pdf-parse` + déduplication par projet | P1 | ✅ |
| T-3.2 | Persistance (volume Docker / objet) | P0 | 🟡 partiel |
| T-3.3 | Validation MIME, taille, extension, malware | P0 | ⬜ todo |
| T-3.4 | Étude disque vs MinIO vs S3 | P2 | ⬜ todo |
| T-3.5 | Accès fichiers authentifié (fin du statique public) | P0 | ⬜ todo |
| T-3.6 | Rétention, suppression, nettoyage des orphelins | P1 | 🟡 partiel |
| T-3.7 | OCR et bureautique (docx, xlsx…) | P2 | ⬜ todo |
| T-3.8 | Cycle documentaire complet et traçable | P1 | 🟡 partiel |

**Constat d'audit (production)** : `veille-api-1` n'a **aucun volume monté** ;
`/app/uploads/pdfs` est vide alors que 2 `file_path` existent en base → fichiers
déjà perdus. `FileInterceptor('file')` n'impose ni taille ni type MIME.

**Critères d'acceptation** : après recréation du conteneur, un PDF uploadé reste
téléchargeable ; un fichier non-PDF ou trop volumineux est refusé avant écriture ;
une URL de fichier sans jeton valide renvoie 401/403.

---

### CH-4 — Prétraitement et qualité des données

**Objectif** : produire un texte propre, mesuré, et détecter les contenus
inutilisables ou redondants avant l'analyse coûteuse.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-4.1 | Nettoyage HTML et caractères parasites (`cheerio`) | P1 | ✅ |
| T-4.2 | Détection de langue | P1 | 🟡 partiel |
| T-4.3 | Normalisation dates / métadonnées | P2 | 🟡 partiel |
| T-4.4 | Détection documents vides / incomplets | P1 | ✅ local (validé sur lot contrôlé : 2 `SKIPPED` motivés) |
| T-4.5 | Quasi-doublons (similarité, pas seulement le hash exact) | P1 | ✅ local (validé sur lot contrôlé : `SUSPECTED` 0,844) |
| T-4.6 | Traçabilité des transformations | P2 | 🟡 partiel |
| T-4.7 | Conservation systématique de l'original | P2 | 🟡 partiel |

**Constat d'audit (révisé 2026-12-12)** : `near-duplicate.ts` fournit Jaccard de
shingles/titres et `content-quality.ts` classe vides/incomplets ; la langue est
toujours détectée par heuristique interne. Les deux tâches sont **validées sur
lot contrôlé local** (`SKIPPED` motivés, `SUSPECTED` 0,844), pas encore sur un
lot réel web/PDF.

---

### CH-5 — Qualification et analyse de l'information

**Objectif** : décider `KEEP` / `REVIEW` / `EXCLUDE` avec des raisons traçables et
une configuration propre à chaque projet, puis brancher cette décision dans le
pipeline réel.

| ID | Tâche | Alias | Prio | État |
|---|---|---|---|---|
| T-5.1 | Preuves `Evidence`, QCV pondéré, versionnement | P1 | P1 | ✅ |
| T-5.2 | `SourceRegistry` fiabilité A–E + overrides + historique | P2 | P0 | ✅ |
| T-5.3 | Cohérence QCV E1/E2/E6 (confiance LLM ≠ soutien, `UNKNOWN`, preuves exploitables) | P2b | P1 | ✅ |
| T-5.4 | Schéma de qualification (migration additive) | P3.1 | P1 | ✅ local |
| T-5.5 | Backfill `ProjectKeyword` | P3.2 | P1 | ✅ local |
| T-5.6 | Moteur de qualification + service append-only | P3.3 | P1 | ✅ local |
| T-5.7 | API + UI de qualification, écran de revue, re-qualification | P3.4 | **P1** | ✅ local |
| T-5.8 | CRAAP (source + contenu, repli `UNKNOWN`) | P8 | P2 | ⬜ todo |
| T-5.9 | Deux prompts + `ProjectContext` (sortie JSON validée) | P4 | P1 | ✅ local |
| T-5.10 | Extraction par paragraphe + étiquetage multi-dimensions | P9 | P2 | ✅ local (migration appliquée + câblage métier) |
| T-5.11 | Branchement réel du moteur dans le pipeline (après `ProcessedItem`) | P1-4 | **P1** | ✅ local |
| T-5.12 | Externaliser les 24 pays de `geo-matcher.ts` en configuration projet | P1-5 | P1 | ✅ local |
| T-5.13 | CRUD de configuration de qualification (`ProjectKeyword`, `Competitor`) + UI | P3.5 | **P1** | ✅ local (API + UI + preuve de re-qualification) |
| T-5.14 | Explicabilité des décisions de qualification (scores, preuves, ambiguïtés, éligibilité) | — | P1 | ✅ PR #30 — `GET /projects/:projectId/qualifications/:id/explain`, lecture seule |

**Constat après T-5.11 (2026-12-09)** : `QualificationService` est désormais appelé
par le pipeline réel — `ProcessingService.processOneItem` qualifie chaque
`ProcessedItem` persisté (`trigger = 'COLLECTION'`) après le traitement. Les
décisions sont lisibles par l'API T-5.7, et la re-qualification manuelle reste
disponible. **`T-5.9` est `DONE` (local), couverture finalisée le 2026-12-10** :
`ProjectContext` par projet, Prompt 1 (extraction factuelle) → validation →
vérification des citations → Prompt 2 (analyse stratégique sur les seuls faits
vérifiés) → validation, sans migration ; 48 tests sur 5 suites (contexte, étage
1, étage 2, flux, intégration), 186/186 backend. Un document sans fait vérifié
ne déclenche aucun appel à l'étage 2 et produit `evidence_sufficient=false`.
`T-5.8` (CRAAP) reste `TODO` : il qualifie la source/contenu, pas la chaîne
contextuelle, donc il n'a pas bloqué T-5.9. **`T-5.12` est `DONE` (local) le 2026-12-09** : le
référentiel « hors périmètre » est lu dans
`Project.qualification_config.geo_reference_terms` (JSON, aucune migration),
normalisé et intégré au `config_hash` ; défaut générique si absent. Le jalon J5
est complété localement. **Vérification indépendante effectuée le 2026-12-10 :
CONFORME** (aucun pays codé en dur hors défaut générique ; `ProjectPerimeter`
seule source des périmètres ; isolation prouvée par le test `06` (h) ; schéma et
migrations inchangés). T-5.10 peut démarrer.

**Constat après application locale de la migration T-5.10 (2026-12-11)** : la
migration additive `20261210120000_t5_10_information_tags_and_evidence_offsets`
a été **appliquée uniquement à la base locale/dev** `veille-db-1`
(`127.0.0.1:5434`), après précontrôle read-only et sauvegarde `pg_dump`
restaurée dans une base jetable (comptages identiques), puis base jetable
supprimée. Post-application vérifiée : 2 tables (`InformationTag`,
`ProjectTagDefinition`), 3 enums, 4 colonnes nullables sur `Evidence`, 12 index,
4 FK, 8 CHECK ; preuves existantes intactes (offsets `NULL`). Le **câblage
métier** est en place : `TaggingService` + `TaggingController` (définitions par
projet, amorçage idempotent des valeurs de la convention, résolution
valeur/alias, propositions LLM validées par le backend, validation analyste,
offsets) et `ai-enrichment.service.ts` persiste les offsets de chaque citation
vérifiée. L'isolation multi-projets est prouvée par **12 tests d'intégration
réels** (FK composites, unicité, CHECK, offsets, historique `NULL`). Total :
**37 suites / 276 tests backend PASS**, `tsc` backend/frontend 0,
`nest build` + `vite build` OK. Aucune production touchée, aucun commit/push.
**P7 est validé sur un lot contrôlé local (`T-4.4`, `T-4.5`, `T-6.2`).** Le
2026-12-12, un lot neuf a été exécuté de bout en bout (RSS local → processing →
qualification `COLLECTION` → `noise-stats`) : 8 documents + 1 doublon exact,
6 `DONE` / 2 `SKIPPED` motivés, 6 décisions (`KEEP=2`, `REVIEW=3`, `EXCLUDE=1`),
quasi-doublon `SUSPECTED` 0,844, bruit `7/9`, `technical=0`, **18/18 contrôles**.
La prochaine étape est le **CRUD de configuration** de qualification
(REQUIRED/EXCLUDED/concurrents) puis un **lot réel** (web/PDF), avant `T-5.8`
(CRAAP). Détail : `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md` et
`docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md` §14.

**Constat après T-5.13 (2026-12-12)** : le **CRUD de configuration** est
`DONE` (local). `ProjectConfigurationService` + `ProjectConfigurationController`
exposent 9 routes scopées projet (`qualification-config`, `keywords`,
`competitors`) avec `OrgAccessService` (lecture/écriture, `LECTEUR` refusé en
écriture). La phrase et le nom sont normalisés **côté serveur**
(`normalizeForMatch`), l'unicité est vérifiée par `(project_id,
normalized_phrase, group, language)` et `(project_id, normalized_name)`
(doublon → `409`, hors projet → `404`), et **chaque mutation incrémente
`Project.qualification_config_version` dans la même transaction** — sans
re-qualification implicite (`POST qualifications/run` reste le seul
déclencheur). `DELETE` supprime réellement (les snapshots de décision gardent
phrase/normalisé) ; `PATCH is_active=false` désactive. UI
`/projects/:id/qualification-config` : résumé (version, hash, compteurs),
tableaux par groupe, éditeur mots-clés/concurrents, activation et relance.
Preuves : **3 suites T-5.13 / 30 tests** (16 unitaires, 13 HTTP réels avec
403/404/409/400, 1 preuve de re-qualification `REVIEW → EXCLUDE` après ajout
d'un `EXCLUDED`, `supersedes_id` et idempotence) ; `tsc` 0 ; frontend
`tsc -b` + `vite build` OK ; backend complet **46 suites / 356 tests PASS**.
Aucune migration, aucune dépendance nouvelle, aucun commit/push. Prochaine
étape : **arbitrages métier** (hors-périmètre seul, quasi-doublon) puis
**validation navigateur** et **lot réel**.

**Arbitrages métier validés le 2026-12-12 (ADR-020)** : **(1)** un document
dont le seul signal est hors-périmètre géographique reste **`REVIEW`**, jamais
`EXCLUDE` automatique ; **(2)** un quasi-doublon `SUSPECTED` (T-4.5) **plafonne
la décision à `REVIEW`** (un `KEEP` devient `REVIEW`, un `EXCLUDE` est
préservé), sans suppression. Le statut est lu dans
`ProcessedItem.metadata.duplicate` et persisté dans
`matches.meta.near_duplicate` ; il rend la décision obsolète pour `onlyStale`
quand il change. `ENGINE_VERSION` passe à **3** (hash de configuration
différent, décisions existantes à recalculer). Preuves : 5 tests d'arbitrage
(`13-business-arbitrations.spec.ts`) + 1 test d'intégration réel
(`14-near-duplicate.integration.spec.ts`), `src/qualification` **20 suites /
150 tests**, backend complet **48 suites / 362 tests PASS**, `tsc` 0. Aucune
migration. Prochaine étape : **validation navigateur** (CRUD + revue) puis
**lot réel web/PDF**.

**Critères d'acceptation** : chaque `ProcessedItem` traité reçoit une décision
persistée avec raisons, `config_hash` et version ; l'écran affiche et permet de
re-qualifier ; aucun pays n'est codé en dur.

---

### CH-6 — Scoring, bruit et criticité

**Objectif** : des indicateurs séparés, expliqués et mesurés, jamais fusionnés.

| ID | Tâche | Alias | Prio | État |
|---|---|---|---|---|
| T-6.1 | Audit des scores existants (`relevance`, `confidence`, `sentiment`) | — | P2 | 🟡 partiel |
| T-6.2 | Taux de bruit : doublons, incomplets, pub, hors périmètre, par lot | P7 | P1 | ✅ local (API `noise-stats` + UI + validé sur lot contrôlé : `7/9`, `technical=0`) |
| T-6.3 | Importance, nouveauté, urgence | — | P2 | ⬜ todo |
| T-6.4 | Criticité `P × I`, matrice 5×5 | — | P2 | ⬜ todo |
| T-6.5 | Opportunité / menace / avantage / signal faible / signal fort | — | P2 | 🟡 partiel — signaux faibles fiabilisés le 2026-12-27 : corroborations indépendantes confirmées (`4576ffc`), persistance mesurée des deux côtés (`d6e8b0e`), variation `null` sans passé et dénominateurs calendaires harmonisés (`8bdb567`) ; validation humaine `PROPOSED`/`TO_VERIFY`/`VALIDATED`/`REJECTED`/`WATCHING` (`928f620`). Le 2026-12-28 (PR #9, `main` `7c4fb56`), liaison explicite signal faible → risque interprétée par un analyste (`Risk.source_weak_signal_id`, aucune création automatique) ; correction P1 associée : FK composite en `RESTRICT` vérifiée sur PostgreSQL réel, validation indépendante de toutes les références liées |
| T-6.6 | Risques + recommandations + alertes expliquées | P12 | P2 | 🟡 partiel — matrice P×I et confiance informationnelle séparée déjà en place ; le 2026-12-28, calibration Lot 7 corrigée pour porter sur les documents de référence exploitables (`cases.length >= 30`) et non sur le total des révisions ; explication de criticité ajoutée le 2026-12-29 (PR #30, T-6.8) ; alertes expliquées livrées en CH-8 |
| T-6.7 | Formules, seuils et limites documentés | — | P2 | 🟡 partiel |
| T-6.8 | Explication du calcul de criticité P×I (facteurs contributifs, prévisualisation) | — | P2 | ✅ PR #30 — `explainCriticality()`, `POST risks/criticality-preview`, `criticality_explanation` |

**Constat d'audit** : `weak-signal.service.ts`, `trend-detection.service.ts` et
`anomaly-detection.service.ts` existent (heuristiques), mais aucun modèle de
criticité `P×I` ni de score de bruit. Les formules détaillées sont dans
`FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md` et
`ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`.

---

### CH-7 — Orchestration et intelligence augmentée

**Objectif** : supprimer le pilotage manuel étage par étage et rendre le pipeline
idempotent, reprenable et budgété.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-7.1 | Orchestrateur `collecte → traitement → qualification → enrichissement → insights` | P1 | 🟡 partiel — orchestration à la demande par plan livrée le 2026-12-29 (PR #30) : traitement puis IA seulement si `runAiEnrichment: true` ; chaînage automatique par cron non implémenté |
| T-7.2 | Journal d'exécution (`PipelineRun`) + reprise par étape | P1 | ⬜ todo |
| T-7.3 | Files asynchrones (Redis/BullMQ) — **seulement si nécessaire** | P2 | ⬜ todo |
| T-7.4 | RAG / recherche documentaire sur le corpus projet | P2 | ⬜ todo |
| T-7.5 | Croisement sources/hypothèses + syndication + `StrategicSignal` | P2 | ⬜ todo |
| T-7.6 | Tendances et anomalies | P2 | 🟡 partiel |
| T-7.7 | Coûts LLM, quotas, traçabilité des appels | P2 | 🟡 partiel |

**Constat d'audit** : le scheduler est un `@Cron(EVERY_HOUR)` qui déclenche la
collecte ; le traitement, l'enrichissement et les insights sont déclenchés par des
endpoints séparés. Aucune file, aucun `PipelineRun`.

---

### CH-8 — Diffusion et aide à la décision

**Objectif** : transformer l'analyse en décisions : tableaux de bord, alertes,
rapports, recommandations, avec preuves et citations.

| ID | Tâche | Alias | Prio | État |
|---|---|---|---|---|
| T-8.1 | Insights (moteurs existants) | — | P2 | 🟡 partiel |
| T-8.2 | Refonte des insights sur signaux sourcés | P6 | P2 | ⬜ todo |
| T-8.3 | Alertes (seuils configurables, déduplication, email) | — | P2 | 🟡 partiel |
| T-8.4 | Rapports (HTML exécutif, brief décisionnel JSON, impression PDF, planification) | — | P2 | 🟡 **HTML exécutif + brief JSON + impression PDF faits (2026-12-24)** ; planification et historique persisté à faire |
| T-8.5 | Questions de veille sourcées (« données insuffisantes » autorisé) | P11 | P2 | ⬜ todo |
| T-8.6 | Citations et preuves consultables (onglet Preuves) | P2b | P1 | ✅ |
| T-8.7 | Évaluation méthodologique (précision/rappel, faux positifs) | P13 | P2 | 🟡 partiel — évaluation descriptive livrée le 2026-12-29 (PR #30) : couverture, preuves vérifiées, revues humaines ; précision/rappel réels toujours TODO (pas de vérité terrain) |
| T-8.8 | Tableau de bord stratégique & arbitrage Opportunités/Menaces/Risques/Avantages | — | P3 | 🟡 **SWOT 4 catégories + validation analyste + onglet signaux faibles faits (2026-12-24)** |

**Constat d'audit (mis à jour 2026-12-24)** : `reports.service.ts` génère désormais un
rapport exécutif HTML complet (cadrage, SWOT sourcé, signaux faibles, tendances, QCV,
CRAAP/bruit séparés, recommandations déterministes) et un brief JSON
`GET /reports/project/:projectId/decision-brief` consommé par `/projects/:id/report`
(impression PDF via `@media print`). La planification et l'historique persisté restent
à faire. `alertes.service.ts` utilise toujours des seuils fixes `0,8`/`0,6` et
déduplique par `contains(message)`. `StrategicInsightService` expose désormais
`summary` et `PATCH status` (`PROPOSED`/`VALIDATED`/`REJECTED`). Correctifs ajoutés :
filtre `project_id` manquant dans `analyseProject`, dédoublonnage `getUserProjectIds`,
et suppression du N+1 dans `TrendDetectionService`.

---

### CH-9 — Architecture et industrialisation

**Objectif** : rendre la plateforme exploitable sur la durée : isolation en
profondeur, CI/CD, sauvegardes, observabilité, maîtrise des coûts.

| ID | Tâche | Prio | État |
|---|---|---|---|
| T-9.1 | RLS PostgreSQL (défense en profondeur) | P2 | 🟡 partiel — RLS défensive permissive livrée le 2026-12-29 (PR #30, migration `20261229130000_ch9_rls_defense_in_depth`) ; activation stricte (`FORCE`) après branchement du contexte Prisma |
| T-9.2 | CI/CD (lint, tests, build, migrations vérifiées) | P1 | 🟡 CI verte sur `main` (post-PR #30), CD absent ; job Intégration réelle MinIO/ClamAV sauté tant que `MINIO_CI_IMAGE` non définie |
| T-9.3 | Observabilité (logs structurés, métriques, traces) | P2 | 🟡 partiel — logs structurés d'orchestration CH-7 ; métriques/traces absents |
| T-9.4 | Sauvegarde/restauration et plan de reprise | P0 | 🟡 partiel — chaîne locale prouvée (T-0.6), procédures CH-9 documentées ; dump de production en attente d'autorisation |
| T-9.5 | Performance et coûts (stockage, LLM) | P2 | ⬜ todo |
| T-9.6 | Suppression du legacy (`Source`, `RawData`, `WatchResult`, ETL parallèle) | P3 | ⬜ todo |
| T-9.7 | Décision Redis/BullMQ (voir ADR-010) | P2 | ⬜ todo |

---

## 4. Séquence recommandée (dépendances réelles, pas la numérotation)

### Jalons

| Jalon | Contenu | Condition de sortie |
|---|---|---|
| **J1 — Sécuriser le travail local** | T-0.7 (checkpoint git) | ✅ clos : code publié (`6f23315`, 8 commits, CI verte), documentation publiée (`28acd21`, CI verte), archive chiffrée vérifiée |
| **J2 — Débloquer la production** | T-0.10, T-0.6, T-0.3, T-0.9 | Sauvegarde restaurée, périmètre de migration arbitré, migration appliquée, uploads persistés |
| **J3 — Récupérer la valeur perdue** | T-0.4 | Les ≈ 6 463 documents perdus sont recollectés ou une décision explicite les abandonne |
| **J4 — Prouver l'isolation** | T-0.5 | Tests HTTP JWT/guards/IDOR verts sur tous les domaines |
| **J5 — Rendre la qualification utilisable** | T-5.7, T-5.11, T-5.12 | Décisions persistées, branchées, configurables, écran de revue |
| **J6 — Mesurer et décider** | T-6.2, T-5.8, T-5.9, T-7.1, T-6.6 | Bruit, CRAAP, prompts contextualisés, orchestration, criticité |
| **J7 — Industrialiser** | CH-2, CH-3, CH-9 | Sessions sûres, stockage fiable, CI/CD, sauvegardes, RLS |

### Point d'étape du 2026-12-29 (PR #30, `main` `dbaf4ad`)

- **CH-5 → CH-9 complétés** (périmètre strict, CH-0 à CH-4 inchangés) :
  explicabilité de qualification (T-5.14), criticité P×I expliquée (T-6.8),
  orchestration à la demande traitement → IA explicite (T-7.1 partiel),
  diffusion expliquée + évaluation méthodologique descriptive (T-8.7 partiel),
  healthchecks + RLS défensive (T-9.1 partiel). Détail et limites :
  `ETAT_AVANCEMENT_VEILLEAI.md` (synthèse 2026-12-29) et `EXPLOITATION_CH9.md`.
- **Correctif DI de tests** (`5193e5e`) : l'erreur pré-existante de résolution
  Nest (`ExternalIngestionService` index [4], héritée de la PR #29) dans les
  specs HTTP de collecte est résolue ; run `main` post-merge vert.
- **Non livré, assumé** : T-6.3 (importance/nouveauté/urgence), T-5.8 CRAAP
  contenu, `PipelineRun` persistant et files (T-7.2/T-7.3), RLS stricte
  `FORCE`, job CI d'intégration MinIO (variable `MINIO_CI_IMAGE` à définir
  par un humain).
- **Prochaine séquence recommandée** : (1) lot réel web/PDF de bout en bout ;
  (2) T-5.8 CRAAP contenu puis T-6.3 scores séparés ; (3) T-7.2 journal
  `PipelineRun` ; (4) branchement du contexte RLS puis activation stricte.

### Point d'étape du 2026-12-27 (HEAD `6ea94a2`)

- **Phases 1-2 (collecte → traitement → extraction/OCR) : fermées au Lot 4**
  (`ef9c107`) — voir `COLLECTE_TRAITEMENT.md`. **Lot 3 frontend collecte clos** :
  configurateur de règles versionnées, simulation et comparaison déjà câblés
  (`c5037f4`) ; relance ciblée des sources `FAILED` ajoutée (`6ea94a2`, T-1.12).
- **Analyse** : correctifs signaux faibles/tendances/anomalies ci-dessus
  (`4576ffc`, `d6e8b0e`, `8bdb567`) ; ne pas déclarer CH-6 clos (criticité,
  importance/nouveauté/urgence restent à faire).
- **Rôles** : `MANAGER` confirmé (écriture projet + validation CRAAP, pas
  d'administration d'organisation ; codes d'adhésion = `EQUIPE_VEILLE`/
  `LECTEUR` uniquement) — preuve : `org-access-roles.spec.ts` (6 tests).
- **Prochaine séquence recommandée** : (1) lot réel web/PDF de bout en bout
  pour valider les correctifs d'analyse sur données non contrôlées ;
  (2) `T-5.8` CRAAP puis `T-6.3`/`T-6.4` (scores séparés, criticité) ;
  (3) `T-7.1` orchestration automatique traitement → enrichissement → insights ;
  (4) production toujours sur autorisation explicite (J2 : T-0.3/T-0.9).

### Ordre détaillé

1. **T-0.7** — ✅ **fait le 2026-12-07** : 124 fichiers publiés en 8 commits
   (`f15b48d..6f23315`) puis documentation en `28acd21` ; CI verte
   (`47828869447`, `47831012449`) ; production inchangée. **J1 clos.**
2. **T-0.10** — ✅ **clos le 2026-12-08** : décision humaine **scénario A**
   (5 migrations ensemble, fenêtre contrôlée) ; ADR-011 `ACCEPTÉE`. Analyse
   (`ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`) : atomicité **par fichier**
   vérifiée, matrice de reprise M1→M5, rollback à base de `pg_dump`. **Exécution
   `NO-GO`** jusqu'aux prérequis P1–P9.
3. **T-0.6** — 🟡 **chaîne prouvée en local le 2026-12-08** :
   `PLAN_SAUVEGARDE_RESTAURATION_T0_6.md`, `scripts/backup/` et
   `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md` — dump `-Fc`
   chiffré GPG AES-256 (192 148 → 104 891 octets), SHA-256, déchiffrement
   identique, restauration jetable validée (459 lignes, 61 lignes de rapport
   identiques), base supprimée après contrôle, base conservée sur échec. Restent
   le **dump de production**, la restauration de ce dump et la **copie hors
   machine** — autorisation distincte requise.
   > **Clôture locale du 2026-12-08** : la chaîne de sauvegarde/restauration est
   > considérée `DONE_LOCAL` (rapport de test + `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md`).
   > Seules les opérations de **production** restent ouvertes : dump prod, restauration
   > de ce dump, égalité des comptes, copie hors site, passphrase séparée. Ne pas
   > rejouer les tests locaux déjà prouvés.
4. **T-0.3** — fenêtre de maintenance (arrêt API/scheduler, migration, contrôle index).
5. **T-0.9** — volume de persistance des uploads + sauvegarde de l'existant.
6. **T-0.4** — recollecte des documents perdus.
7. **T-0.5** — tests HTTP adversariaux multi-tenant.
8. **T-3.5 / T-3.3 / T-2.2 / T-2.3** — sécurité documentaire et sessions (P0).
9. **T-5.7 / T-5.11 / T-5.12** — qualification exploitable (✅ locaux).
10. **T-6.2** — bruit (✅ local validé sur lot contrôlé), puis **T-5.8** CRAAP
    après le CRUD de configuration et un lot réel, **T-5.9** prompts, **T-7.1** orchestration,
    **T-6.4** criticité.
11. Puis CH-8 (recommandations, rapports, évaluation), CH-9 (RLS, CI, observabilité).
12. En parallèle continu : T-0.8 (dettes sécurité), T-9.6 (legacy), T-4.4/T-4.5.

> **Séquence de reprise fonctionnelle (note datée du 2026-12-08, non normative
> tant qu'elle n'est pas autorisée)** : une fois les prérequis production levés ou
> explicitement différés, l'ordre de travail proposé est `T-5.7` → CRUD de
> configuration (mots-clés, concurrents) → `T-5.12a` → `T-5.11` → `T-5.12b`,
> puis `T-1.5`/`T-1.6` (Playwright), `T-6.2` (bruit et pertinence), `T-5.8`
> (CRAAP), `T-6.3`/`T-6.4` (scoring et matrice de criticité). Cet ordre complète
> la liste ci-dessus : il ne renomme, ne supprime ni ne renumérote aucune tâche.
> Détail : `CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` §4.

---

## 5. Critères de validation transverses

Une tâche ne passe `DONE` que si **tous** ces points sont vrais :

- [ ] Le comportement est vérifié par un test automatisé ou une preuve reproductible.
- [ ] `npx tsc --noEmit` = 0 erreur.
- [ ] `npm run build` OK.
- [ ] La suite de tests est verte (actuellement **24 suites / 122 tests**).
- [ ] Aucune régression d'isolation multi-projets / multi-tenant.
- [ ] Aucun pays, secteur, concurrent ou mot-clé codé en dur ajouté.
- [ ] Aucun secret exposé (code, logs, documentation, dépôt).
- [ ] La preuve est inscrite dans `ETAT_AVANCEMENT_VEILLEAI.md`.
- [ ] Si production : sauvegarde préalable + autorisation explicite + rollback écrit.

---

## 6. Décisions ouvertes (à arbitrer par un humain)

| # | Question | Impact | ADR |
|---|---|---|---|
| 1 | Appliquer les 5 migrations ensemble ou seulement la déduplication ? | production | ADR-011 — **`ACCEPTÉE` le 2026-12-08** : scénario **A** validé (5 migrations) ; exécution `NO-GO` jusqu'aux prérequis |
| 2 | Quand et comment commiter le **code** restant (124 fichiers) ? | risque de perte | ADR-014 — **résolue le 2026-12-07** : 8 commits C1–C8 poussés |
| 3 | Migrer les jetons vers des cookies `HttpOnly` maintenant ou après la dédup ? | sécurité | ADR-008 |
| 4 | Disque + volume, MinIO ou S3 pour les documents ? | coût/exploitation | ADR-009 |
| 5 | Introduire Redis/BullMQ avant ou après l'orchestrateur ? | complexité | ADR-010 |
| 6 | Recollecter les ≈ 6 463 documents ou accepter la perte ? | valeur métier | ADR-015 |
| 7 | Playwright : nouvel connecteur ou remplacement des connecteurs HTTP ? | dette | ADR-007 |

---

## 7. Règle permanente de gestion des tâches

Cette règle s'applique à **toutes** les missions futures.

**Avant** :
1. Lire `ROADMAP_GLOBALE_VEILLEAI.md` puis `ETAT_AVANCEMENT_VEILLEAI.md`.
2. Identifier les tâches `DONE`, `IN PROGRESS`, `TODO`, `BLOCKED`, `PARTIAL`.
3. Vérifier que la tâche autorisée existe et que ses dépendances sont satisfaites.
4. Passer la tâche à `IN PROGRESS` **avant** de coder.

**Pendant** : noter les fichiers touchés et les problèmes rencontrés.

**Après** :
1. Ne passer `DONE` que si le critère d'acceptation est vérifié (preuve à l'appui).
2. Ajouter la preuve (test, commande, fichier, migration, endpoint).
3. Mettre à jour les dépendances et la prochaine action.
4. Laisser `BLOCKED` ce qui attend une autorisation ou une ressource.
5. Ne jamais déclarer `DONE` parce que « le code existe ».

---

## 8. Renvois

- Index documentaire maintenu : [`README.md`](./README.md) ; suivi et preuves :
  `ETAT_AVANCEMENT_VEILLEAI.md` ; décisions : `DECISIONS_ARCHITECTURE_VEILLEAI.md` ;
  cible : `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` ;
  collecte/traitement : `COLLECTE_TRAITEMENT.md` ; méthodologie :
  `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`.
- Les anciens audits/rapports datés autrefois cités ici (sécurité, déduplication,
  P3, prompts d'exécution) ont été supprimés lors du nettoyage du 2026-12-26 et
  restent consultables dans l'historique Git (`git log -- docs/`).
