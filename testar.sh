#!/usr/bin/env bash
# Roda todas as suítes automatizadas do projeto.
set -euo pipefail
cd "$(dirname "$0")"
echo "== Banco (RLS/regras) + worker";  bash supabase/tests/run_db_tests.sh
echo "== Edge Functions (Deno)";        (cd supabase/functions && if command -v deno >/dev/null; then deno test --allow-env _shared/; else npx -y deno test --allow-env _shared/; fi)
echo "== Frontend";                      (cd web && npm run typecheck && npm test)
