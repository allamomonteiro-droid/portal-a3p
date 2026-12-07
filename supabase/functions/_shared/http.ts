// Respostas HTTP, CORS restrito por lista de origens e leitura segura do corpo.

export class ErroHttp extends Error {
  constructor(public status: number, public codigo: string, mensagem: string, public extra?: Record<string, unknown>) {
    super(mensagem);
  }
}

function origensPermitidas(): string[] {
  return (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((o) => o.trim()).filter(Boolean);
}

export function cabecalhosCors(req: Request): Record<string, string> {
  const origem = req.headers.get("origin") ?? "";
  const permitidas = origensPermitidas();
  const ok = permitidas.includes(origem);
  return {
    ...(ok ? { "Access-Control-Allow-Origin": origem, "Vary": "Origin" } : {}),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
  };
}

export function json(req: Request, status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      ...cabecalhosCors(req),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function lerCorpo<T = Record<string, unknown>>(req: Request, limiteBytes = 16_384): Promise<T> {
  const texto = await req.text();
  if (texto.length > limiteBytes) throw new ErroHttp(413, "corpo_grande", "Requisição muito grande.");
  try {
    const dados = JSON.parse(texto || "{}");
    if (typeof dados !== "object" || dados === null || Array.isArray(dados)) throw new Error();
    return dados as T;
  } catch {
    throw new ErroHttp(400, "json_invalido", "Requisição inválida.");
  }
}

export function texto(dados: Record<string, unknown>, campo: string, max = 200): string {
  const v = dados[campo];
  if (typeof v !== "string" || !v.trim() || v.length > max) {
    throw new ErroHttp(400, "campo_invalido", "Preencha todos os campos corretamente.", { campo });
  }
  return v.trim();
}

export function ipDe(req: Request): string | null {
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = xff || req.headers.get("x-real-ip") || null;
  return ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null;
}

export function userAgentDe(req: Request): string | null {
  return req.headers.get("user-agent")?.slice(0, 300) ?? null;
}

/** Envolve o handler com CORS, método, tratamento de erros sem vazar detalhes. */
export function servir(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cabecalhosCors(req) });
    if (req.method !== "POST") return json(req, 405, { erro: "metodo", mensagem: "Método não permitido." });
    try {
      return await handler(req);
    } catch (e) {
      if (e instanceof ErroHttp) {
        return json(req, e.status, { erro: e.codigo, mensagem: e.message, ...(e.extra ?? {}) });
      }
      // Log técnico sem dados pessoais (apenas tipo do erro).
      console.error("erro_interno", e instanceof Error ? e.name + ": " + e.message.slice(0, 200) : "desconhecido");
      return json(req, 500, { erro: "interno", mensagem: "Não foi possível concluir agora. Tente novamente em instantes." });
    }
  });
}
