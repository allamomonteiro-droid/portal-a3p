import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, FileCheck2, FileWarning, Hourglass, Inbox, MessageCircleReply, Timer, UserCheck, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Alerta, Carregando, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { rotuloCompetencia, TIPOS_FOLHA } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

interface Dashboard {
  colaboradores_ativos: number; usuarios_com_acesso: number; contracheques_publicados: number;
  contracheques_publicados_periodo: number; importacoes_com_pendencias: number;
  ultima_competencia: { competencia: string; tipo_folha: string; publicados: number; visualizados: number } | null;
  solicitacoes: {
    abertas: number; recebidas: number; em_andamento: number; aguardando_colaborador: number; respondidas: number;
    finalizadas_periodo: number; abertas_periodo: number; atrasadas: number; sem_responsavel: number;
    tempo_medio_atendimento_horas: number | null; tempo_medio_primeira_resposta_horas: number | null; dentro_do_prazo_pct: number | null;
  };
  por_categoria: { grupo: string; categoria: string; total: number }[];
  por_unidade: { unidade: string; total: number }[];
  motivos_folha: { categoria: string; total: number }[];
}

const PERIODOS = [{ dias: 30, rotulo: "30 dias" }, { dias: 90, rotulo: "90 dias" }, { dias: 365, rotulo: "12 meses" }];

function pct(a: number, b: number) {
  return b ? Math.round((100 * a) / b) : 0;
}
function horas(h: number | null) {
  if (h === null || h === undefined) return "—";
  return h < 24 ? `${String(h).replace(".", ",")} h` : `${(h / 24).toFixed(1).replace(".", ",")} dias`;
}

function Indicador({ icone: Icone, rotulo, valor, detalhe, alerta, para }: {
  icone: typeof Users; rotulo: string; valor: string | number; detalhe?: string; alerta?: boolean; para?: string;
}) {
  const corpo = (
    <div className={`h-full rounded-cartao bg-white p-4 shadow-sm ring-1 ${alerta ? "ring-red-300" : "ring-marca-200"} ${para ? "hover:ring-marca-500" : ""}`}>
      <p className="flex items-center gap-2 text-sm font-semibold text-suave">
        <Icone className={`size-4 ${alerta ? "text-red-700" : "text-marca-600"}`} aria-hidden />{rotulo}
      </p>
      <p className={`mt-1 text-3xl font-bold tabular-nums ${alerta ? "text-red-800" : "text-marca-700"}`}>{valor}</p>
      {detalhe ? <p className="text-sm text-suave">{detalhe}</p> : null}
    </div>
  );
  return para ? <Link to={para} className="block">{corpo}</Link> : corpo;
}

