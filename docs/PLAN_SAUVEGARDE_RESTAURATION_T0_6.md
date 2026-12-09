# T-0.6 — Plan de sauvegarde et de restauration PostgreSQL

> **Date** : 2026-12-08
> **Statut** : **préparation locale terminée** — scripts écrits et testés en local
> (dump, checksum, chiffrement, vérification d'archive, comparaison d'intégrité).
> **La restauration dans une base jetable n'a pas encore été exécutée** : elle
> crée une base et exige une autorisation distincte (§9).
> **Périmètre** : aucune connexion à la production, aucun `pg_dump` prod, aucune
> base créée ou supprimée, aucun conteneur arrêté, aucune migration, aucun
> déploiement, aucun commit/push.
> **Documents liés** : `ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md`,
> `PRECONTROLES_PRODUCTION_DEDUP.md` §7, `ETAT_AVANCEMENT_VEILLEAI.md`,
> ADR-011 (`ACCEPTÉE` : scénario A, exécution `NO-GO`).

---

## 1. Constat de l'environnement (2026-12-08, local)

| Élément | Constat | Conséquence |
|---|---|---|
| Client PostgreSQL sur l'hôte | **absent** (`pg_dump`, `pg_restore`, `psql` : command not found) | toutes les commandes passent par `docker exec` |
| Outils dans `veille-db-1` | `pg_dump` / `pg_restore` / `psql` **15.18** | compatibles avec un serveur 15.x |
| Serveur de production | PostgreSQL **15.17** | `pg_dump` 15.18 ≥ serveur : dump autorisé |
| Base locale `veille_db` | 11 Mo, 44 tables, 455 colonnes, 85 contraintes, 0 séquence, extension `plpgsql` seule | permet de tester la chaîne complète sans prod |
| Base de production | ~99 Mo, 15 821 `RawItem`, 0 `RawData` | sauvegarde rapide, volume négligeable |
| Disque local | 220 Go libres sur `/` | aucune contrainte |
| `gpg` | 2.4.4 | chiffrement AES-256 symétrique disponible |
| Sauvegardes existantes | `~/backups/veille/` = archives **code** (GPG v1/v2/v3) ; base : seule archive du **2026-03-06**, sans `RawItem` | **aucun point de restauration utilisable** |
| Répertoire de sauvegarde DB | `~/backups/veille/db/` (créé par le script, `700`) | hors dépôt Git |

**Pourquoi `pg_dump -Fc` et pas une copie de volume** : archive logique
**cohérente** (instantané), portable entre versions 15.x, sélective (`pg_restore
-l/-t`), vérifiable sans restaurer, et restaurable dans une base jetable — ce qui
est exactement le besoin de T-0.6. Une copie à froid du volume n'est pas portable
et ne prouve rien. **Limite** : pas d'archivage WAL → pas de PITR ; le RPO est
l'instant du dump (suffisant pour cette migration).

## 2. Livrables (scripts locaux, non commités)

| Fichier | Rôle |
|---|---|
| `scripts/backup/pg_backup.sh` | dump `-Fc -Z 9`, manifeste d'intégrité, SHA-256, chiffrement GPG optionnel, refus si espace/versions insuffisants |
| `scripts/backup/pg_verify_dump.sh` | vérifie checksum, déchiffrement, sommaire `pg_restore --list`, présence de `TABLE DATA`, taille vs manifeste — **sans restaurer** |
| `scripts/backup/pg_restore_test.sh` | restaure dans une base **jetable locale** `veille_restore_test_*`, compare le rapport d'intégrité au manifeste, supprime la base |
| `scripts/backup/integrity_report.sql` | rapport déterministe `clé=valeur` (tables, colonnes, contraintes, index invalides, comptes exacts par table, historique Prisma, doublons) |

Aucun de ces fichiers ne contient de secret. Ils ne suppriment jamais de
sauvegarde et ne touchent qu'à des bases `veille_restore_test_*`.

## 3. Chaîne de sauvegarde (locale ou production)

### 3.1 Dump

```bash
cd ~/workSpace/veille/scripts/backup

# Simulation (n'écrit rien)
./pg_backup.sh --dry-run

# Dump local (conteneur veille-db-1, base veille_db)
./pg_backup.sh --label local

# Dump + chiffrement GPG AES-256 (passphrase 600 obligatoire)
./pg_backup.sh --encrypt --label prod
```

