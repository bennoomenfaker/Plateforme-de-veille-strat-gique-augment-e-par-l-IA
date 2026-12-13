#!/usr/bin/env bash
# pg_restore_test.sh — restaure une sauvegarde dans une base JETABLE locale et
# vérifie l'intégrité/volumétrie par comparaison avec le manifeste du dump.
#
# Garde-fous :
#   - la base cible DOIT s'appeler `veille_restore_test_*` ;
#   - `--confirm` est obligatoire ;
#   - la variable RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION est obligatoire ;
#   - la base est supprimée en fin de test (sauf --keep), jamais une autre.
#
# Cette procédure ne doit être lancée QUE sur le poste local. Sur le serveur de
# production, elle est interdite (création/suppression de base).
#
# Exemple :
#   RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION \
#     ./pg_restore_test.sh ~/backups/veille/db/20261208-120000_veille_db_manual.dump \
#     --confirm --manifest ~/backups/veille/db/20261208-120000_veille_db_manual.dump.manifest.txt

set -Eeuo pipefail
umask 077

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
INTEGRITY_SQL="${SCRIPT_DIR}/integrity_report.sql"

CONTAINER="${PG_CONTAINER:-veille-db-1}"
DB_USER="${PG_USER:-eya}"
PASSPHRASE_FILE="${PASSPHRASE_FILE:-$HOME/.config/veille-backup/passphrase-db.txt}"
TARGET=""
MANIFEST=""
CONFIRMED=0
KEEP=0
DUMP=""

die() { printf 'ERREUR: %s\n' "$*" >&2; exit 1; }
ok()  { printf '  OK   %s\n' "$*"; }
bad() { printf '  KO   %s\n' "$*" >&2; }

usage() { sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while (($#)); do
  case "$1" in
    --container) CONTAINER=${2:?}; shift 2 ;;
    --user) DB_USER=${2:?}; shift 2 ;;
    --target) TARGET=${2:?}; shift 2 ;;
    --manifest) MANIFEST=${2:?}; shift 2 ;;
    --passphrase-file) PASSPHRASE_FILE=${2:?}; shift 2 ;;
    --confirm) CONFIRMED=1; shift ;;
    --keep) KEEP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "argument inconnu: $1" ;;
    *) DUMP=$1; shift ;;
  esac
done

[[ -n $DUMP && -f $DUMP ]] || { usage; exit 2; }
(( CONFIRMED )) || die "ajoute --confirm pour autoriser la création d'une base jetable"
[[ ${RESTORE_TARGET_ACK:-} == "I_AM_NOT_ON_PRODUCTION" ]] \
  || die "exporte RESTORE_TARGET_ACK=I_AM_NOT_ON_PRODUCTION (garde-fou anti-production)"
[[ -f $INTEGRITY_SQL ]] || die "integrity_report.sql introuvable"
command -v docker >/dev/null || die "docker introuvable"
[[ $(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true) == true ]] \
  || die "conteneur non démarré: $CONTAINER"

STAMP=$(date +%Y%m%d_%H%M%S)
[[ -n $TARGET ]] || TARGET="veille_restore_test_${STAMP}"
[[ $TARGET =~ ^veille_restore_test_[a-z0-9_]{1,40}$ ]] \
  || die "nom de base interdit: $TARGET (doit être veille_restore_test_*)"
[[ $TARGET != "veille_db" ]] || die "base de production refusée"

if [[ -z $MANIFEST ]]; then
  MANIFEST="${DUMP}.manifest.txt"
  # Le manifeste est produit à côté du dump non chiffré : `X.dump.gpg` → `X.dump.manifest.txt`.
  if [[ $DUMP == *.gpg || $DUMP == *.asc ]]; then MANIFEST="${DUMP%.*}.manifest.txt"; fi
fi
[[ -f $MANIFEST ]] || die "manifeste introuvable: $MANIFEST (requis pour comparer)"

echo "=== 1/5 Vérification de l'archive ==="
"${SCRIPT_DIR}/pg_verify_dump.sh" "$DUMP" --container "$CONTAINER" --passphrase-file "$PASSPHRASE_FILE"

TMPDIR=$(mktemp -d /tmp/opencode/pgrestore.XXXXXX)
PLAIN="$DUMP"
DB_CREATED=0
VALIDATED=0

