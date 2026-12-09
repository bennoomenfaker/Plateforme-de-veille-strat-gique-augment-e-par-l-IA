# T-0.6 — Rapport de test local : sauvegarde chiffrée et restauration

> **Date** : 2026-12-08, 12:48–12:53 (Europe/Paris)
> **Périmètre** : **poste local uniquement** — conteneur `veille-db-1`, base
> `veille_db` (PostgreSQL 15.18), scripts `scripts/backup/`.
> **Hors périmètre, non exécuté** : production `/srv/veille`, VPS, toute
> migration, tout arrêt/redémarrage de conteneur, toute écriture dans `veille_db`,
> tout commit/push.
> **Objets liés** : `PLAN_SAUVEGARDE_RESTAURATION_T0_6.md`,
> `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`, ADR-011.

---

## 1. Verdict

| Question | Réponse |
|---|---|
| La chaîne locale dump → chiffrement → vérification → restauration → comparaison fonctionne-t-elle ? | **OUI — GO local** |
| T-0.6 est-elle terminée ? | **NON — `PARTIAL`** : il manque le **dump de production** rapatrié/vérifié et la **copie hors machine** |
| Des données ont-elles été modifiées ? | **NON** — uniquement des `SELECT` sur `veille_db` |
| Des bases jetables subsistent-elles ? | **NON** — les deux bases de test ont été supprimées après contrôle |
| Des défauts ont-ils été trouvés ? | **OUI, 2** — corrigés, dont un prouvé par test négatif (§6) |

**Statut T-0.6** : `PARTIAL`. La restauration est **prouvée en local** ; la
sauvegarde **de production** reste à produire et à prouver (P1 de T-0.10 non
satisfait pour la prod).

## 2. Prérequis et permissions (objectif 1)

| Contrôle | Résultat |
|---|---|
| Scripts présents, exécutables (`755`) | ✅ `pg_backup.sh`, `pg_verify_dump.sh`, `pg_restore_test.sh` |
| `bash -n` sur les 3 scripts | ✅ |
| Client PostgreSQL sur l'hôte | ⚠️ absent → tout passe par `docker exec` (comme prévu) |
| Outils dans `veille-db-1` | ✅ `pg_dump`/`pg_restore` **15.18**, serveur **15.18** |
| `gpg` | ✅ 2.4.4 |
| Conteneur `veille-db-1` | ✅ actif ; **aucun conteneur arrêté ni redémarré** |
| Base `veille_db` | ✅ 11 Mo, accessible en lecture |
| Passphrase `~/.config/veille-backup/passphrase-db.txt` | ❌ **absente au départ** malgré l'annonce |
| Décision utilisateur | ✅ « La créer maintenant » → créée (`umask 077`, `600`, 48 octets aléatoires base64, **aucun fichier écrasé**) |
| Empreinte du fichier de passphrase (pas le contenu) | `ee0bcad2…f07f5a` |

Aucun secret n'a été affiché ; seule l'empreinte SHA-256 du **fichier** est
consignée.

## 3. Sauvegarde et chiffrement (objectifs 2–4)

Commande :

```bash
cd ~/workSpace/veille/scripts/backup
./pg_backup.sh --encrypt --label local-t06
```

| Élément | Valeur |
|---|---|
| Dump | `~/backups/veille/db/20261208-125020_veille_db_local-t06.dump` |
| Taille dump | **192 148 octets** |
| SHA-256 dump | `02131a27b82c688e01aabe3549c6b618c0169b22a72ac9926f0db0e4216ded5b` |
| Archive chiffrée | `…dump.gpg` — **104 891 octets** |
| SHA-256 archive | `9985bdb29bcfbcbaed1afd254c3832028dc3db2620fe27cd2379035f8ed07031` |
| Chiffrement | GPG symétrique AES-256, S2K SHA-512 itéré |
| Contrôle `sha256sum -c` | ✅ dump **OK**, archive **OK** |
| Manifeste | present, `dump_bytes=192148`, serveur/outils 15.18 |

