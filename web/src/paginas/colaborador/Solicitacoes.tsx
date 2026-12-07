import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MessageSquarePlus, MessagesSquare } from "lucide-react";
import { Link } from "react-router";
import { Alerta, BotaoLink, Carregando, EstadoVazio, Selo, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, rotuloCompetencia, STATUS_SOLICITACAO, type StatusSolicitacao } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

export function Solicitacoes() {
  const q = useQuery({
    queryKey: ["solicitacoes", "minhas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("solicitacoes")
        .select("id, protocolo, assunto, status, competencia, criado_em, atualizado_em, categorias_solicitacao(nome)")
        .order("atualizado_em", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  return (
    <div>
      <TituloPagina titulo="Minhas solicitações" />
      <BotaoLink to="/solicitacoes/nova" grande largo icone={MessageSquarePlus}>Nova solicitação</BotaoLink>
      <div className="mt-5">
        {q.isLoading ? <Carregando /> : q.error ? <Alerta tipo="erro">{mensagemErro(q.error)}</Alerta> : !q.data?.length ? (
          <EstadoVazio icone={MessagesSquare} titulo="Você ainda não abriu solicitações">Tem dúvida sobre algum desconto ou valor? Fale com o RH por aqui.</EstadoVazio>
        ) : (
          <ul className="space-y-3">
            {q.data.map((s) => {
              const st = STATUS_SOLICITACAO[s.status as StatusSolicitacao];
              const cat = s.categorias_solicitacao as unknown as { nome: string } | null;
              return (
                <li key={s.id}>
                  <Link to={`/solicitacoes/${s.id}`} className={`flex items-center gap-3 rounded-cartao bg-white p-4 shadow-sm ring-1 hover:ring-marca-500 ${s.status === "aguardando_colaborador" ? "ring-amber-400" : "ring-marca-200"}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Selo texto={st.rotuloColaborador} cor={st.cor} />
                        <span className="text-sm text-suave">{s.protocolo}</span>
                      </div>
                      <p className="mt-1 truncate text-lg font-bold text-marca-700">{s.assunto}</p>
                      <p className="text-sm text-suave">{cat?.nome}{s.competencia ? ` · ${rotuloCompetencia(s.competencia)}` : ""} · atualizado {dataHora(s.atualizado_em)}</p>
                      {s.status === "aguardando_colaborador" ? <p className="mt-1 text-sm font-semibold text-amber-800">O RH precisa de uma resposta sua.</p> : null}
                    </div>
                    <ChevronRight className="size-5 shrink-0 text-sinal" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
