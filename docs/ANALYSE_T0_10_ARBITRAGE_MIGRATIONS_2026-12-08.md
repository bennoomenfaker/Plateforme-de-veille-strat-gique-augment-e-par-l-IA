# T-0.10 — Analyse et arbitrage des 5 migrations en attente

> **Date** : 2026-12-08
> **Statut** : analyse livrée le 2026-12-08 (ADR-011 était alors `OUVERTE`).
> **Mise à jour du même jour** : **décision humaine prise — scénario A validé** ;
> ADR-011 est **`ACCEPTÉE`** (périmètre tranché). L'**exécution reste `NO-GO`**
> tant que P1, P4, P5, P6 et P8 ne sont pas satisfaits. Voir
> `DECISIONS_ARCHITECTURE_VEILLEAI.md` (ADR-011, « Décision humaine ») et
> `ETAT_AVANCEMENT_VEILLEAI.md` (T-0.10 `DONE`). Le corps de ce document est
> conservé tel quel : il décrit l'état **avant** la décision.
> **Périmètre** : lecture seule de la production ; vérifications empiriques sur des
> bases **jetables locales**. Aucune migration exécutée en production, aucun service
> arrêté, aucune écriture prod, aucun commit/push.
> **Documents liés** : `PRECONTROLES_PRODUCTION_DEDUP.md`,
> `DECISIONS_ARCHITECTURE_VEILLEAI.md` (ADR-011), `ETAT_AVANCEMENT_VEILLEAI.md`,
> `ROADMAP_GLOBALE_VEILLEAI.md`.

---

## 1. Objet et méthode

Décider du périmètre de la prochaine migration de production : appliquer **les 5
migrations en attente** (scénario A), **la déduplication seule** (scénario B), ou
**ne rien appliquer** (scénario C).

Méthode :

1. lecture des 5 `migration.sql` et du schéma Prisma ;
2. confrontation au code déployé (`408b6dc`) et au code local (C8) ;
3. vérification des dépendances, verrous et précontrôles déjà documentés ;
4. **vérification empirique du comportement transactionnel** de Prisma 6.19.3 sur
   PostgreSQL 15.18, sur des bases jetables locales (`txprobe_t010*`, supprimées
   après le test) ;
5. réévaluation des critères de reprise et de rollback.

## 2. Correctif important : hypothèse transactionnelle

L'analyse initiale supposait qu'un échec annulait automatiquement les instructions
déjà exécutées. **Cette hypothèse doit être corrigée et précisée.**

### 2.1 Constats vérifiés

| # | Constat | Preuve |
|---|---|---|
| C1 | **Aucun `BEGIN`/`COMMIT`** dans les 5 fichiers de migration | `grep` sur les 5 `migration.sql` : aucun marqueur |
| C2 | **Prisma 6.19.3 n'ajoute pas de transaction explicite** autour du fichier | un fichier contenant `CREATE INDEX CONCURRENTLY` est appliqué avec succès ; or cette instruction est interdite dans un bloc transactionnel |
| C3 | **Chaque fichier est néanmoins appliqué atomiquement** sur PostgreSQL 15 | fichier à 2 instructions, la 2ᵉ échoue : la 1ʳᵉ est annulée (table absente), `applied_steps_count = 0` |
| C4 | **Les migrations précédentes restent appliquées** | fichier 1 réussit, fichier 2 échoue : fichier 1 `finished`, fichier 2 `finished = false` |
| C5 | **L'échec bloque les déploiements suivants** | redéploiement → `P3009`, tant qu'un `migrate resolve` n'a pas été exécuté |
| C6 | La reprise documentée fonctionne | `migrate resolve --rolled-back <nom>` puis `migrate deploy` → migration réappliquée, `_prisma_migrations` contient une ligne annulée + une ligne réussie |

### 2.2 Pourquoi C2 et C3 ne se contredisent pas

Prisma envoie **le fichier entier comme un seul batch** de requêtes. PostgreSQL
exécute un batch multi-instructions dans **une transaction implicite unique** : si
une instruction échoue, le batch est annulé. L'atomicité observée vient donc de
PostgreSQL, **pas** d'un `BEGIN` ajouté par Prisma.

Conséquences :

- l'atomicité est **par fichier**, pas pour l'ensemble des 5 ;
- elle est réelle pour ces 5 fichiers (aucune instruction non transactionnelle) ;
- elle n'est **pas un contrat documenté** de Prisma Migrate : elle dépend du mode
  d'envoi du SQL (un fichier contenant `CONCURRENTLY` serait envoyé autrement) ;
- il ne faut donc pas la considérer comme une garantie éternelle, mais comme un
  comportement **vérifié pour ce couple Prisma 6.19.3 / PostgreSQL 15** et à
  revalider après montée de version.