Options utiles : `--container`, `--db`, `--user`, `--out-dir`, `--label`,
`--encrypt`, `--remove-plain` (à n'utiliser **qu'après** un test de restauration
réussi), `--dry-run`.

Produits (par défaut dans `~/backups/veille/db/`) :

```
20261208-124226_veille_db_local.dump
20261208-124226_veille_db_local.dump.manifest.txt
20261208-124226_veille_db_local.dump.sha256
[optional] .dump.gpg + .dump.gpg.sha256
```

Le manifeste contient : horodatage, conteneur, base, rôle, versions serveur et
`pg_dump`, taille, durée, puis le rapport d'intégrité complet (comptes exacts).

### 3.2 Vérification (sans restauration)

```bash
./pg_verify_dump.sh ~/backups/veille/db/20261208-124226_veille_db_local.dump
# archive chiffrée :
PASSPHRASE_FILE=~/.config/veille-backup/passphrase-db.txt \
  ./pg_verify_dump.sh ~/backups/veille/db/20261208-124226_veille_db_local.dump.gpg
```

Contrôles bloquants : checksum, archive lisible, `TABLE DATA > 0`, taille
conforme au manifeste.

### 3.3 Production — commandes **à autorisation distincte**

À exécuter **sur le VPS**, en lecture seule sur la base, sans arrêt de service
(le dump est cohérent). L'IP et les identifiants ne figurent pas dans ce dépôt.

```bash
# 1) Sur le VPS : dump dans un répertoire 700, propriétaire admin
ssh admin@<IP_VPS_PROD>
umask 077
mkdir -p ~/backups/veille-db && chmod 700 ~/backups/veille-db
docker exec veille-db-1 pg_dump -U "$DB_USER" -d veille_db -Fc -Z 9 \
  > ~/backups/veille-db/$(date +%Y%m%d-%H%M%S)_veille_db_prod.dump
sha256sum ~/backups/veille-db/*_veille_db_prod.dump > ~/backups/veille-db/LATEST.sha256

# 2) Manifeste d'intégrité (comptes exacts au moment du dump)
docker exec -i veille-db-1 psql -U "$DB_USER" -d veille_db \
  < /chemin/vers/integrity_report.sql > ~/backups/veille-db/manifest.txt
```

```bash
# 3) Depuis le poste local : rapatriement (aucun secret dans la commande)
rsync -av --progress admin@<IP_VPS_PROD>:~/backups/veille-db/ ~/backups/veille/db/
```

Puis, **en local** : `pg_verify_dump.sh`, restauration jetable (§4), et
suppression des copies temporaires non chiffrées si nécessaire (jamais celle du
VPS avant validation).

> **Ne pas** lancer `pg_dump` en production sans autorisation : c'est une lecture
> lourde mais légitime ; elle doit être planifiée (impact disque/I-O) et
> consignée.

## 4. Restauration dans une base jetable (poste local uniquement)

```bash
cd ~/workSpace/veille/scripts/backup

RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION \
  ./pg_restore_test.sh ~/backups/veille/db/<dump>.dump \
  --confirm --target veille_restore_test_20261208
```

