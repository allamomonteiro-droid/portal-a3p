import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, KeyRound, Lock, Pencil, Unlock } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Alerta, Botao, Campo, Cartao, Carregando, Modal, Selecao, Selo, TituloPagina } from "../../componentes/ui";
import { abrirDocumento, chamarFuncao, mensagemErro } from "../../lib/api";
import { data, dataHora, rotuloCompetencia, STATUS_SOLICITACAO, type StatusSolicitacao, TIPOS_FOLHA } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";
import { SITUACOES, useUnidades } from "./Colaboradores";
import { type CodigoEmitido, FolhaCodigos } from "./FolhaCodigos";

const STATUS_CC: Record<string, { rotulo: string; cor: string }> = {
  publicado: { rotulo: "Publicado", cor: "bg-emerald-100 text-emerald-900" },
  substituido: { rotulo: "Substituído", cor: "bg-slate-200 text-slate-700" },
  revogado: { rotulo: "Revogado", cor: "bg-red-100 text-red-900" },
};

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return <div><dt className="text-sm text-suave">{rotulo}</dt><dd className="font-semibold">{children}</dd></div>;
}

function ModalEditar({ colab, aoFechar }: { colab: Record<string, any>; aoFechar: (ok: boolean) => void }) {
  const unidades = useUnidades();
  const [cargo, setCargo] = useState(colab.cargo ?? "");
  const [unidade, setUnidade] = useState(colab.unidade_id ?? "");
  const [situacao, setSituacao] = useState(colab.situacao);
  const [desligamento, setDesligamento] = useState(colab.data_desligamento ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (situacao === "desligado" && !desligamento) return setErro("Informe a data de desligamento.");
    setSalvando(true);
    const { error } = await supabase.from("colaboradores").update({
      cargo: cargo.trim() || null, unidade_id: unidade || null, situacao,
      data_desligamento: situacao === "desligado" ? desligamento : null,
    }).eq("id", colab.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoFechar(true);
  }
  return (
    <Modal aberto aoFechar={() => aoFechar(false)} titulo="Editar dados funcionais">
      <div className="space-y-4">
        <Alerta tipo="info">Nome, matrícula e CPF só mudam pela planilha oficial. A próxima importação da planilha pode sobrescrever estes campos.</Alerta>
        <Campo rotulo="Cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} maxLength={120} />
        <Selecao rotulo="Unidade" value={unidade} onChange={(e) => setUnidade(e.target.value)}>
          <option value="">Sem unidade</option>
          {(unidades.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </Selecao>
        <Selecao rotulo="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)}>
          {Object.entries(SITUACOES).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
        </Selecao>
        {situacao === "desligado" ? (
          <Campo rotulo="Data de desligamento" type="date" value={desligamento} onChange={(e) => setDesligamento(e.target.value)}
            ajuda="O histórico é mantido. O acesso ao portal continua pelo prazo configurado para ex-colaboradores." />
        ) : null}
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={() => aoFechar(false)}>Cancelar</Botao>
          <Botao carregando={salvando} onClick={salvar}>Salvar</Botao>
        </div>
      </div>
    </Modal>
  );
}

export function ColaboradorDetalhe() {
  const { id = "" } = useParams();
  const { tem, perfil } = useSessao();
  const qc = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [codigos, setCodigos] = useState<CodigoEmitido[] | null>(null);
  const [confirmarStatus, setConfirmarStatus] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "erro" | "sucesso"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const colab = useQuery({
    queryKey: ["colaborador", id],
    queryFn: async () => {
      const { data: c, error } = await supabase.from("colaboradores")
        .select("id, nome, matricula, cargo, unidade_id, situacao, data_admissao, data_desligamento, cpf_mascarado, criado_em, unidades(nome)")
        .eq("id", id).maybeSingle();
      if (error) throw error;
      return c as Record<string, any> | null;
    },
  });
  const acesso = useQuery({
    queryKey: ["acesso-colaborador", id],
    queryFn: async () => {
      const { data: a, error } = await supabase.rpc("situacao_acesso_colaborador", { p_colaborador: id });
      if (error) throw error;
      return (a as any[])[0] as { usuario_id: string | null; ativo: boolean | null; perfil: string | null; ultimo_acesso_em: string | null;
        telefone_validado: boolean | null; codigo_pendente_expira_em: string | null } | undefined;
    },
  });
  const contracheques = useQuery({
    queryKey: ["contracheques-colab", id],
    queryFn: async () => {
      const { data: l, error } = await supabase.from("contracheques")
        .select("id, competencia, tipo_folha, status, publicado_em, substituido_em, primeira_visualizacao_em")
        .eq("colaborador_id", id).order("competencia", { ascending: false }).order("publicado_em", { ascending: false });
      if (error) throw error;
      return l;
    },
  });
  const solicitacoes = useQuery({
    queryKey: ["solicitacoes-colab", id],
    enabled: tem("solicitacoes.ler"),
    queryFn: async () => {
      const { data: l, error } = await supabase.from("solicitacoes")
        .select("id, protocolo, assunto, status, criado_em").eq("colaborador_id", id).order("criado_em", { ascending: false }).limit(50);
      if (error) throw error;
      return l;
    },
  });

  async function emitirCodigo() {
    setOcupado(true);
    setMsg(null);
    try {
      const r = await chamarFuncao<{ resultados: CodigoEmitido[] }>("admin-acesso", { acao: "emitir-codigo", colaborador_id: id }, true);
      setCodigos(r.resultados);
      acesso.refetch();
    } catch (e) { setMsg({ tipo: "erro", texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }
  async function definirStatus(ativo: boolean) {
    if (!acesso.data?.usuario_id) return;
    setOcupado(true);
    setMsg(null);
    try {
      await chamarFuncao("admin-acesso", { acao: "definir-status", usuario_id: acesso.data.usuario_id, ativo }, true);
      setMsg({ tipo: "sucesso", texto: ativo ? "Acesso reativado." : "Acesso desativado. O bloqueio vale imediatamente." });
      acesso.refetch();
      qc.invalidateQueries({ queryKey: ["colaboradores"] });
    } catch (e) { setMsg({ tipo: "erro", texto: mensagemErro(e) }); } finally { setOcupado(false); setConfirmarStatus(false); }
  }

  if (colab.isLoading) return <Carregando />;
  if (!colab.data) return <Alerta tipo="aviso">Colaborador não encontrado.</Alerta>;
  const c = colab.data;
  const a = acesso.data;
  const proprio = a?.usuario_id === perfil?.usuarioId;
  const sit = SITUACOES[c.situacao];

  return (
    <div className="space-y-5">
      <Link to="/rh/colaboradores" className="inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Colaboradores</Link>
      <TituloPagina titulo={c.nome} subtitulo={`Matrícula ${c.matricula}`} acoes={<Selo texto={sit.rotulo} cor={sit.cor} />} />
      {msg ? <Alerta tipo={msg.tipo}>{msg.texto}</Alerta> : null}
      {codigos ? <FolhaCodigos codigos={codigos} aoFechar={() => setCodigos(null)} /> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Cartao>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-bold text-marca-700">Dados funcionais</h2>
            {tem("colaboradores.gerenciar") ? <Botao variante="fantasma" icone={Pencil} onClick={() => setEditando(true)}>Editar</Botao> : null}
          </div>
          <dl className="grid grid-cols-2 gap-4">
            <Dado rotulo="CPF">{c.cpf_mascarado}</Dado>
            <Dado rotulo="Cargo">{c.cargo ?? "—"}</Dado>
            <Dado rotulo="Unidade">{c.unidades?.nome ?? "—"}</Dado>
            <Dado rotulo="Admissão">{data(c.data_admissao)}</Dado>
            {c.data_desligamento ? <Dado rotulo="Desligamento">{data(c.data_desligamento)}</Dado> : null}
            <Dado rotulo="Cadastrado em">{data(c.criado_em)}</Dado>
          </dl>
        </Cartao>

        <Cartao>
          <h2 className="mb-4 font-bold text-marca-700">Acesso ao portal</h2>
          {acesso.isLoading ? <Carregando /> : !a?.usuario_id ? (
            <p>Ainda não ativou o acesso.{a?.codigo_pendente_expira_em ? ` Há um código válido até ${dataHora(a.codigo_pendente_expira_em)}.` : ""}</p>
          ) : (
            <dl className="grid grid-cols-2 gap-4">
              <Dado rotulo="Situação">{a.ativo ? <span className="text-emerald-800">Ativo</span> : <span className="text-red-800">Desativado</span>}</Dado>
              <Dado rotulo="Perfil">{a.perfil === "admin" ? "Administrador" : a.perfil === "rh" ? "RH" : "Colaborador"}</Dado>
              <Dado rotulo="Último acesso">{dataHora(a.ultimo_acesso_em)}</Dado>
              <Dado rotulo="Celular para recuperação">{a.telefone_validado ? "Validado" : "Não cadastrado"}</Dado>
            </dl>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {tem("acessos.emitir_codigo") && c.situacao !== "desligado" && a?.ativo !== false && !proprio ? (
              <Botao variante="secundario" icone={KeyRound} carregando={ocupado} onClick={emitirCodigo}>
                {a?.usuario_id ? "Emitir código para redefinir senha" : "Emitir código de primeiro acesso"}
              </Botao>
            ) : null}
            {tem("colaboradores.gerenciar") && a?.usuario_id && !proprio ? (
              a.ativo ? <Botao variante="perigo" icone={Lock} onClick={() => setConfirmarStatus(true)}>Desativar acesso</Botao>
                : <Botao variante="secundario" icone={Unlock} carregando={ocupado} onClick={() => definirStatus(true)}>Reativar acesso</Botao>
            ) : null}
          </div>
        </Cartao>
      </div>

      <Cartao>
        <h2 className="mb-3 font-bold text-marca-700">Contracheques</h2>
        {contracheques.isLoading ? <Carregando /> : (contracheques.data ?? []).length === 0 ? <p className="text-suave">Nenhum contracheque publicado.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-suave"><tr><th className="p-2">Competência</th><th className="p-2">Tipo</th><th className="p-2">Situação</th><th className="p-2">Publicado</th><th className="p-2">Visto pelo colaborador</th><th className="p-2" /></tr></thead>
              <tbody>{contracheques.data!.map((cc) => (
                <tr key={cc.id} className="border-t">
                  <td className="p-2 font-semibold">{rotuloCompetencia(cc.competencia)}</td>
                  <td className="p-2">{TIPOS_FOLHA[cc.tipo_folha]}</td>
                  <td className="p-2"><Selo texto={STATUS_CC[cc.status].rotulo} cor={STATUS_CC[cc.status].cor} /></td>
                  <td className="p-2">{dataHora(cc.publicado_em)}</td>
                  <td className="p-2">{cc.primeira_visualizacao_em ? dataHora(cc.primeira_visualizacao_em) : <span className="text-suave">Ainda não</span>}</td>
                  <td className="p-2 text-right">
                    <Botao variante="fantasma" icone={Eye} onClick={() => abrirDocumento("contracheque", cc.id, "visualizar").catch((e) => setMsg({ tipo: "erro", texto: mensagemErro(e) }))}>Ver</Botao>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Cartao>

      {tem("solicitacoes.ler") ? (
        <Cartao>
          <h2 className="mb-3 font-bold text-marca-700">Solicitações</h2>
          {(solicitacoes.data ?? []).length === 0 ? <p className="text-suave">Nenhuma solicitação.</p> : (
            <ul className="divide-y">{solicitacoes.data!.map((s) => {
              const st = STATUS_SOLICITACAO[s.status as StatusSolicitacao];
              return (
                <li key={s.id}>
                  <Link to={`/rh/solicitacoes/${s.id}`} className="flex min-h-14 items-center justify-between gap-3 py-2 hover:bg-marca-50">
                    <span><span className="font-semibold">{s.assunto}</span><span className="block text-sm text-suave">{s.protocolo} · {data(s.criado_em)}</span></span>
                    <Selo texto={st.rotulo} cor={st.cor} />
                  </Link>
                </li>
              );
            })}</ul>
          )}
        </Cartao>
      ) : null}

      {editando ? <ModalEditar colab={c} aoFechar={(ok) => { setEditando(false); if (ok) { colab.refetch(); qc.invalidateQueries({ queryKey: ["colaboradores"] }); } }} /> : null}
      <Modal aberto={confirmarStatus} aoFechar={() => setConfirmarStatus(false)} titulo="Desativar acesso">
        <div className="space-y-4">
          <p>{c.nome} não conseguirá mais entrar no portal e perde o acesso aos dados imediatamente, inclusive em aparelhos já conectados. Os documentos e o histórico são mantidos.</p>
          <div className="flex justify-end gap-2">
            <Botao variante="fantasma" onClick={() => setConfirmarStatus(false)}>Cancelar</Botao>
            <Botao variante="perigo" icone={Lock} carregando={ocupado} onClick={() => definirStatus(false)}>Desativar</Botao>
          </div>
        </div>
      </Modal>
    </div>
  );
}