### 2.3 Garantie réelle pour le scénario A

> En cas d'échec, l'état est : **« préfixe des migrations réussies + migration en
> échec entièrement annulée »**. Il n'existe pas d'état « à moitié migré » à
> l'intérieur d'un fichier, et il n'existe **pas** de transaction globale des 5.

C'est un modèle de reprise simple, mais il faut le documenter explicitement : la
transaction globale n'existe pas.

## 3. Matrice de reprise après échec

Hypothèse : application dans l'ordre des timestamps, API/scheduler arrêtés,
`prisma migrate deploy`. État de départ : 11 migrations appliquées.

| Migration en échec | État de la base | État `_prisma_migrations` | Reprise |
|---|---|---|---|
| **M1** `20261202192919_add_evidence_qcv_versioning` | **11 appliquées** — M1 entièrement annulée | M1 : `finished_at NULL`, `rolled_back_at NULL`, `applied_steps_count = 0` ; aucune ligne M2–M5 | Corriger la cause (type/table résiduel ?), `migrate resolve --rolled-back M1`, puis `migrate deploy` |
| **M2** `20261203120000_source_registry_attempts_status_reason` | **M1 appliquée** ; M2 annulée | M1 `finished` ; M2 en échec ; aucune ligne M3–M5 | Corriger (conflit de table/enum/FK), `resolve --rolled-back M2`, `migrate deploy` |
| **M3** `20261203140000_qcv_evidence_visibility` | **M1–M2 appliquées** ; M3 annulée (un seul `ALTER`) | M1–M2 `finished` ; M3 en échec | Corriger, `resolve --rolled-back M3`, `migrate deploy` |
| **M4** `20261204170000_p3_qualification_schema` | **M1–M3 appliquées** ; M4 annulée | M1–M3 `finished` ; M4 en échec | Cause probable : index unique `ProcessedItem(project_id, id)` ou FK. Vérifier les doublons, corriger, `resolve --rolled-back M4`, `migrate deploy` |
| **M5** `20261206150000_dedup_rawitem_project_hash` | **M1–M4 appliquées** ; **`RawItem` conserve son ancien index global** (M5 annulée) | M1–M4 `finished` ; M5 en échec | Vérifier l'index (`RawItem_hash_key` présent ?), les doublons `(project_id, hash)`, les verrous ; corriger, `resolve --rolled-back M5`, `migrate deploy` |

Cas particuliers :

- **Arrêt du conteneur/DB entre deux fichiers** : le fichier précédent est commité,
  le suivant n'a pas de ligne → le redéploiement reprend au bon endroit.
- **Échec après un `DROP INDEX`** : impossible ici, car M5 est atomique ; l'ancien
  index est restauré par le rollback du batch. C'est le point rassurant du modèle.
- **Redémarrage automatique de l'API** : le `CMD ... && node dist/main` échoue et le
  conteneur boucle (`restart: unless-stopped`) tant que `P3009` n'est pas résolu.
  **Il faut arrêter le conteneur API pendant la reprise**, sinon boucle de restart.

Commandes de diagnostic (lecture seule) :

```sql
SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count, left(logs, 200)
FROM _prisma_migrations
ORDER BY started_at;

SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'RawItem';

SELECT project_id, hash, count(*) FROM "RawItem"
GROUP BY project_id, hash HAVING count(*) > 1;
```

## 4. Analyse des verrous (confirmation)

| Instruction | Verrou | Portée |
|---|---|---|
| `ALTER TABLE ... ADD COLUMN` avec `DEFAULT` constant (PG 11+) | `ACCESS EXCLUSIVE` bref, **sans réécriture** | tables ciblées |
| `CREATE INDEX` (non `CONCURRENTLY`) | `SHARE` — bloque les écritures, autorise les lectures | table indexée |
| `DROP INDEX` | `ACCESS EXCLUSIVE` — bloque lectures **et** écritures | table indexée |
| `CREATE TYPE`, `CREATE TABLE`, `ADD CONSTRAINT ... FOREIGN KEY` | verrous sur les objets neufs (vides) | instantané |

Volume concerné : 15 821 `RawItem`, 590 `ProcessedItem`, 99 Mo. Les verrous sont
attendus très courts, mais **M5 bloque `RawItem` en lecture+écriture** : la fenêtre
doit être sans trafic (API/scheduler arrêtés). Aucune des 5 migrations n'utilise
`CONCURRENTLY`.

## 5. Scénarios A / B / C réévalués

