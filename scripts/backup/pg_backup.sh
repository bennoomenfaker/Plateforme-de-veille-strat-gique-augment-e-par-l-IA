#!/usr/bin/env bash
# pg_backup.sh — sauvegarde PostgreSQL logique (`pg_dump -Fc`) + manifeste
# d'intégrité, checksum et chiffrement optionnel.
#
# Conçu pour tourner SANS client PostgreSQL sur l'hôte : `pg_dump` est exécuté
# dans le conteneur via `docker exec` (aucun mot de passe sur la ligne de
# commande, aucune variable PGPASSWORD exportée).
#
# Ce script ne supprime JAMAIS de sauvegarde et ne touche à aucune base.
#
# Exemples :
#   ./pg_backup.sh                                   # local, non chiffré
#   ./pg_backup.sh --encrypt                         # + GPG AES-256
#   ./pg_backup.sh --out-dir /mnt/disque/veille-db   # support distinct
#   ./pg_backup.sh --dry-run                         # affiche le plan
#
# Codes de sortie : 0 OK · 2 argument invalide · 3 prérequis manquant
#                   4 échec dump · 5 échec chiffrement/vérification

set -Eeuo pipefail
umask 077

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
INTEGRITY_SQL="${SCRIPT_DIR}/integrity_report.sql"

CONTAINER="${PG_CONTAINER:-veille-db-1}"
DATABASE="${PG_DATABASE:-veille_db}"
DB_USER="${PG_USER:-eya}"
OUT_DIR="${BACKUP_DIR:-$HOME/backups/veille/db}"
LABEL="${LABEL:-manual}"
COMPRESS_LEVEL="${COMPRESS_LEVEL:-9}"
ENCRYPT=0
REMOVE_PLAIN=0
DRY_RUN=0
PASSPHRASE_FILE="${PASSPHRASE_FILE:-$HOME/.config/veille-backup/passphrase-db.txt}"

die() { printf 'ERREUR: %s\n' "$*" >&2; exit "${2:-1}"; }
log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }

usage() {
  sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options :
  --container NOM     conteneur PostgreSQL (défaut : $PG_CONTAINER ou veille-db-1)
  --db NOM            base à sauvegarder (défaut : $PG_DATABASE ou veille_db)
  --user NOM          rôle PostgreSQL (défaut : $PG_USER ou eya)
  --out-dir DOSSIER   destination (défaut : ~/backups/veille/db)
  --label TEXTE       étiquette courte ajoutée au nom (défaut : manual)
  --encrypt           chiffre l'archive en GPG AES-256 (symétrique)
  --passphrase-file F fichier de passphrase (défaut : ~/.config/veille-backup/passphrase-db.txt)
  --remove-plain      supprime le .dump après chiffrement vérifié
  --dry-run           affiche les commandes sans rien exécuter
  -h, --help          cette aide
EOF
}

while (($#)); do
  case "$1" in
    --container) CONTAINER=${2:?}; shift 2 ;;
    --db) DATABASE=${2:?}; shift 2 ;;
    --user) DB_USER=${2:?}; shift 2 ;;
    --out-dir) OUT_DIR=${2:?}; shift 2 ;;
    --label) LABEL=${2:?}; shift 2 ;;
    --encrypt) ENCRYPT=1; shift ;;
    --passphrase-file) PASSPHRASE_FILE=${2:?}; shift 2 ;;
    --remove-plain) REMOVE_PLAIN=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "argument inconnu: $1" 2 ;;
  esac
done

[[ $LABEL =~ ^[A-Za-z0-9._-]+$ ]] || die "label invalide: $LABEL" 2
[[ $DATABASE =~ ^[A-Za-z0-9_]+$ ]] || die "nom de base invalide: $DATABASE" 2
[[ -f $INTEGRITY_SQL ]] || die "integrity_report.sql introuvable: $INTEGRITY_SQL" 3

command -v docker >/dev/null || die "docker introuvable" 3
command -v sha256sum >/dev/null || die "sha256sum introuvable" 3
[[ $(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true) == true ]] \
  || die "conteneur non démarré: $CONTAINER" 3

SERVER_VERSION=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DATABASE" -tAc 'SHOW server_version' | tr -d '[:space:]')
PGDUMP_VERSION=$(docker exec "$CONTAINER" pg_dump --version | sed -E 's/.* ([0-9]+(\.[0-9]+)*).*/\1/')
SERVER_MAJOR=${SERVER_VERSION%%.*}
PGDUMP_MAJOR=${PGDUMP_VERSION%%.*}
[[ -n $SERVER_VERSION && -n $PGDUMP_VERSION ]] || die "versions illisibles (serveur='$SERVER_VERSION', pg_dump='$PGDUMP_VERSION')" 3
(( PGDUMP_MAJOR >= SERVER_MAJOR )) || die "pg_dump $PGDUMP_VERSION < serveur $SERVER_VERSION : dump impossible" 3

DB_SIZE=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DATABASE" -tAc "SELECT pg_database_size(current_database())" | tr -d '[:space:]')
STAMP=$(date +%Y%m%d-%H%M%S)
BASENAME="${STAMP}_${DATABASE}_${LABEL}"
DUMP="${OUT_DIR}/${BASENAME}.dump"
PARTIAL="${OUT_DIR}/.${BASENAME}.dump.partial"

if (( ENCRYPT )); then
  [[ -f $PASSPHRASE_FILE ]] || die "passphrase absente: $PASSPHRASE_FILE" 3
  PERMS=$(stat -c '%a' "$PASSPHRASE_FILE")
  [[ $PERMS == 600 || $PERMS == 400 ]] || die "passphrase $PASSPHRASE_FILE doit être 600/400 (actuel: $PERMS)" 3
  command -v gpg >/dev/null || die "gpg introuvable" 3
