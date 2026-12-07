// Clientes Supabase para o servidor. Nunca persistem sessão.
import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2.120.0";
import { chavePublica, chaveSecreta, env } from "./env.ts";
import { ErroHttp } from "./http.ts";

const opcoes = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Cliente com privilégio de servidor (ignora RLS). Usar só após validar a regra. */
export function clienteServico(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), chaveSecreta(), opcoes);
}

/** Cliente anônimo (para signInWithPassword). */
export function clientePublico(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), chavePublica(), opcoes);
}

/** Cliente que age COMO o usuário da requisição (RLS aplicada). */
export async function clienteUsuario(req: Request): Promise<{ cliente: SupabaseClient; usuario: User }> {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new ErroHttp(401, "nao_autenticado", "Sua sessão expirou. Entre novamente.");
  const cliente = createClient(env("SUPABASE_URL"), chavePublica(), {
    ...opcoes,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await cliente.auth.getUser(token);
  if (error || !data.user) throw new ErroHttp(401, "nao_autenticado", "Sua sessão expirou. Entre novamente.");
  return { cliente, usuario: data.user };
}

export async function exigirPermissao(cliente: SupabaseClient, permissao: string): Promise<void> {
  const { data, error } = await cliente.rpc("tem_permissao", { p_permissao: permissao });
  if (error || data !== true) throw new ErroHttp(403, "sem_permissao", "Você não tem permissão para esta ação.");
}

export function emailSintetico(): string {
  // Identidade técnica no Supabase Auth: o colaborador nunca vê nem usa este e-mail.
  const dominio = Deno.env.get("AUTH_EMAIL_DOMAIN") || "colaboradores.portal-a3p.invalid";
  return `u-${crypto.randomUUID()}@${dominio}`;
}
