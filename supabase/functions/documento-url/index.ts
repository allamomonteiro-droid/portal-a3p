// POST /functions/v1/documento-url  { tipo: "contracheque" | "documento", id, acao: "visualizar" | "baixar" }
// Emite URL assinada de 60 segundos para um PDF do bucket privado "contracheques".
// A AUTORIZAÇÃO é feita pela própria RLS: a consulta roda com o token do
// usuário, então só encontra o registro quem pode vê-lo. Cada acesso é registrado.
import { clienteServico, clienteUsuario } from "../_shared/clientes.ts";
import { ErroHttp, json, lerCorpo, servir } from "../_shared/http.ts";
import { registrarAcesso } from "../_shared/registro.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALIDADE_S = 60;

servir(async (req) => {
  const corpo = await lerCorpo(req);
  const id = String(corpo.id ?? "");
  const baixar = corpo.acao === "baixar";
  if (!UUID.test(id)) throw new ErroHttp(400, "id_invalido", "Documento inválido.");
  const { cliente, usuario } = await clienteUsuario(req);
  const svc = clienteServico();
  const naoEncontrado = new ErroHttp(404, "nao_encontrado", "Documento não encontrado.");

  let caminho: string;
  let nomeArquivo: string;
  let colaboradorId: string | null = null;

  if (corpo.tipo === "contracheque") {
    const { data } = await cliente.from("contracheques")
      .select("id, colaborador_id, competencia, tipo_folha, storage_path").eq("id", id).maybeSingle();
    if (!data) throw naoEncontrado;
    caminho = data.storage_path;
    colaboradorId = data.colaborador_id;
    nomeArquivo = `contracheque-${String(data.competencia).slice(0, 7)}-${data.tipo_folha}.pdf`;
    const { data: meus } = await cliente.rpc("meus_vinculos");
    const proprio = Array.isArray(meus) && meus.some((v: unknown) => (typeof v === "string" ? v : Object.values(v as object)[0]) === data.colaborador_id);
    if (proprio) await svc.rpc("contracheque_registrar_visualizacao", { p_contracheque: data.id });
    await registrarAcesso(svc, req, baixar ? "contracheque_baixado" : "contracheque_visualizado", {
      usuario_id: usuario.id, colaborador_id: colaboradorId, detalhe: { contracheque_id: data.id, proprio },
    });
  } else if (corpo.tipo === "documento") {
    const { data } = await cliente.from("documentos_processados").select("id, storage_path, colaborador_id").eq("id", id).maybeSingle();
    if (!data?.storage_path) throw naoEncontrado;
    caminho = data.storage_path;
    nomeArquivo = `documento-${data.id.slice(0, 8)}.pdf`;
    await registrarAcesso(svc, req, "documento_rh_visualizado", {
      usuario_id: usuario.id, colaborador_id: data.colaborador_id, detalhe: { documento_id: data.id },
    });
  } else {
    throw new ErroHttp(400, "tipo_invalido", "Tipo de documento inválido.");
  }

  const { data: assinado, error } = await svc.storage.from("contracheques")
    .createSignedUrl(caminho, VALIDADE_S, baixar ? { download: nomeArquivo } : undefined);
  if (error || !assinado?.signedUrl) throw new Error("falha ao assinar URL");
  return json(req, 200, { url: assinado.signedUrl, expira_em_s: VALIDADE_S, nome_arquivo: nomeArquivo });
});
