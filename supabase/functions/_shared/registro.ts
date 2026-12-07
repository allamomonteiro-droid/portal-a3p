// Registro de eventos de acesso e controle de tentativas (força bruta).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { hmacHex } from "./cpf.ts";
import { ErroHttp, ipDe, userAgentDe } from "./http.ts";

export async function registrarAcesso(
  svc: SupabaseClient,
  req: Request,
  evento: string,
  dados: { usuario_id?: string | null; colaborador_id?: string | null; sucesso?: boolean; detalhe?: Record<string, unknown> },
): Promise<void> {
  const { error } = await svc.from("historico_acessos").insert({
    evento,
    usuario_id: dados.usuario_id ?? null,
    colaborador_id: dados.colaborador_id ?? null,
    sucesso: dados.sucesso ?? true,
    ip: ipDe(req),
    user_agent: userAgentDe(req),
    detalhe: dados.detalhe ?? {},
  });
  if (error) console.error("falha_registro_acesso", evento, error.code);
}

export function chaveIp(req: Request, pepper: string): Promise<string> {
  return hmacHex(pepper, `ip:${ipDe(req) ?? "desconhecido"}`);
}

export interface Limite {
  tipo: string;
  chave: string;
  max: number;
  janela: string; // interval do Postgres, ex.: '15 minutes'
  bloqueio: string;
}

function minutosAte(iso: string): number {
  return Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 60000));
}

export async function verificarBloqueio(svc: SupabaseClient, limites: Limite[]): Promise<void> {
  for (const l of limites) {
    const { data } = await svc.rpc("tentativa_bloqueada_ate", { p_tipo: l.tipo, p_chave: l.chave });
    if (data) {
      throw new ErroHttp(429, "bloqueado",
        `Muitas tentativas. Por segurança, aguarde ${minutosAte(data as string)} minuto(s) e tente novamente.`,
        { minutos: minutosAte(data as string) });
    }
  }
}

export async function registrarFalha(svc: SupabaseClient, limites: Limite[]): Promise<string | null> {
  let bloqueio: string | null = null;
  for (const l of limites) {
    const { data } = await svc.rpc("tentativa_registrar_falha", {
      p_tipo: l.tipo, p_chave: l.chave, p_max: l.max, p_janela: l.janela, p_bloqueio_base: l.bloqueio,
    });
    if (data) bloqueio = data as string;
  }
  return bloqueio;
}

export async function limparFalhas(svc: SupabaseClient, limites: Limite[]): Promise<void> {
  for (const l of limites) await svc.rpc("tentativa_limpar", { p_tipo: l.tipo, p_chave: l.chave });
}

export function erroDeBloqueio(ate: string): ErroHttp {
  return new ErroHttp(429, "bloqueado",
    `Muitas tentativas. Por segurança, aguarde ${minutosAte(ate)} minuto(s) e tente novamente.`,
    { minutos: minutosAte(ate) });
}