Déroulé : vérification d'archive → `createdb` → `pg_restore --single-transaction
--exit-on-error --no-owner --no-privileges` → rapport d'intégrité → comparaison
au manifeste → `dropdb` (sauf `--keep`).

**Garde-fous intégrés** : nom de base obligatoirement `veille_restore_test_*` ;
`--confirm` obligatoire ; variable `RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION`
obligatoire ; refus de `veille_db` ; base conservée en cas d'échec pour
diagnostic (commande de suppression affichée).

**Interdit** : exécuter cette procédure sur le VPS (création/suppression de base
sur le serveur).

## 5. Contrôles d'intégrité et de volumétrie

Le rapport compare, entre source et restauré :

| Contrôle | Attendu | Bloquant |
|---|---|---|
| `schema.tables`, `schema.columns`, `schema.constraints`, `schema.indexes`, `schema.triggers`, `schema.sequences`, `extensions` | identiques | oui |
| `schema.invalid_indexes` | `0` | oui |
| `rows.<Table>` et `rows.total` | identiques au manifeste | oui (dump pris API arrêtée) |
| `migrations.total`, `migrations.finished`, `migrations.distinct_names` | identiques | oui |
| `migrations.failed_unresolved` | `0` | oui |
| `checks.rawitem_project_hash_dups` | `0` (ou `colonne_absente` avant migration) | oui après migration |
| `pg_restore --list` : `TABLE`, `TABLE DATA`, `INDEX`, `CONSTRAINT`, `FK` | ≥ manifeste du TOC | oui |
| `info.db_size_bytes`, `info.public_size_bytes` | informatifs | non |

**Cas du dump « à chaud »** : si l'API tourne pendant le dump, les comptes pris
juste après peuvent varier de quelques lignes. Règle : la sauvegarde **de la
fenêtre de migration** est prise **API/scheduler arrêtés** → égalité stricte
exigée. Hors fenêtre, l'égalité stricte n'est pas un critère de GO ; les
contrôles structurels (schéma, index, migrations, doublons) le restent.

## 6. Protection des identifiants et des fichiers

- **Aucun mot de passe sur la ligne de commande** : `docker exec` utilise
  l'authentification locale du conteneur ; aucune variable `PGPASSWORD` n'est
  exportée. Le `.env` n'est jamais lu par les scripts.
- `umask 077` dans chaque script ; répertoire de sortie `700`, fichiers `600`.
- Passphrase GPG dans `~/.config/veille-backup/passphrase-db.txt` (`600`
  obligatoire, vérifié) ; **jamais** dans le dépôt, un ticket, un chat ou un
  journal de commandes.
- Sauvegardes **hors dépôt Git** (`~/backups/`) ; le `.gitignore` exclut déjà
  `backend/.env` et `.env`.
- Chiffrement AES-256 (S2K SHA-512 itéré) ; le script **déchiffre et compare**
  l'archive après chiffrement pour prouver qu'elle est restaurable.
- **Copie hors machine obligatoire** : le disque local ne protège ni d'une panne
  ni d'un chiffrement ransomware. Copie sur support distinct/offsite à faire par
  l'utilisateur ; les archives et la passphrase ne doivent **pas** finir sur le
  même support.
- Rétention recommandée : 7 quotidiennes, 4 hebdomadaires, 3 mensuelles.
  **Aucune suppression automatique** : supprimer une ancienne archive seulement
  après vérification de la nouvelle (`pg_verify_dump.sh` + test de restauration),
  et avec confirmation explicite.
- Journalisation : le script affiche les chemins et checksums, jamais la
  passphrase.

## 7. Procédure d'urgence (avant/après migration)

1. **Avant** la fenêtre : dump API arrêtée → `pg_verify_dump.sh` → **test de
   restauration local** → vérifier `rows.total` et `failed_unresolved=0` →
   conserver l'archive chiffrée sur deux supports.
2. **Pendant** : si une migration échoue, ne pas redémarrer l'API en boucle
   (le `Dockerfile` rejoue `migrate deploy` → `P3009`). Suivre la matrice
   M1→M5 de `ANALYSE_T0_10…` : `migrate resolve --rolled-back <nom>`, correction,
   redéploiement.
3. **Rollback base** : restauration du dump (`pg_restore --clean --if-exists`
   dans la base cible **après arrêt de l'API**), puis redéploiement de l'image
   `408b6dc`. Le rollback applicatif seul est sûr (colonnes/tables inconnues
   ignorées), mais ne défait pas M5.
4. **Point de non-retour M5** : dès que le nouveau code crée des doublons
   `(project_id, hash)`, l'index global `UNIQUE(hash)` ne peut plus être recréé
   sans purge. Décider du rollback **avant** toute écriture du nouveau code.

## 8. Critères GO / NO-GO de T-0.6

| # | Critère | État 2026-12-08 |
|---|---|---|
| 1 | Scripts écrits, syntaxe valide, garde-fous testés | ✅ |
| 2 | Dump local produit, checksum vérifié, archive lisible | ✅ (192 148 octets, 44 `TABLE DATA`) |
| 3 | Chiffrement GPG produit, déchiffré et comparé | ✅ (104 891 octets, déchiffré identique) |
| 4 | Rapport d'intégrité déterministe, comparable | ✅ (61 lignes comparées, identique) |
| 5 | Dump **de production** rapatrié et vérifié | ❌ autorisation requise |
| 6 | **Restauration réelle** dans une base jetable | ✅ **localement le 2026-12-08** (dump local chiffré, base supprimée après validation) |
| 7 | Égalité des comptes et `failed_unresolved=0` après restauration | ✅ **localement** (459 lignes, 0 écart) — reste à refaire sur le dump **prod** |
| 8 | Copie hors machine de l'archive + manifeste | ❌ action utilisateur |
| 9 | Procédure de rollback écrite et relue | ✅ (§7) |
| 10 | Comportement en cas d'échec : base conservée, diagnostic intact | ✅ test négatif du 2026-12-08 |

**Preuves locales** : `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`.

**T-0.6 sera `DONE`** quand 5 et 8 seront vrais **et** que 6–7 auront été
refaits sur le dump **de production**. Tant que ce n'est pas le cas, la
sauvegarde de production n'est **pas** un point de restauration prouvé : P1 de
l'analyse T-0.10 reste **non satisfait**, donc la migration reste **NO-GO**.

## 9. Commandes nécessitant une autorisation distincte

| # | Commande | Effet | Risque |
|---|---|---|---|
| 1 | `ssh admin@<IP_VPS_PROD>` puis `docker exec veille-db-1 pg_dump … > fichier` | lecture prod, écrit un fichier sur le VPS | I/O disque, lecture lourde ; aucun arrêt |
| 2 | `rsync` du dump VPS → poste local | transfert de données hors du serveur | données potentiellement sensibles |
| 3 | `RESTORE_TARGET_ACK=… ./pg_restore_test.sh … --confirm` | **crée**, restaure, compare et **supprime** une base locale `veille_restore_test_*` (conservée si le test échoue) | local uniquement |
| 4 | `gpg --symmetric` sur l'archive prod | chiffrement | passphrase à protéger |
| 5 | copie de l'archive vers un support distinct | sauvegarde hors machine | action utilisateur |
| 6 | `pg_restore` de rollback sur la base prod | **écrase** la base | arrêt API obligatoire, autorisation explicite |
| 7 | mise en place d'un cron de sauvegarde sur le VPS | sauvegardes récurrentes | disque, rotation, secrets |

Aucune de ces commandes n'a été exécutée. Les tests locaux n'ont touché que
`/tmp/opencode` et le conteneur local `veille-db-1` (lecture seule sur la base,
aucune base créée).

## 10. Validation locale effectuée (preuves)

| Test | Résultat |
|---|---|
| `pg_backup.sh --dry-run` | plan affiché, aucune écriture |
| `pg_backup.sh` (non chiffré) | 192 148 octets, 44 tables, 44 `TABLE DATA`, SHA-256 calculé |
| `pg_verify_dump.sh` | checksum OK, archive lisible, `TABLE DATA = 44`, taille = manifeste |
| `pg_backup.sh --encrypt` + `pg_verify_dump.sh` | archive `.gpg` **104 891 octets**, déchiffrement OK, dump identique octet à octet |
| mauvaise passphrase | échec propre (code 1), pas de faux positif |
| rapport d'intégrité | 61 lignes déterministes, comparaison source/manifeste **identique** |
| garde-fous `pg_restore_test.sh` | refus sans `--confirm`, sans `ACK`, avec un nom de base interdit |
| **restauration réelle** (2026-12-08) | base `veille_restore_test_20261208_125109` : restauration 1–2 s, **61 lignes identiques**, 459 lignes, doublons 0, migration échouée 0, **base supprimée après validation** |
| **test négatif** (archive tronquée) | `pg_restore` échoue, **base conservée** pour diagnostic, message de suppression manuelle ; comportement corrigé et prouvé |
| source après test | `veille_db` inchangée (61 lignes identiques au manifeste, aucun écrit) |
| `bash -n` sur les 3 scripts | OK |

**Défauts corrigés pendant le test** : (1) manifeste introuvable pour une archive
`.gpg` (résolution `X.dump.gpg` → `X.dump.manifest.txt`) ; (2) base jetable
supprimée par le `trap` même quand la restauration échouait (drapeau
`VALIDATED`). Détail et preuves : `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md`.

**Reste non testé** : dump **de production** et restauration de **ce** dump
(autorisations §9.1–9.3).
