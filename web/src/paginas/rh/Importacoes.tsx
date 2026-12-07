import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, FileUp } from "lucide-react";
import { Link } from "react-router";
import { Alerta, BotaoLink, Carregando, EstadoVazio, Selo, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, rotuloCompetencia, STATUS_IMPORTACAO, TIPOS_FOLHA } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

export function Importacoes() {
  const q = useQuery({
    queryKey: ["importacoes"],
    refetchInterval: (query) => (query.state.data?.some((i) => ["na_fila", "processando"].includes(i.status)) ? 3000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("importacoes")
        .select("id, tipo, competencia, tipo_folha, arquivo_nome, status, progresso, qtd_identificados, qtd_processados, qtd_pendencias, qtd_publicados, qtd_inseridos, qtd_atualizados, qtd_erros, criado_em")
        .order("criado_em", { ascending: false }).limit(100);
      if (error) throw error;
      return data;
    },
  });
  return (
    <div>
      <TituloPagina titulo="Importações" subtitulo="Planilha de colaboradores e PDF consolidado da folha."
        acoes={<>
          <BotaoLink to="/rh/importacoes/nova?tipo=contracheques" icone={FileText}>Importar contracheques</BotaoLink>
          <BotaoLink to="/rh/importacoes/nova?tipo=cadastro" variante="secundario" icone={FileSpreadsheet}>Importar planilha</BotaoLink>
        </>} />
      {q.isLoading ? <Carregando /> : q.error ? <Alerta tipo="erro">{mensagemErro(q.error)}</Alerta> : !q.data?.length ? (
        <EstadoVazio icone={FileUp} titulo="Nenhuma importação ainda">Comece importando a planilha de colaboradores e depois o PDF da folha.</EstadoVazio>
      ) : (
        <div className="overflow-x-auto rounded-cartao bg-white shadow-cartao">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b bg-marca-50 text-suave"><tr>
              <th className="p-3">Arquivo</th><th className="p-3">Referência</th><th className="p-3">Situação</th><th className="p-3">Resultado</th><th className="p-3">Enviado em</th>
            </tr></thead>
            <tbody>
              {q.data.map((i) => {
                const st = STATUS_IMPORTACAO[i.status];
                return (
                  <tr key={i.id} className="border-b last:border-0 hover:bg-marca-50">
                    <td className="p-3"><Link to={`/rh/importacoes/${i.id}`} className="font-semibold text-marca-700 underline-offset-2 hover:underline">{i.arquivo_nome}</Link>
                      <p className="text-xs text-suave">{i.tipo === "cadastro" ? "Planilha de colaboradores" : "Contracheques (PDF)"}</p></td>
                    <td className="p-3">{i.competencia ? `${rotuloCompetencia(i.competencia)} · ${TIPOS_FOLHA[i.tipo_folha!]}` : "—"}</td>
                    <td className="p-3"><Selo texto={st.rotulo + (i.status === "processando" ? ` ${i.progresso}%` : "")} cor={st.cor} /></td>
                    <td className="p-3">{i.tipo === "cadastro"
                      ? (i.qtd_inseridos !== null ? `${i.qtd_inseridos} novos · ${i.qtd_atualizados} atualizados · ${i.qtd_erros} erros` : "—")
                      : `${i.qtd_identificados} docs · ${i.qtd_pendencias} pendentes · ${i.qtd_publicados} publicados`}</td>
                    <td className="p-3">{dataHora(i.criado_em)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
