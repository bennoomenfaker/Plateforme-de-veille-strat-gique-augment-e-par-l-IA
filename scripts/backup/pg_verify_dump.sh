#!/usr/bin/env bash
# pg_verify_dump.sh — vérifie une sauvegarde `pg_dump -Fc` SANS la restaurer.
#
# Contrôles :
#   1. checksum SHA-256 (fichier .sha256 adjacent, si présent) ;
#   2. déchiffrement GPG si l'archive est `.gpg` ;
#   3. lecture du sommaire par `pg_restore --list` (archive valide) ;
#   4. présence d'au moins une entrée TABLE DATA ;
#   5. cohérence de taille avec le manifeste, si présent.
#
# Aucune base n'est créée, modifiée ou supprimée.
#
# Exemples :
#   ./pg_verify_dump.sh ~/backups/veille/db/20261208-120000_veille_db_manual.dump
#   ./pg_verify_dump.sh ...dump.gpg --passphrase-file ~/.config/veille-backup/passphrase-db.txt

set -Eeuo pipefail
umask 077

CONTAINER="${PG_CONTAINER:-veille-db-1}"
PASSPHRASE_FILE="${PASSPHRASE_FILE:-$HOME/.config/veille-backup/passphrase-db.txt}"
SCHEMA_ONLY=0

die() { printf 'ERREUR: %s\n' "$*" >&2; exit 1; }
ok()  { printf '  OK   %s\n' "$*"; }
bad() { printf '  KO   %s\n' "$*" >&2; }

usage() { sed -n '2,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

DUMP=""
while (($#)); do
  case "$1" in
    --container) CONTAINER=${2:?}; shift 2 ;;
    --passphrase-file) PASSPHRASE_FILE=${2:?}; shift 2 ;;
    --schema-only) SCHEMA_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "argument inconnu: $1" ;;
    *) DUMP=$1; shift ;;
  esac
done
[[ -n $DUMP ]] || { usage; exit 2; }
[[ -f $DUMP ]] || die "fichier introuvable: $DUMP"
command -v docker >/dev/null || die "docker introuvable"
[[ $(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true) == true ]] \
  || die "conteneur non démarré: $CONTAINER"

TMPDIR=$(mktemp -d /tmp/opencode/pgverify.XXXXXX)
trap 'rm -rf -- "$TMPDIR"' EXIT

PLAIN="$DUMP"
IS_ENC=0
case "$DUMP" in
  *.gpg|*.asc) IS_ENC=1 ;;
esac

echo "Vérification de $(basename -- "$DUMP")"

# 1. checksum
if [[ -f ${DUMP}.sha256 ]]; then
  if (cd -- "$(dirname -- "$DUMP")" && sha256sum -c --status "$(basename -- "$DUMP").sha256"); then
    ok "checksum SHA-256 conforme"
  else
    bad "checksum SHA-256 NON conforme"
    exit 1
  fi
else
  printf '  --   pas de fichier .sha256 adjacent (non bloquant hors production)\n'
fi

# 2. déchiffrement éventuel
if (( IS_ENC )); then
  command -v gpg >/dev/null || die "gpg introuvable"
  [[ -f $PASSPHRASE_FILE ]] || die "passphrase absente: $PASSPHRASE_FILE"
  PLAIN="$TMPDIR/dump.dec"
  gpg --batch --yes --quiet --pinentry-mode loopback \
      --passphrase-file "$PASSPHRASE_FILE" --decrypt --output "$PLAIN" "$DUMP" \
    || die "déchiffrement impossible (passphrase ?)"
  ok "déchiffrement GPG"
fi

# 3. sommaire
TOC="$TMPDIR/toc.txt"
if ! docker exec -i "$CONTAINER" pg_restore --list < "$PLAIN" > "$TOC" 2> "$TMPDIR/toc.err"; then
  bad "archive illisible par pg_restore"
  sed -n '1,5p' "$TMPDIR/toc.err" >&2
  exit 1
fi
ok "archive lisible (sommaire pg_restore)"

ENTRIES=$(grep -cE '^[0-9]+;' "$TOC" || true)
read -r TABLES TABLEDATA INDEXES CONSTRAINTS FKS < <(awk '/^[0-9]+;/ {
  if ($4 == "TABLE" && $5 == "DATA") d++;
  else if ($4 == "TABLE") t++;
  else if ($4 == "INDEX") i++;
  else if ($4 == "CONSTRAINT") c++;
  else if ($4 == "FK" && $5 == "CONSTRAINT") f++;
} END { print t+0, d+0, i+0, c+0, f+0 }' "$TOC")

printf '  --   entrées: %s · tables: %s · TABLE DATA: %s · index: %s · contraintes: %s (dont FK: %s)\n' \
  "$ENTRIES" "$TABLES" "$TABLEDATA" "$INDEXES" "$CONSTRAINTS" "$FKS"

if (( SCHEMA_ONLY )); then
  (( TABLES > 0 )) || { bad "aucune table dans le sommaire"; exit 1; }
  ok "dump schéma seul : au moins une table"
else
  (( TABLEDATA > 0 )) || { bad "aucune entrée TABLE DATA : dump de données vide ou corrompu"; exit 1; }
  ok "données présentes (TABLE DATA > 0)"
fi

# 4. taille vs manifeste
MANIFEST="${DUMP}.manifest.txt"
if [[ ! -f $MANIFEST && $DUMP == *.gpg ]]; then MANIFEST="${DUMP%.gpg}.manifest.txt"; fi
if [[ -f $MANIFEST ]]; then
  EXPECTED=$(awk -F= '/^# dump_bytes=/{print $2}' "$MANIFEST" | head -1)
  ACTUAL=$(stat -c '%s' "$PLAIN")
  if [[ -n ${EXPECTED:-} ]]; then
    if (( EXPECTED == ACTUAL )); then
      ok "taille du dump déchiffré = manifeste ($ACTUAL octets)"
    else
      bad "taille $ACTUAL ≠ manifeste $EXPECTED"
      exit 1
    fi
  fi
fi

echo "Archive valide."
