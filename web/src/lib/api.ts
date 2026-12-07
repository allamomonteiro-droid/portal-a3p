import { SUPABASE_CHAVE_PUBLICA, SUPABASE_URL, supabase } from "./supabase";

export class ErroApi extends Error {
  constructor(public status: number, public codigo: string, mensagem: string, public dados: Record<string, unknown> = {}) {
    super(mensagem);
  }
}

/** Chama uma Edge Function do portal. */
export async function chamarFuncao<T>(nome: string, corpo: Record<string, unknown>, autenticado = false): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: SUPABASE_CHAVE_PUBLICA };
  if (autenticado) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new ErroApi(401, "nao_autenticado", "Sua sessão expirou. Entre novamente.");
    headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  let resp: Response;
  try {
    resp = await fetch(`${SUPABASE_URL}/functions/v1/${nome}`, { method: "POST", headers, body: JSON.stringify(corpo) });
  } catch {
    throw new ErroApi(0, "rede", "Sem conexão com a internet. Verifique sua rede e tente novamente.");
  }
  const dados = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new ErroApi(resp.status, String(dados.erro ?? "erro"),
      String(dados.mensagem ?? "Não foi possível concluir agora. Tente novamente."), dados);
  }
  return dados as T;
}

const CODIGOS_COM_MENSAGEM_PROPRIA = new Set(["P0001", "P0002", "42501", "23514", "23505", "23503"]);

/** Converte qualquer erro em uma frase segura e compreensível. */
export function mensagemErro(e: unknown): string {
  if (e instanceof ErroApi) return e.message;
  const armazenamento = mensagemErroArmazenamento(e);
  if (armazenamento) return armazenamento;
  if (e && typeof e === "object" && "message" in e) {
    const err = e as { message?: string; code?: string };
    const msg = err.message ?? "";
    const tecnico = /violates|constraint|relation|column|syntax|permission denied|JWT|function .*does not exist/i.test(msg);
    if (err.code === "42501" && tecnico) return "Você não tem permissão para esta ação.";
    if (err.code === "23505" && tecnico) return "Este registro já existe.";
    if (err.code && CODIGOS_COM_MENSAGEM_PROPRIA.has(err.code) && !tecnico) return msg;
    if (/Failed to fetch|NetworkError/i.test(msg)) return "Sem conexão com a internet. Verifique sua rede e tente novamente.";
  }
  return "Não foi possível concluir agora. Tente novamente em instantes.";
}

/** Erros do Storage (envio de arquivos) têm status HTTP em vez de código do Postgres. */
function mensagemErroArmazenamento(e: unknown): string | null {
  if (!e || typeof e !== "object") return null;
  const err = e as { name?: string; status?: number | string; statusCode?: number | string; message?: string };
  if (err.name !== "StorageApiError" && err.name !== "StorageUnknownError" && err.statusCode === undefined) return null;
  const status = Number(err.statusCode ?? err.status);
  const msg = err.message ?? "";
  if (status === 413 || /maximum allowed size|too large/i.test(msg)) return "O arquivo passou do tamanho máximo permitido (100 MB).";
  if (status === 415 || /mime type|not supported/i.test(msg)) return "Tipo de arquivo não aceito. Envie a planilha em .xlsx ou o PDF gerado pelo sistema de folha.";
  if (status === 409 || /already exists|duplicate/i.test(msg)) return "Já existe um arquivo com este nome no envio. Tente novamente.";
  if (status === 401 || status === 403 || /row-level security|unauthorized/i.test(msg)) return "Você não tem permissão para enviar arquivos. Peça ao administrador o acesso de importações.";
  if (/Failed to fetch|NetworkError/i.test(msg)) return "Sem conexão com a internet. Verifique sua rede e tente novamente.";
  return null;
}

/** Abre um contracheque/documento por URL assinada de curta duração. */
export async function abrirDocumento(tipo: "contracheque" | "documento", id: string, acao: "visualizar" | "baixar") {
  // A janela é aberta ANTES da chamada assíncrona para não ser bloqueada (iOS/Safari).
  const janela = acao === "visualizar" ? window.open("", "_blank") : null;
  try {
    const r = await chamarFuncao<{ url: string; nome_arquivo: string }>("documento-url", { tipo, id, acao }, true);
    if (janela) {
      janela.opener = null;
      janela.location.href = r.url;
    } else {
      const a = document.createElement("a");
      a.href = r.url;
      a.rel = "noopener";
      a.download = r.nome_arquivo;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  } catch (e) {
    janela?.close();
    throw e;
  }
}