/** Barras horizontais de série única: um tom, valor em texto ao lado de cada barra. */
function Barras({ titulo, itens }: { titulo: string; itens: { rotulo: string; total: number }[] }) {
  const max = Math.max(1, ...itens.map((i) => i.total));
  return (
    <section className="rounded-cartao bg-white p-5 shadow-cartao">
      <h2 className="mb-3 font-bold text-marca-700">{titulo}</h2>
      {itens.length === 0 ? <p className="text-sm text-suave">Sem solicitações no período.</p> : (
        <ul className="space-y-2.5">
          {itens.map((i) => (
            <li key={i.rotulo} title={`${i.rotulo}: ${i.total}`}>
              <div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate">{i.rotulo}</span><span className="font-semibold tabular-nums">{i.total}</span></div>
              <div className="h-2 rounded bg-marca-100" aria-hidden>
                <div className="h-2 rounded-r bg-marca-500" style={{ width: `${(100 * i.total) / max}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Painel() {
  const [dias, setDias] = useState(90);
  const q = useQuery({
    queryKey: ["dashboard", dias],
    refetchInterval: 120_000,
    queryFn: async () => {
      const inicio = new Date(Date.now() - dias * 86400_000).toISOString().slice(0, 10);
      const { data, error } = await supabase.rpc("dashboard_rh", { p_inicio: inicio });
      if (error) throw error;
      return data as Dashboard;
    },
  });

  return (
    <div>
      <TituloPagina titulo="Painel de Gente e Gestão" subtitulo="Indicadores de documentos e atendimento"
        acoes={
          <div className="flex rounded-cartao bg-white p-1 ring-1 ring-marca-200" role="group" aria-label="Período">
            {PERIODOS.map((p) => (
              <button key={p.dias} type="button" onClick={() => setDias(p.dias)} aria-pressed={dias === p.dias}
                className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${dias === p.dias ? "bg-marca-700 text-white" : "text-marca-700"}`}>{p.rotulo}</button>
            ))}
          </div>
        } />
      {q.isLoading ? <Carregando /> : q.error ? <Alerta tipo="erro">{mensagemErro(q.error)}</Alerta> : q.data ? (() => {
        const d = q.data;
        const s = d.solicitacoes;
        const uc = d.ultima_competencia;
        return (
          <div className="space-y-6">
            {s.atrasadas > 0 || d.importacoes_com_pendencias > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {s.atrasadas > 0 ? (
                  <Link to="/rh/solicitacoes?filtro=atrasadas" className="flex items-center gap-3 rounded-cartao bg-red-50 p-4 font-semibold text-red-900 ring-1 ring-red-200">
                    <AlertTriangle className="size-5" aria-hidden />{s.atrasadas} solicitação(ões) fora do prazo — atender agora
                  </Link>
                ) : null}
                {d.importacoes_com_pendencias > 0 ? (
                  <Link to="/rh/importacoes" className="flex items-center gap-3 rounded-cartao bg-amber-50 p-4 font-semibold text-amber-900 ring-1 ring-amber-200">
                    <FileWarning className="size-5" aria-hidden />{d.importacoes_com_pendencias} importação(ões) com documentos pendentes de conferência
                  </Link>
                ) : null}
              </div>
            ) : null}

            <div>
              <h2 className="mb-3 text-sm font-bold tracking-wide text-suave uppercase">Colaboradores e documentos</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Indicador icone={Users} rotulo="Colaboradores ativos" valor={d.colaboradores_ativos} para="/rh/colaboradores" />
                <Indicador icone={UserCheck} rotulo="Com acesso ao portal" valor={d.usuarios_com_acesso}
                  detalhe={`${pct(d.usuarios_com_acesso, d.colaboradores_ativos)}% de adesão`} />
                <Indicador icone={FileCheck2} rotulo="Contracheques publicados" valor={d.contracheques_publicados}
                  detalhe={`${d.contracheques_publicados_periodo} no período`} />
                <Indicador icone={FileCheck2} rotulo="Última competência visualizada" valor={uc ? `${pct(uc.visualizados, uc.publicados)}%` : "—"}
                  detalhe={uc ? `${rotuloCompetencia(uc.competencia)} · ${TIPOS_FOLHA[uc.tipo_folha]} · ${uc.visualizados}/${uc.publicados}` : "Nenhuma publicada"} />
              </div>
            </div>

            <div>
              <h2 className="mb-3 text-sm font-bold tracking-wide text-suave uppercase">Atendimento</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Indicador icone={Inbox} rotulo="Abertas" valor={s.abertas} detalhe={`${s.recebidas} novas · ${s.sem_responsavel} sem responsável`} para="/rh/solicitacoes" />
                <Indicador icone={Hourglass} rotulo="Em andamento" valor={s.em_andamento} para="/rh/solicitacoes?status=em_analise" />
                <Indicador icone={MessageCircleReply} rotulo="Aguardando colaborador" valor={s.aguardando_colaborador} para="/rh/solicitacoes?status=aguardando_colaborador" />
                <Indicador icone={AlertTriangle} rotulo="Fora do prazo" valor={s.atrasadas} alerta={s.atrasadas > 0} para="/rh/solicitacoes?filtro=atrasadas" />
                <Indicador icone={FileCheck2} rotulo="Finalizadas no período" valor={s.finalizadas_periodo} detalhe={`${s.abertas_periodo} abertas no período`} />
                <Indicador icone={Timer} rotulo="Tempo médio de atendimento" valor={horas(s.tempo_medio_atendimento_horas)} detalhe="Da abertura à finalização" />
                <Indicador icone={Clock} rotulo="Tempo médio da 1ª resposta" valor={horas(s.tempo_medio_primeira_resposta_horas)} />
                <Indicador icone={Clock} rotulo="Respondidas no prazo" valor={s.dentro_do_prazo_pct === null ? "—" : `${String(s.dentro_do_prazo_pct).replace(".", ",")}%`} />
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Barras titulo="Principais motivos de questionamento da folha" itens={d.motivos_folha.map((m) => ({ rotulo: m.categoria, total: m.total }))} />
              <Barras titulo="Solicitações por categoria" itens={d.por_categoria.slice(0, 8).map((m) => ({ rotulo: m.categoria, total: m.total }))} />
              <Barras titulo="Solicitações por unidade" itens={d.por_unidade.map((m) => ({ rotulo: m.unidade, total: m.total }))} />
            </div>
          </div>
        );
      })() : null}
    </div>
  );
}
