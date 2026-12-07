import { nomeSeguro } from "./formatos";
import { supabase } from "./supabase";

export const TIPOS_ANEXO = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];
export const LIMITE_ANEXO = 10 * 1024 * 1024;

export function validarAnexo(arquivo: File): string | null {
  if (!TIPOS_ANEXO.includes(arquivo.type)) return "Envie um PDF ou uma foto (JPG, PNG, WEBP ou HEIC).";
  if (arquivo.size > LIMITE_ANEXO) return "O arquivo pode ter no máximo 10 MB.";
  return null;
}

/** Envia o arquivo ao bucket privado "anexos" e registra o anexo. */
export async function enviarAnexo(opts: {
  solicitacaoId: string; usuarioId: string; arquivo: File; pasta: "c" | "rh" | "interno"; mensagemId?: string | null;
}): Promise<void> {
  const erro = validarAnexo(opts.arquivo);
  if (erro) throw new Error(erro);
  const caminho = `${opts.solicitacaoId}/${opts.pasta}/${crypto.randomUUID()}-${nomeSeguro(opts.arquivo.name)}`;
  const { error: erroUpload } = await supabase.storage.from("anexos").upload(caminho, opts.arquivo, {
    contentType: opts.arquivo.type, upsert: false, cacheControl: "0",
  });
  if (erroUpload) throw erroUpload;
  const { error } = await supabase.from("anexos").insert({
    solicitacao_id: opts.solicitacaoId, mensagem_id: opts.mensagemId ?? null, storage_path: caminho,
    nome_arquivo: opts.arquivo.name.slice(0, 200), mime_type: opts.arquivo.type, tamanho_bytes: opts.arquivo.size,
    interno: opts.pasta === "interno", enviado_por: opts.usuarioId,
  });
  if (error) throw error;
}

export async function abrirAnexo(caminho: string): Promise<void> {
  const janela = window.open("", "_blank");
  const { data, error } = await supabase.storage.from("anexos").createSignedUrl(caminho, 60);
  if (error || !data) {
    janela?.close();
    throw error ?? new Error("falha");
  }
  if (janela) {
    janela.opener = null;
    janela.location.href = data.signedUrl;
  }
}