Le script re-déchiffre immédiatement l'archive et la compare au dump avant de
rendre la main : ✅.

Contenu du manifeste (extrait) : `schema.tables=44`, `schema.columns=455`,
`schema.indexes=102`, `schema.invalid_indexes=0`, `extensions=plpgsql`,
`rows.total=459`, `migrations.total=16`, `migrations.finished=16`,
`migrations.failed_unresolved=0`, `checks.rawitem_project_hash_dups=0`.

## 4. Vérification d'archive sans restauration

```bash
./pg_verify_dump.sh ~/backups/veille/db/20261208-125020_veille_db_local-t06.dump.gpg
```

```
OK checksum SHA-256 conforme
OK déchiffrement GPG
OK archive lisible (sommaire pg_restore)
-- entrées: 256 · tables: 44 · TABLE DATA: 44 · index: 58 · contraintes: 44 (dont FK: 41)
OK données présentes (TABLE DATA > 0)
OK taille du dump déchiffré = manifeste (192148 octets)
Archive valide.
```

## 5. Déchiffrement indépendant (objectif 5)

Déchiffrement manuel de l'archive vers un fichier temporaire, puis :

| Contrôle | Résultat |
|---|---|
| `cmp` dump initial ↔ dump déchiffré | ✅ **identique octet à octet** |
| SHA-256 des deux fichiers | ✅ `02131a27…16ded5b` pour les deux |
| Déchiffrement avec une passphrase erronée | ✅ **rejeté** (code d'échec), aucun faux positif |

## 6. Restauration en base jetable (objectifs 6–8)

### 6.1 Test nominal

```bash
RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION \
  ./pg_restore_test.sh ~/backups/veille/db/20261208-125020_veille_db_local-t06.dump.gpg --confirm
```

Déroulé réel :

| Étape | Résultat |
|---|---|
| 1. Vérification d'archive | ✅ |
| 2. Création `veille_restore_test_20261208_125109` | ✅ base vide dédiée |
| 3. `pg_restore --single-transaction --exit-on-error` | ✅ **1–2 s** |
| 4. Rapport d'intégrité vs manifeste | ✅ **61 lignes comparées, identiques** |
| 5. Contrôles ciblés | ✅ index invalides `0` · migrations échouées non résolues `0` · doublons `(project_id,hash)` `0` |
| 6. Suppression de la base jetable | ✅ **après** « RESTAURATION VALIDÉE — 459 lignes restaurées » |
| Base restante après test | ✅ **aucune** |

Le test a été relancé après correction (base `…125207`) avec le même résultat,
puis une seconde fois pour le chemin d'échec (§6.2). Aucune base de test ne
subsiste.

### 6.2 Défaut n° 1 — manifeste d'une archive `.gpg`

**Symptôme** : premier lancement, `ERREUR: manifeste introuvable:
…dump.gpg.manifest.txt`. Le script cherchait `X.dump.gpg.manifest.txt` au lieu de
`X.dump.manifest.txt`.

**Portée** : échec **avant** toute création de base — aucune donnée touchée.
**Correction** : même résolution que `pg_verify_dump.sh` (retrait du suffixe
`.gpg`/`.asc`). Relance : ✅.

### 6.3 Défaut n° 2 — suppression d'une base non validée

**Symptôme (à la lecture)** : sur échec de `pg_restore`, le `trap cleanup`
supprimait la base alors que le message annonçait « conservée pour diagnostic ».
Contraire à l'objectif 8.

**Correction** : drapeau `VALIDATED` ; la suppression n'a lieu que si la
comparaison a réussi. En cas d'échec, la base est conservée et la commande de
suppression manuelle est affichée.

**Test négatif** (copie tronquée à 120 000 octets, dans `/tmp`, archive valide
intacte) :

```
pg_restore: error: could not read from input file: end of file
ERREUR: pg_restore a échoué ; base veille_restore_test_negatif conservée pour diagnostic
!! base jetable … CONSERVÉE (test non validé)
```

Base effectivement présente après l'échec, puis supprimée **manuellement** ;
aucune base restante. Comportement conforme à l'objectif 8.

### 6.4 Contrôles comparatifs source ↔ restauré

| Contrôle | Source (manifeste) | Restauré | Verdict |
|---|---|---|---|
| Tables / colonnes / index / contraintes | 44 / 455 / 102 / 85 | identiques | ✅ |
| Index invalides | 0 | 0 | ✅ |
| `rows.total` | 459 | 459 | ✅ |
| Migrations `_prisma_migrations` | 16 / 16 terminées / 0 échec | identique | ✅ |
| Doublons `(project_id, hash)` | 0 | 0 | ✅ |
| Extensions | `plpgsql` | `plpgsql` | ✅ |

Comparaison **ligne à ligne** du rapport : 61 lignes, **aucun écart**.

### 6.5 Source inchangée après le test

Nouveau rapport d'intégrité sur `veille_db` : 61 lignes comparables
**identiques** au manifeste du dump. Comptages : `RawItem=25`,
`ProcessedItem=25`, `EnrichedItem=25`, 16 migrations. Aucune écriture.

## 7. Limites respectées

- Aucune connexion SSH, aucun accès à `/srv/veille` ni au VPS.
- Aucune migration exécutée ; aucun conteneur arrêté/redémarré.
- Aucune écriture dans `veille_db` (SELECT uniquement).
- Aucun fichier préexistant supprimé ; seuls des artefacts créés par ce test
  (`/tmp/opencode/t06-run`) ont été nettoyés.
- Aucun commit, aucun push ; `HEAD = 75d13ce`, modifications locales préservées.

## 8. Artefacts et journal

| Élément | Chemin |
|---|---|
| Archive chiffrée + dump + manifeste + checksums | `~/backups/veille/db/20261208-125020_veille_db_local-t06.dump{,.gpg,.manifest.txt,.sha256}` |
| Journal du test (logs) | `/tmp/opencode/t06-run/` (01-backup, 02-verify, 03/04-restore, source-now, negative) |
| Passphrase | `~/.config/veille-backup/passphrase-db.txt` (`600`) |

**À faire par l'utilisateur** : copier l'archive `.gpg`, son `.sha256` et le
manifeste sur un **support distinct** ; la passphrase ne doit pas aller sur le
même support. L'archive non chiffrée `…dump` peut être supprimée après cette
copie, mais **seulement après** confirmation explicite (le script ne le fait
jamais tout seul).

## 9. Conditions restantes avant de clore T-0.6

| # | Condition | État |
|---|---|---|
| 1 | Chaîne locale complète prouvée | ✅ ce rapport |
| 2 | Dump **de production** produit, rapatrié, SHA-256 vérifié | ❌ autorisation requise |
| 3 | Restauration **de ce dump prod** en base jetable locale | ❌ après 2 |
| 4 | Égalité des comptes prod (≈ 15 821 `RawItem`) et `failed_unresolved=0` | ❌ après 3 |
| 5 | Copie hors machine de l'archive + manifeste | ❌ action utilisateur |
| 6 | Contrôle que `veille_db` de prod n'a pas varié pendant le dump (fenêtre) | ❌ lié à 2 |

Tant que 2–5 ne sont pas vrais, **P1 reste non satisfait** et la migration de
production reste **NO-GO**.

## 10. Amélioration cosmétique notée (non bloquante)

Le manifeste contient deux lignes de ``psql`` (`Output format is unaligned.`,
`Pager usage is off.`) issues des méta-commandes `\pset`. Elles sont identiques
des deux côtés et n'affectent pas la comparaison. Un `psql -q` aux appels
supprimerait ce bruit ; à faire lors d'une prochaine retouche, hors test.
