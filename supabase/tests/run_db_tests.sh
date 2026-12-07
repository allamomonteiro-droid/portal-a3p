#!/usr/bin/env bash
# Sobe um Postgres descartável, aplica stubs do Supabase + migrações em um banco
# modelo e executa, cada suíte em uma cópia limpa do modelo:
#   1. supabase/tests  — RLS, privilégios e regras de negócio (SQL)
#   2. worker/tests    — worker Python, incluindo integração com o banco real
# Uso: supabase/tests/run_db_tests.sh [args extras do pytest]
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}"
DADOS="$(mktemp -d /tmp/a3p-pg-XXXXXX)"
PORTA="${PGPORT_TESTE:-54329}"
COMO=""
if [ "$(id -u)" = "0" ]; then chown postgres "$DADOS"; COMO="runuser -u postgres --"; fi

$COMO "$PGBIN/initdb" -D "$DADOS" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
$COMO "$PGBIN/pg_ctl" -D "$DADOS" -o "-p $PORTA -k $DADOS -c listen_addresses=''" -w start >/dev/null
trap '$COMO "$PGBIN/pg_ctl" -D "$DADOS" -m immediate stop >/dev/null 2>&1; rm -rf "$DADOS"' EXIT

BASE="host=$DADOS port=$PORTA user=postgres"
psql "$BASE dbname=postgres" -q -c "create database modelo"
psql "$BASE dbname=modelo" -q -v ON_ERROR_STOP=1 -f "$AQUI/supabase_stubs.sql"
for m in "$RAIZ"/supabase/migrations/*.sql; do
  psql "$BASE dbname=modelo" -q -v ON_ERROR_STOP=1 -f "$m" 2> >(grep -v NOTICE >&2)
done
echo "Migrações aplicadas com sucesso."

STATUS=0
for SUITE in supabase/tests worker/tests; do
  DB="t_$(echo "$SUITE" | tr '/' '_')"
  psql "$BASE dbname=postgres" -q -c "create database $DB template modelo"
  echo "== $SUITE"
  ( cd "$RAIZ/$SUITE" && A3P_TEST_DSN="$BASE dbname=$DB" python3 -m pytest -q -p no:cacheprovider "$@" ) || STATUS=1
done
exit $STATUS