fi

if (( DRY_RUN )); then
  cat <<EOF
Plan de sauvegarde (dry-run, rien n'est exécuté) :
  conteneur        : $CONTAINER
  base / rôle      : $DATABASE / $DB_USER
  versions         : serveur $SERVER_VERSION ; pg_dump $PGDUMP_VERSION
  taille base      : $DB_SIZE octets
  sortie           : $DUMP
  manifeste        : ${DUMP}.manifest.txt
  checksum         : ${DUMP}.sha256
  chiffrement      : $([[ $ENCRYPT == 1 ]] && echo "GPG AES-256 ($PASSPHRASE_FILE)" || echo "non")
  commande dump    : docker exec $CONTAINER pg_dump -U $DB_USER -d $DATABASE -Fc -Z $COMPRESS_LEVEL
EOF
  exit 0
fi

mkdir -p -- "$OUT_DIR"
chmod 700 -- "$OUT_DIR"
AVAIL_KB=$(df -Pk "$OUT_DIR" | awk 'NR==2 {print $4}')
NEED_KB=$(( DB_SIZE / 1024 * 3 + 1048576 ))
(( AVAIL_KB > NEED_KB )) || die "espace insuffisant dans $OUT_DIR : ${AVAIL_KB} Ko libres, ~${NEED_KB} Ko requis" 3

cleanup() { [[ -f $PARTIAL ]] && rm -f -- "$PARTIAL"; }
trap cleanup EXIT

log "dump de $DATABASE (serveur $SERVER_VERSION, pg_dump $PGDUMP_VERSION) → $DUMP"
START=$(date +%s)
if ! docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DATABASE" -Fc -Z "$COMPRESS_LEVEL" > "$PARTIAL"; then
  die "échec de pg_dump (code ${PIPESTATUS[0]:-?}) ; aucun fichier final écrit" 4
fi
(( $(stat -c '%s' "$PARTIAL") > 0 )) || die "dump vide" 4
mv -- "$PARTIAL" "$DUMP"
chmod 600 -- "$DUMP"
trap - EXIT
DURATION=$(( $(date +%s) - START ))

log "manifeste d'intégrité"
MANIFEST="${DUMP}.manifest.txt"
{
  echo "# veilleai-db-backup"
  echo "# created_at=$(date -Iseconds)"
  echo "# container=$CONTAINER"
  echo "# database=$DATABASE"
  echo "# db_user=$DB_USER"
  echo "# server_version=$SERVER_VERSION"
  echo "# pg_dump_version=$PGDUMP_VERSION"
  echo "# compress_level=$COMPRESS_LEVEL"
  echo "# dump_bytes=$(stat -c '%s' "$DUMP")"
  echo "# duration_s=$DURATION"
  echo "# hot_backup=yes (pg_dump = instantané cohérent, API non arrêtée)"
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DATABASE" -f - < "$INTEGRITY_SQL"
} > "$MANIFEST"
chmod 600 -- "$MANIFEST"

DUMP_SHA=$(sha256sum -- "$DUMP" | awk '{print $1}')
printf '%s  %s\n' "$DUMP_SHA" "$(basename -- "$DUMP")" > "${DUMP}.sha256"
chmod 600 -- "${DUMP}.sha256"

FINAL="$DUMP"
if (( ENCRYPT )); then
  log "chiffrement GPG AES-256"
  ENC="${DUMP}.gpg"
  if ! gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$PASSPHRASE_FILE" \
        --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 \
        --output "$ENC" "$DUMP"; then
    rm -f -- "$ENC"
    die "échec du chiffrement GPG" 5
  fi
  chmod 600 -- "$ENC"
  VERIFY_TMP=$(mktemp "${OUT_DIR}/.verify.XXXXXX")
  if ! gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$PASSPHRASE_FILE" --decrypt --output "$VERIFY_TMP" "$ENC"; then
    rm -f -- "$ENC" "$VERIFY_TMP"
    die "le déchiffrement de vérification a échoué" 5
  fi
  if ! cmp -s -- "$DUMP" "$VERIFY_TMP"; then
    rm -f -- "$ENC" "$VERIFY_TMP"
    die "l'archive chiffrée ne restitue pas le dump à l'identique" 5
  fi
  rm -f -- "$VERIFY_TMP"
  ENC_SHA=$(sha256sum -- "$ENC" | awk '{print $1}')
  printf '%s  %s\n' "$ENC_SHA" "$(basename -- "$ENC")" > "${ENC}.sha256"
  chmod 600 -- "${ENC}.sha256"
  FINAL="$ENC"
  if (( REMOVE_PLAIN )); then
    rm -f -- "$DUMP" "${DUMP}.sha256"
    log "dump non chiffré supprimé (--remove-plain)"
  fi
fi

cat <<EOF

Sauvegarde terminée.
  archive    : $FINAL
  taille     : $(stat -c '%s' "$FINAL") octets
  sha256     : $(sha256sum -- "$FINAL" | awk '{print $1}')
  manifeste  : $MANIFEST
  durée dump : ${DURATION}s
  base       : $DATABASE ($DB_SIZE octets avant dump)

Rappels :
  - copier l'archive + le manifeste sur un support distinct (autre disque/offsite) ;
  - vérifier avant toute restauration : ./pg_verify_dump.sh "$FINAL"
  - ce script ne supprime aucune ancienne sauvegarde.
EOF
