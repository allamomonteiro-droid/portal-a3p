// POST /functions/v1/admin-acesso  { acao, ... }   (somente equipe RH/Admin)
//   emitir-codigo        { colaborador_id }        -> código de ativação/redefinição (exibido UMA vez)
//   emitir-codigos-lote  { colaborador_ids[] }     -> até 200 códigos para impressão/entrega
//   definir-status       { usuario_id, ativo }     -> suspende/reativa o acesso (Auth ban + RLS)
import type { SupabaseClient, User } from "npm:@supabase/supabase-js@2.120.0";
import { clienteServico, clienteUsuario, exigirPermissao } from "../_shared/clientes.ts";
import { env } from "../_shared/env.ts";
import { ErroHttp, ipDe, json, lerCorpo, servir } from "../_shared/http.ts";
import { registrarAcesso } from "../_shared/registro.ts";
import { gerarCodigoAtivacao, hashCodigo } from "../_shared/seguranca.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function auditar(svc: SupabaseClient, ator: User, acao: string, tabela: string, registro: string, contexto: Record<string, unknown>, req: Request) {
  await svc.from("auditoria").insert({
    usuario_id: ator.id, ator: "usuario", acao, tabela, registro_id: registro, contexto: { ...contexto, ip: ipDe(req) },
  });
}

async function validadeHoras(svc: SupabaseClient): Promise<number> {
  const { data } = await svc.from("configuracoes").select("valor").eq("chave", "codigo_ativacao_validade_horas").maybeSingle();
  const h = Number(data?.valor ?? 72);
  return Number.isFinite(h) && h >= 1 && h <= 720 ? h : 72;
}

interface CodigoEmitido {
  colaborador_id: string; nome?: string; matricula?: string; codigo?: string; finalidade?: string; expira_em?: string; erro?: string;
}

async function emitir(svc: SupabaseClient, ator: User, colaboradorId: string, horas: number, pepper: string): Promise<CodigoEmitido> {
  if (!UUID.test(colaboradorId)) return { colaborador_id: colaboradorId, erro: "Identificador inválido." };
  const { data: c } = await svc.from("colaboradores").select("id, nome, matricula, cpf_hash").eq("id", colaboradorId).maybeSingle();
  if (!c) return { colaborador_id: colaboradorId, erro: "Colaborador não encontrado." };
  const { data: loc } = await svc.rpc("acesso_localizar", { p_cpf_hash: c.cpf_hash })
    .maybeSingle<{ elegivel: boolean; usuario_id: string | null; usuario_ativo: boolean | null }>();
  if (!loc?.elegivel) return { colaborador_id: c.id, nome: c.nome, matricula: c.matricula, erro: "Desligado fora do prazo de acesso." };
  if (loc.usuario_ativo === false) return { colaborador_id: c.id, nome: c.nome, matricula: c.matricula, erro: "Acesso suspenso: reative antes." };
  const finalidade = loc.usuario_id ? "redefinicao" : "primeiro_acesso";
  const codigo = gerarCodigoAtivacao();
  const { error } = await svc.rpc("codigo_emitir", {
    p_cpf_hash: c.cpf_hash, p_colaborador: c.id, p_canal: "rh", p_finalidade: finalidade,
    p_codigo_hash: await hashCodigo(codigo, pepper), p_validade: `${horas} hours`, p_emitido_por: ator.id,
  });
  if (error) throw error;
  return {
    colaborador_id: c.id, nome: c.nome, matricula: c.matricula, codigo, finalidade,
    expira_em: new Date(Date.now() + horas * 3600_000).toISOString(),
  };
}

servir(async (req) => {
  const corpo = await lerCorpo(req, 32_768);
  const { cliente, usuario } = await clienteUsuario(req);
  const svc = clienteServico();
  const pepper = env("CPF_PEPPER");

  switch (corpo.acao) {
    case "emitir-codigo":
    case "emitir-codigos-lote": {
      await exigirPermissao(cliente, "acessos.emitir_codigo");
      const ids = corpo.acao === "emitir-codigo" ? [String(corpo.colaborador_id ?? "")]
        : Array.isArray(corpo.colaborador_ids) ? corpo.colaborador_ids.map(String) : [];
      if (ids.length === 0 || ids.length > 200) throw new ErroHttp(400, "lote_invalido", "Selecione de 1 a 200 colaboradores.");
      const horas = await validadeHoras(svc);
      const resultados: CodigoEmitido[] = [];
      for (const id of [...new Set(ids)]) resultados.push(await emitir(svc, usuario, id, horas, pepper));
      const emitidos = resultados.filter((r) => r.codigo);
      for (const r of emitidos) {
        await registrarAcesso(svc, req, "codigo_emitido", { usuario_id: usuario.id, colaborador_id: r.colaborador_id, detalhe: { finalidade: r.finalidade } });
      }
      await auditar(svc, usuario, "acesso.emitir_codigo", "colaboradores", emitidos.length === 1 ? emitidos[0].colaborador_id : "lote",
        { quantidade: emitidos.length, falhas: resultados.length - emitidos.length }, req);
      return json(req, 200, { resultados, validade_horas: horas });
    }
    case "definir-status": {
      await exigirPermissao(cliente, "colaboradores.gerenciar");
      const alvo = String(corpo.usuario_id ?? "");
      const ativo = corpo.ativo === true;
      if (!UUID.test(alvo)) throw new ErroHttp(400, "usuario_invalido", "Usuário inválido.");
      if (alvo === usuario.id) throw new ErroHttp(400, "proprio_usuario", "Você não pode alterar o seu próprio acesso.");
      const { data: u } = await svc.from("usuarios").select("id, perfil, ativo").eq("id", alvo).maybeSingle();
      if (!u) throw new ErroHttp(404, "nao_encontrado", "Usuário não encontrado.");
      if (u.perfil !== "colaborador") await exigirPermissao(cliente, "usuarios.gerenciar");
      const { error: erroBan } = await svc.auth.admin.updateUserById(alvo, { ban_duration: ativo ? "none" : "876000h" });
      if (erroBan) throw erroBan;
      const { error } = await svc.from("usuarios").update({
        ativo, desativado_em: ativo ? null : new Date().toISOString(), desativado_por: ativo ? null : usuario.id,
      }).eq("id", alvo);
      if (error) throw error;
      await registrarAcesso(svc, req, ativo ? "usuario_reativado" : "usuario_desativado", { usuario_id: alvo, detalhe: { por: usuario.id } });
      await auditar(svc, usuario, ativo ? "usuario.reativar" : "usuario.desativar", "usuarios", alvo, {}, req);
      return json(req, 200, { ok: true, ativo });
    }
    default:
      throw new ErroHttp(400, "acao_invalida", "Ação inválida.");
  }
});
