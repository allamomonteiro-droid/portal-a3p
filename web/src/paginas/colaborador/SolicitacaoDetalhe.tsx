import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { CaixaResposta, LinhaDoTempo } from "../../componentes/Conversa";
import { Alerta, Botao, Cartao, Carregando, Selo } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, rotuloCompetencia, STATUS_SOLICITACAO, type StatusSolicitacao } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

export function useSolicitacao(id: string) {
  return useQuery({
    queryKey: ["solicitacao", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("solicitacoes")
        .select("id, protocolo, assunto, descricao, status, competencia, criado_em, prazo_em, primeira_resposta_em, finalizada_em, responsavel_id, colaborador_id, categorias_solicitacao(nome, grupo), unidades(nome)")
        .eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function useMarcarNotificacoesLidas(referenciaId: string | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!referenciaId) return;
    supabase.from("notificacoes").update({ lida_em: new Date().toISOString() }).eq("referencia_id", referenciaId).is("lida_em", null)
      .then(() => qc.invalidateQueries({ queryKey: ["notificacoes"] }));
  }, [referenciaId, qc]);
}

export function SolicitacaoDetalhe() {
  const { id = "" } = useParams();
  const q = useSolicitacao(id);
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [encerrando, setEncerrando] = useState(false);
  useMarcarNotificacoesLidas(id);

  if (q.isLoading) return <Carregando />;
  if (q.error) return <Alerta tipo="erro">{mensagemErro(q.error)}</Alerta>;
  if (!q.data) return <Alerta tipo="aviso">Solicitação não encontrada.</Alerta>;
  const s = q.data;
  const st = STATUS_SOLICITACAO[s.status as StatusSolicitacao];
  const cat = s.categorias_solicitacao as unknown as { nome: string; grupo: string } | null;

  async function encerrar() {
    setEncerrando(true);
    const { error } = await supabase.rpc("encerrar_minha_solicitacao", { p_solicitacao: id });
    setEncerrando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ["solicitacao", id] });
    qc.invalidateQueries({ queryKey: ["conversa", id] });
  }

  return (
    <div className="space-y-4">
      <Link to="/solicitacoes" className="inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Minhas solicitações</Link>
      <Cartao>
        <div className="flex flex-wrap items-center gap-2"><Selo texto={st.rotuloColaborador} cor={st.cor} /><span className="text-sm text-suave">{s.protocolo}</span></div>
        <h1 className="mt-2 text-xl font-bold text-marca-700">{s.assunto}</h1>
        <p className="text-sm text-suave">{cat?.grupo} · {cat?.nome}{s.competencia ? ` · ${rotuloCompetencia(s.competencia)}` : ""}</p>
        <p className="mt-3 whitespace-pre-wrap">{s.descricao}</p>
        <p className="mt-3 text-sm text-suave">Aberta em {dataHora(s.criado_em)}</p>
      </Cartao>
      {s.status === "aguardando_colaborador" ? <Alerta tipo="aviso" titulo="O RH precisa de uma resposta sua">Leia a última mensagem e responda abaixo.</Alerta> : null}
      {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
      <LinhaDoTempo solicitacaoId={id} visao="colaborador" />
      {s.status !== "finalizada" ? (
        <Cartao>
          <CaixaResposta solicitacaoId={id} visao="colaborador" />
          {s.status === "respondida" ? (
            <div className="mt-4 border-t pt-4">
              <Botao variante="secundario" largo icone={CheckCheck} carregando={encerrando} onClick={encerrar}>Minha dúvida foi resolvida</Botao>
            </div>
          ) : null}
        </Cartao>
      ) : (
        <Alerta tipo="info">Esta solicitação foi finalizada. Se precisar, abra uma nova solicitação.</Alerta>
      )}
    </div>
  );
}
