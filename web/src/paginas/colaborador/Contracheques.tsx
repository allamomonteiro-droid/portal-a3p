import { useQuery } from "@tanstack/react-query";
import { Download, Eye, FileClock, FileText, MessageSquarePlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Alerta, Botao, Carregando, EstadoVazio, TituloPagina } from "../../componentes/ui";
import { abrirDocumento, mensagemErro } from "../../lib/api";
import { anoDe, data as fmtData, MESES, mesDe, TIPOS_FOLHA } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

interface Contracheque { id: string; competencia: string; tipo_folha: string; publicado_em: string; primeira_visualizacao_em: string | null }

export function Contracheques() {
  const [erro, setErro] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const consulta = useQuery({
    queryKey: ["contracheques", "todos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("contracheques")
        .select("id, competencia, tipo_folha, publicado_em, primeira_visualizacao_em")
        .order("competencia", { ascending: false });
      if (error) throw error;
      return data as Contracheque[];
    },
  });
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const anos = useMemo(() => {
    const s = new Set<number>([anoAtual, ...(consulta.data ?? []).map((c) => anoDe(c.competencia))]);
    return [...s].sort((a, b) => b - a);
  }, [consulta.data, anoAtual]);
  const [ano, setAno] = useState(anoAtual);

  async function abrir(id: string, acao: "visualizar" | "baixar") {
    setErro(null);
    setAbrindo(id + acao);
    try {
      await abrirDocumento("contracheque", id, acao);
      consulta.refetch();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setAbrindo(null);
    }
  }

  if (consulta.isLoading) return <Carregando />;
  if (consulta.error) return <Alerta tipo="erro">{mensagemErro(consulta.error)}</Alerta>;

  const doAno = (consulta.data ?? []).filter((c) => anoDe(c.competencia) === ano);
  const ultimoMes = ano === anoAtual ? hoje.getMonth() + 1 : 12;
  const meses = Array.from({ length: ultimoMes }, (_, i) => ultimoMes - i);

  return (
    <div>
      <TituloPagina titulo="Meus contracheques" subtitulo="Toque em “Ver” para abrir ou em baixar para salvar o PDF." />
      {erro ? <div className="mb-4"><Alerta tipo="erro">{erro}</Alerta></div> : null}
      {anos.length > 1 ? (
        <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Ano">
          {anos.map((a) => (
            <button key={a} type="button" role="tab" aria-selected={a === ano} onClick={() => setAno(a)}
              className={`min-h-11 shrink-0 rounded-full px-5 font-bold ${a === ano ? "bg-marca-700 text-white" : "bg-white text-marca-700 ring-1 ring-marca-200"}`}>
              {a}
            </button>
          ))}
        </div>
      ) : null}

      {consulta.data?.length === 0 ? (
        <EstadoVazio icone={FileText} titulo="Nenhum contracheque ainda">Assim que o RH publicar, ele aparece aqui e você recebe um aviso.</EstadoVazio>
      ) : (
        <ul className="space-y-3">
          {meses.map((mes) => {
            const docs = doAno.filter((c) => mesDe(c.competencia) === mes);
            if (!docs.length) {
              return (
                <li key={mes} className="flex items-center gap-3 rounded-cartao bg-marca-50 px-4 py-3 text-suave">
                  <FileClock className="size-5 shrink-0" aria-hidden />
                  <span className="font-semibold">{MESES[mes - 1]}</span>
                  <span className="ml-auto text-sm">Ainda não disponível</span>
                </li>
              );
            }
            return docs.map((c) => (
              <li key={c.id} className="rounded-cartao bg-white p-4 shadow-cartao">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-bold text-marca-700">{MESES[mes - 1]}</p>
                    <p className="text-sm text-suave">{TIPOS_FOLHA[c.tipo_folha]} · disponível desde {fmtData(c.publicado_em)}</p>
                  </div>
                  {!c.primeira_visualizacao_em ? <span className="rounded-full bg-destaque-500 px-2 py-0.5 text-xs font-bold text-noite">NOVO</span> : null}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Botao icone={Eye} carregando={abrindo === c.id + "visualizar"} onClick={() => abrir(c.id, "visualizar")}>Ver</Botao>
                  <Botao variante="secundario" icone={Download} carregando={abrindo === c.id + "baixar"} onClick={() => abrir(c.id, "baixar")}>Baixar</Botao>
                </div>
                <Link to={`/solicitacoes/nova?competencia=${c.competencia}`} className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-marca-700">
                  <MessageSquarePlus className="size-4" aria-hidden />Tenho dúvida neste contracheque
                </Link>
              </li>
            ));
          })}
        </ul>
      )}
    </div>
  );
}
