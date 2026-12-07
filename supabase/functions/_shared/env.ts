// Leitura de variáveis de ambiente das Edge Functions.
// O Supabase injeta SUPABASE_URL e as chaves. As novas chaves vêm como JSON
// (SUPABASE_SECRET_KEYS / SUPABASE_PUBLISHABLE_KEYS, entrada "default");
// as legadas (SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY) são aceitas como
// alternativa durante a transição.

export function env(nome: string, obrigatoria = true): string {
  const valor = Deno.env.get(nome);
  if (!valor && obrigatoria) throw new Error(`Variável de ambiente ausente: ${nome}`);
  return valor ?? "";
}

function chaveJson(nome: string): string | undefined {
  const bruto = Deno.env.get(nome);
  if (!bruto) return undefined;
  try {
    const obj = JSON.parse(bruto) as Record<string, string>;
    return obj["default"] ?? Object.values(obj)[0];
  } catch {
    return undefined;
  }
}

export function chaveSecreta(): string {
  const chave = chaveJson("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!chave) throw new Error("Chave secreta do Supabase indisponível");
  return chave;
}

export function chavePublica(): string {
  const chave = chaveJson("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");
  if (!chave) throw new Error("Chave pública do Supabase indisponível");
  return chave;
}
