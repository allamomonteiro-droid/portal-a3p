import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Hand } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { CaixaResposta, LinhaDoTempo } from "../../componentes/Conversa";
import { Alerta, Botao, Cartao, Carregando, Selecao, Selo } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, rotuloCompetencia, STATUS_SOLICITACAO, type StatusSolicitacao } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";
import { useMarcarNotificacoesLidas, useSolicitacao } from "../colaborador/SolicitacaoDetalhe";
import { situacaoPrazo } from "./SolicitacoesRH";

export function SolicitacaoRH() {
  const { id = "" } = useParams();
  const { perfil, tem } = useSessao();
  const qc = useQueryClient();
  const q = useSolicitacao(id);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  useMarcarNotificacoesLidas(id);
  const equipe = useQuery({
    queryKey: ["equipe-atendimento"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("equipe_atendimento");
      if (error) throw error;
      return data as { usuario_id: string; nome: string }[];
    },
  });
  const colaborador = useQuery({
    queryKey: ["colaborador-resumo", q.data?.colaborador_id],
    enabled: !!q.data?.colaborador_id,
    queryFn: async () => {
      const { data } = await supabase.from("colaboradores").select("id, nome, matricula, cargo, situacao, unidades(nome)").eq("id", q.data!.colaborador_id).single();
      return data;
    },
  });

  async function atualizar(args: { p_status?: StatusSolicitacao; p_responsavel?: string | null; p_remover_responsavel?: boolean }) {
    setErro(null);
    setSalvando(true);
    const { error } = await supabase.rpc("atualizar_solicitacao", { p_solicitacao: id, ...args });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ["solicitacao", id] });
    qc.invalidateQueries({ queryKey: ["conversa", id] });
  }

  if (q.isLoading) return <Carregando />;
  if (!q.data) return <Alerta tipo="aviso">Solicitação não encontrada.</Alerta>;
  const s = q.data;
  const st = STATUS_SOLICITACAO[s.status as StatusSolicitacao];
  const prazo = situacaoPrazo(s.status, s.prazo_em);
  const cat = s.categorias_solicitacao as unknown as { nome: string; grupo: string } | null;
  const c = colaborador.data;
  const podeResponder = tem("solicitacoes.responder");

  return (
    <div className="space-y-4">
      <Link to="/rh/solicitacoes" className="inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Solicitações</Link>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <Cartao>
            <div className="flex flex-wrap items-center gap-2">
              <Selo texto={st.rotulo} cor={st.cor} />{prazo ? <Selo texto={prazo.texto} cor={prazo.cor} /> : null}
              <span className="text-sm text-suave">{s.protocolo}</span>
            </div>
            <h1 className="mt-2 text-xl font-bold text-marca-700">{s.assunto}</h1>
            <p className="text-sm text-suave">{cat?.grupo} · {cat?.nome}{s.competencia ? ` · ${rotuloCompetencia(s.competencia)}` : ""}</p>
            <p className="mt-3 whitespace-pre-wrap">{s.descricao}</p>
          </Cartao>
          {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
          <LinhaDoTempo solicitacaoId={id} visao="rh" />
          {podeResponder && s.status !== "finalizada" ? <Cartao><CaixaResposta solicitacaoId={id} visao="rh" /></Cartao> : null}
          {podeResponder && s.status === "finalizada" ? (
            <Alerta tipo="info">Solicitação finalizada em {dataHora(s.finalizada_em)}. <button type="button" className="font-semibold underline" onClick={() => atualizar({ p_status: "em_analise" })}>Reabrir</button></Alerta>
          ) : null}
        </div>
        <aside className="space-y-4">
          <Cartao>
            <h2 className="mb-2 font-bold text-marca-700">Colaborador</h2>
            {c ? (
              <dl className="space-y-1 text-sm">
                <div><dt className="inline text-suave">Nome: </dt><dd className="inline font-semibold">{c.nome}</dd></div>
                <div><dt className="inline text-suave">Matrícula: </dt><dd className="inline">{c.matricula}</dd></div>
                <div><dt className="inline text-suave">Cargo: </dt><dd className="inline">{c.cargo ?? "—"}</dd></div>
                <div><dt className="inline text-suave">Unidade: </dt><dd className="inline">{(c.unidades as unknown as { nome: string } | null)?.nome ?? "—"}</dd></div>
                <div><dt className="inline text-suave">Situação: </dt><dd className="inline capitalize">{c.situacao}</dd></div>
              </dl>
            ) : <Carregando />}
            {c ? <Link to={`/rh/colaboradores/${c.id}`} className="mt-3 inline-block text-sm font-semibold text-marca-700 underline">Ver cadastro e documentos</Link> : null}
          </Cartao>
          <Cartao>
            <h2 className="mb-3 font-bold text-marca-700">Atendimento</h2>
            <dl className="mb-4 space-y-1 text-sm">
              <div><dt className="inline text-suave">Aberta: </dt><dd className="inline">{dataHora(s.criado_em)}</dd></div>
              <div><dt className="inline text-suave">Prazo: </dt><dd className="inline">{dataHora(s.prazo_em)}</dd></div>
              <div><dt className="inline text-suave">1ª resposta: </dt><dd className="inline">{dataHora(s.primeira_resposta_em)}</dd></div>
            </dl>
            {podeResponder ? (
              <div className="space-y-3">
                {s.responsavel_id !== perfil?.usuarioId && s.status !== "finalizada" ? (
                  <Botao largo icone={Hand} carregando={salvando}
                    onClick={() => atualizar({ p_responsavel: perfil!.usuarioId, p_status: s.status === "recebida" ? "em_analise" : undefined })}>
                    Assumir atendimento
                  </Botao>
                ) : null}
                <Selecao rotulo="Responsável" value={s.responsavel_id ?? ""} disabled={salvando}
                  onChange={(e) => atualizar(e.target.value ? { p_responsavel: e.target.value } : { p_remover_responsavel: true })}>
                  <option value="">Ninguém</option>
                  {equipe.data?.map((m) => <option key={m.usuario_id} value={m.usuario_id}>{m.nome}</option>)}
                </Selecao>
                <Selecao rotulo="Status" value={s.status} disabled={salvando} onChange={(e) => atualizar({ p_status: e.target.value as StatusSolicitacao })}>
                  {Object.entries(STATUS_SOLICITACAO).map(([k, v]) => <option key={k} value={k} disabled={k === "recebida" && s.status !== "recebida"}>{v.rotulo}</option>)}
                </Selecao>
              </div>
            ) : null}
          </Cartao>
        </aside>
      </div>
    </div>
  );
}