cleanup() {
  if (( DB_CREATED )) && (( ! KEEP )); then
    if (( VALIDATED )); then
      printf '  ..   suppression de la base jetable %s\n' "$TARGET"
      docker exec "$CONTAINER" dropdb -U "$DB_USER" --if-exists "$TARGET" >/dev/null 2>&1 || true
    else
      printf '  !!   base jetable %s CONSERVÉE (test non validé) ; suppression manuelle :\n' "$TARGET" >&2
      printf '       docker exec %s dropdb -U %s %s\n' "$CONTAINER" "$DB_USER" "$TARGET" >&2
    fi
  fi
  rm -rf -- "$TMPDIR"
}
trap cleanup EXIT

case "$DUMP" in
  *.gpg|*.asc)
    PLAIN="$TMPDIR/dump.dec"
    gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$PASSPHRASE_FILE" --decrypt --output "$PLAIN" "$DUMP" \
      || die "déchiffrement impossible"
    ;;
esac

echo "=== 2/5 Création de la base jetable $TARGET ==="
EXISTS=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname = '$TARGET'")
[[ -z $EXISTS ]] || die "la base $TARGET existe déjà ; choisis un autre --target"
docker exec "$CONTAINER" createdb -U "$DB_USER" "$TARGET" \
  || die "création de $TARGET impossible"
DB_CREATED=1
ok "base créée (vide)"

echo "=== 3/5 Restauration (--single-transaction --exit-on-error) ==="
START=$(date +%s)
docker exec -i "$CONTAINER" pg_restore -U "$DB_USER" -d "$TARGET" \
  --exit-on-error --no-owner --no-privileges --single-transaction < "$PLAIN" \
  || die "pg_restore a échoué ; base $TARGET conservée pour diagnostic"
DURATION=$(( $(date +%s) - START ))
ok "restauration terminée en ${DURATION}s"

echo "=== 4/5 Comparaison intégrité/volumétrie avec le manifeste ==="
REPORT="$TMPDIR/restored.report"
docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$TARGET" -f - < "$INTEGRITY_SQL" > "$REPORT"

# Lignes comparables : ni en-tête, ni tailles, ni version du serveur (peut
# différer légitimement d'un patch entre source et cible).
filter() { grep -vE '^(#|info\.|server_version_num=|$)' "$1"; }
filter "$MANIFEST" > "$TMPDIR/expected.txt"
filter "$REPORT"   > "$TMPDIR/actual.txt"

if diff -u --label attendu --label restauré "$TMPDIR/expected.txt" "$TMPDIR/actual.txt" > "$TMPDIR/diff.txt"; then
  ok "rapport identique au manifeste ($(wc -l < "$TMPDIR/expected.txt") lignes comparées)"
  COMPARE_OK=1
else
  bad "écarts détectés"
  sed -n '1,40p' "$TMPDIR/diff.txt" >&2
  COMPARE_OK=0
fi

echo "=== 5/5 Contrôles ciblés ==="
check_sql() {
  local label=$1 sql=$2 expected=$3
  local got
  got=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET" -tAc "$sql" | tr -d '[:space:]')
  if [[ $got =~ ^($expected)$ ]]; then ok "$label = $got"; else bad "$label = $got (attendu $expected)"; COMPARE_OK=0; fi
}
check_sql "index invalides" "SELECT count(*) FROM pg_index WHERE NOT indisvalid" "0"
check_sql "échecs de migration non résolus" \
  "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL" "0"
check_sql "doublons RawItem(project_id,hash)" \
  "SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='RawItem' AND column_name='project_id') THEN 'skipped' ELSE (SELECT count(*)::text FROM (SELECT 1 FROM \"RawItem\" GROUP BY project_id, hash HAVING count(*) > 1) d) END" \
  "0|skipped"

ROWS_RESTORED=$(awk -F= '/^rows\.total=/{print $2}' "$REPORT")
echo
if (( COMPARE_OK )); then
  VALIDATED=1
  echo "RESTAURATION VALIDÉE — $ROWS_RESTORED lignes restaurées, rapport conforme."
  exit 0
fi
echo "RESTAURATION NON VALIDÉE — voir écarts ci-dessus." >&2
(( KEEP )) || { KEEP=1; printf 'Base %s conservée pour diagnostic; supprime-la avec:\n  docker exec %s dropdb -U %s %s\n' "$TARGET" "$CONTAINER" "$DB_USER" "$TARGET" >&2; }
exit 1