| Scénario | Ce qui change avec la vérification | Verdict |
|---|---|---|
| **A. Les 5 en une fenêtre** | L'atomicité est **par fichier**, pas globale ; la reprise est un préfixe + `resolve`, pas un rollback global. Risque maîtrisé si sauvegarde + reprise documentée. | **Recommandé** sous conditions |
| **B. Dédup seule + `resolve --applied`** | Ne change rien au problème transactionnel ; crée un historique hors ordre et laisse 4 migrations P3 en attente, que le `Dockerfile` réappliquera au prochain déploiement. | Déconseillé |
| **C. Ne rien appliquer** | Aucun risque de migration, mais la perte silencieuse continue et le drift code/schéma s'aggrave. | Déconseillé |

## 6. Critères de rollback (réévalués)

### 6.1 Rollback applicatif (image `408b6dc`)

Le retour à l'ancienne image **ne nécessite pas** de rollback de base :

- l'ancien client Prisma sélectionne des colonnes explicites → les colonnes
  ajoutées sont ignorées ;
- il ne connaît pas les nouvelles tables → il ne les interroge jamais ;
- après M5, `findUnique({ where: { hash } })` reste exécutable sans index unique
  (scan de 15 821 lignes, coût négligeable) ;
- seul effet de bord : la déduplication inter-projets redevient possible côté
  données, et les compteurs de doublons de l'ancien code changent.

**Conclusion : le rollback applicatif est sûr et indépendant du rollback base.**

### 6.2 Rollback base

| Méthode | Garantie | Remarque |
|---|---|---|
| **Restauration du dump `pg_dump -Fc`** | Complète | **Seule méthode fiable** ; dépend de T-0.6 |
| SQL inverse manuel | Partielle | Perd les données créées depuis (preuves, qualifications) ; à réserver au forward-fix |
| `migrate resolve --rolled-back` | Ne défait rien | Ne fait que débloquer l'historique ; ne remplace pas un rollback |

**Point de non-retour M5** : dès que des doublons `(project_id, hash)` existent
(créés par le nouveau code), il devient impossible de recréer l'index global
`UNIQUE(hash)` sans purge de données. Le rollback base doit donc être décidé
**avant** que le nouveau code n'écrive des doublons.

## 7. Prérequis GO/NO-GO (mis à jour)

| # | Prérequis | État |
|---|---|---|
| P1 | Sauvegarde fraîche `pg_dump -Fc` **restaurée et vérifiée** | ❌ à faire (T-0.6) |
| P2 | Périmètre tranché (A recommandé) | ✅ **scénario A validé le 2026-12-08** (ADR-011 `ACCEPTÉE`) |
| P3 | Image applicative alignée sur les 5 migrations | ⏳ à préparer |
| P4 | Sauvegarde de `/app/uploads` + volume persistant | ❌ à faire (T-0.9) |
| P5 | Fenêtre : API/scheduler arrêtés, aucun job en cours | ⏳ à planifier |
| P6 | Vérifier `_prisma_migrations` : **aucune ligne** `finished_at NULL AND rolled_back_at NULL` | ⏳ pré-vol |
| P7 | Vérifier l'index `RawItem_hash_key` et 0 doublon `(project_id, hash)` | ✅ déjà contrôlé (0 doublon) |
| P8 | **Répétition à blanc sur une copie restaurée** : appliquer les 5, vérifier, puis tester une reprise après échec simulé | ❌ à faire |
| P9 | Plan de reprise écrit : arrêt API, `resolve --rolled-back`, redéploiement, vérifications | ✅ documenté ici |

## 8. Décision demandée

| Élément | État |
|---|---|
| Analyse des 5 migrations | ✅ réalisée |
| Vérification transactionnelle | ✅ réalisée (empirique, Prisma 6.19.3 / PG 15.18) |
| Recommandation technique | **A** — les 5 en une fenêtre contrôlée, sous conditions |
| Décision humaine d'appliquer A | ✅ **prise le 2026-12-08 : scénario A validé** |
| Exécution en production | ⛔ **NO-GO** tant que P1, P4, P5, P6, P8 ne sont pas satisfaits |

**Mise à jour du 2026-12-08** : **ADR-011 est `ACCEPTÉE`** (décision humaine —
scénario A). L'analyse ci-dessus reste la référence technique ; la décision
humaine porte sur le **périmètre**, jamais sur l'autorisation d'exécuter.

---

## Annexe — protocole de vérification empirique

Bases jetables locales créées dans `veille-db-1` (PostgreSQL 15.18), supprimées
après test. Trois scénarios :

1. migration à deux instructions dont la seconde échoue → première annulée ;
2. deux fichiers, le second échoue → premier appliqué, second non ;
3. `CREATE INDEX CONCURRENTLY` seul → succès, donc pas de transaction explicite
   ajoutée par Prisma.

Puis reprise complète : `migrate deploy` → `P3009` → `migrate resolve --rolled-back`
→ correction → `migrate deploy` → succès, avec une ligne annulée + une ligne
réussie dans `_prisma_migrations` (même motif que les 2 doublons historiques
observés en production, donc **non bloquants**).
