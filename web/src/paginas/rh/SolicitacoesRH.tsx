import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronLeft, ChevronRight, ClipboardList, Search } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Alerta, Carregando, EstadoVazio, Selecao, Selo, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, rotuloCompetencia, STATUS_SOLICITACAO, type StatusSolicitacao } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

const POR_PAGINA = 50;

export function situacaoPrazo(status: string, prazo: string): { texto: string; cor: string } | null {
  if (!["recebida", "em_analise"].includes(status)) return null;
  const restante = new Date(prazo).getTime() - Date.now();
  if (restante < 0) return { texto: "Atrasada", cor: "bg-red-100 text-red-900" };
  if (restante < 24 * 3600_000) return { texto: "Vence hoje", cor: "bg-amber-100 text-amber-900" };
  return null;
}

export function SolicitacoesRH() {
  const { perfil } = useSessao();
  const [params, setParams] = useSearchParams();
  const [busca, setBusca] = useState(params.get("colaborador") ?? "");
  const f = {
    status: params.get("status") ?? "abertas",
    categoria: params.get("categoria") ?? "",
    unidade: params.get("unidade") ?? "",
    competencia: params.get("competencia") ?? "",
    responsavel: params.get("responsavel") ?? "",
    filtro: params.get("filtro") ?? "",
    colaborador: params.get("colaborador") ?? "",
    pagina: Number(params.get("pagina") ?? 0),
  };
  const definir = (chave: string, valor: string) => {
    const p = new URLSearchParams(params);
    if (valor) p.set(chave, valor); else p.delete(chave);
    if (chave !== "pagina") p.delete("pagina");
    setParams(p, { replace: true });
  };

  const apoio = useQuery({
    queryKey: ["apoio-filtros"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const [c, u] = await Promise.all([
        supabase.from("categorias_solicitacao").select("id, nome, grupo").order("ordem"),
        supabase.from("unidades").select("id, nome").order("nome"),
      ]);
      return { categorias: c.data ?? [], unidades: u.data ?? [] };
    },
  });

  const q = useQuery({
    queryKey: ["rh-solicitacoes", f],
    refetchInterval: 60_000,
    queryFn: async () => {
      let consulta = supabase.from("solicitacoes")
        .select("id, protocolo, assunto, status, competencia, criado_em, prazo_em, responsavel_id, colaboradores!inner(nome, matricula), categorias_solicitacao(nome), unidades(nome)", { count: "exact" });
      if (f.status === "abertas") consulta = consulta.neq("status", "finalizada");
      else if (f.status) consulta = consulta.eq("status", f.status);
      if (f.filtro === "atrasadas") consulta = consulta.in("status", ["recebida", "em_analise"]).lt("prazo_em", new Date().toISOString());
      if (f.categoria) consulta = consulta.eq("categoria_id", f.categoria);
      if (f.unidade) consulta = consulta.eq("unidade_id", f.unidade);
      if (f.competencia) consulta = consulta.eq("competencia", `${f.competencia}-01`);
      if (f.responsavel === "eu" && perfil) consulta = consulta.eq("responsavel_id", perfil.usuarioId);
      if (f.responsavel === "ninguem") consulta = consulta.is("responsavel_id", null);
      if (f.colaborador) {
        const termo = f.colaborador.replace(/[%_,()]/g, " ").trim();
        consulta = /^\d+$/.test(termo) ? consulta.eq("colaboradores.matricula", termo) : consulta.ilike("colaboradores.nome", `%${termo}%`);
      }
      const { data, error, count } = await consulta.order("prazo_em", { ascending: true })
        .range(f.pagina * POR_PAGINA, f.pagina * POR_PAGINA + POR_PAGINA - 1);
      if (error) throw error;
      return { linhas: data, total: count ?? 0 };
    },
  });

  return (
    <div>
      <TituloPagina titulo="Solicitações" subtitulo="Ordenadas pelo prazo de atendimento (mais urgentes primeiro)." />
      <div className="mb-4 grid gap-3 rounded-cartao bg-white p-4 shadow-cartao sm:grid-cols-2 lg:grid-cols-4">
        <Selecao rotulo="Status" value={f.status} onChange={(e) => definir("status", e.target.value)}>
          <option value="abertas">Todas em aberto</option>
          {Object.entries(STATUS_SOLICITACAO).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
          <option value="">Todas</option>
        </Selecao>
        <Selecao rotulo="Categoria" value={f.categoria} onChange={(e) => definir("categoria", e.target.value)}>
          <option value="">Todas</option>
          {apoio.data?.categorias.map((c) => <option key={c.id} value={c.id}>{c.grupo} · {c.nome}</option>)}
        </Selecao>
        <Selecao rotulo="Unidade" value={f.unidade} onChange={(e) => definir("unidade", e.target.value)}>
          <option value="">Todas</option>
          {apoio.data?.unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </Selecao>
        <Selecao rotulo="Responsável" value={f.responsavel} onChange={(e) => definir("responsavel", e.target.value)}>
          <option value="">Qualquer</option><option value="eu">Atribuídas a mim</option><option value="ninguem">Sem responsável</option>
        </Selecao>
        <div>
          <label className="mb-1.5 block font-semibold" htmlFor="f-comp">Competência</label>
          <input id="f-comp" type="month" value={f.competencia} onChange={(e) => definir("competencia", e.target.value)}
            className="block min-h-12 w-full rounded-cartao border-2 border-borda-campo bg-white px-3 outline-none focus:border-marca-500" />
        </div>
        <form className="sm:col-span-2" onSubmit={(e) => { e.preventDefault(); definir("colaborador", busca); }}>
          <label className="mb-1.5 block font-semibold" htmlFor="f-colab">Colaborador (nome ou matrícula)</label>
          <div className="flex gap-2">
            <input id="f-colab" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={80}
              className="block min-h-12 w-full rounded-cartao border-2 border-borda-campo bg-white px-3 outline-none focus:border-marca-500" />
            <button type="submit" className="inline-flex min-h-12 items-center rounded-cartao bg-marca-700 px-4 text-white" aria-label="Buscar"><Search className="size-5" /></button>
          </div>
        </form>
        <label className="flex min-h-12 items-center gap-3 self-end">
          <input type="checkbox" className="size-5 accent-red-700" checked={f.filtro === "atrasadas"} onChange={(e) => definir("filtro", e.target.checked ? "atrasadas" : "")} />
          Somente atrasadas
        </label>
      </div>

      {q.isLoading ? <Carregando /> : q.error ? <Alerta tipo="erro">{mensagemErro(q.error)}</Alerta> : !q.data?.linhas.length ? (
        <EstadoVazio icone={ClipboardList} titulo="Nenhuma solicitação com estes filtros" />
      ) : (
        <>
          <p className="mb-2 text-sm text-suave">{q.data.total} solicitação(ões)</p>
          <ul className="space-y-2">
            {q.data.linhas.map((s) => {
              const st = STATUS_SOLICITACAO[s.status as StatusSolicitacao];
              const prazo = situacaoPrazo(s.status, s.prazo_em);
              const colab = s.colaboradores as unknown as { nome: string; matricula: string };
              const cat = s.categorias_solicitacao as unknown as { nome: string } | null;
              const un = s.unidades as unknown as { nome: string } | null;
              return (
                <li key={s.id}>
                  <Link to={`/rh/solicitacoes/${s.id}`} className={`grid gap-1 rounded-cartao bg-white p-4 shadow-sm ring-1 hover:ring-marca-500 md:grid-cols-[1fr_auto] ${prazo?.texto === "Atrasada" ? "ring-red-300" : "ring-marca-200"}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Selo texto={st.rotulo} cor={st.cor} />
                        {prazo ? <Selo texto={prazo.texto} cor={prazo.cor} /> : null}
                        {!s.responsavel_id && s.status !== "finalizada" ? <Selo texto="Sem responsável" cor="bg-slate-100 text-slate-700" /> : null}
                        <span className="text-sm text-suave">{s.protocolo}</span>
                      </div>
                      <p className="mt-1 truncate font-bold text-marca-700">{s.assunto}</p>
                      <p className="text-sm text-suave">{colab.nome} · mat. {colab.matricula}{un ? ` · ${un.nome}` : ""}</p>
                    </div>
                    <div className="text-sm text-suave md:text-right">
                      <p>{cat?.nome}{s.competencia ? ` · ${rotuloCompetencia(s.competencia)}` : ""}</p>
                      <p>Aberta {dataHora(s.criado_em)}</p>
                      <p className={prazo?.texto === "Atrasada" ? "font-semibold text-red-800" : ""}>
                        {prazo?.texto === "Atrasada" ? <AlertTriangle className="mr-1 inline size-4" aria-hidden /> : null}Prazo {dataHora(s.prazo_em)}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          {q.data.total > POR_PAGINA ? (
            <div className="mt-4 flex items-center justify-center gap-3">
              <button type="button" disabled={f.pagina === 0} onClick={() => definir("pagina", String(f.pagina - 1))} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 font-semibold text-marca-700 disabled:opacity-40"><ChevronLeft className="size-5" />Anterior</button>
              <span className="text-sm">Página {f.pagina + 1} de {Math.ceil(q.data.total / POR_PAGINA)}</span>
              <button type="button" disabled={(f.pagina + 1) * POR_PAGINA >= q.data.total} onClick={() => definir("pagina", String(f.pagina + 1))} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 font-semibold text-marca-700 disabled:opacity-40">Próxima<ChevronRight className="size-5" /></button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
