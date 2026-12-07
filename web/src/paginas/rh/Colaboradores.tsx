import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, KeyRound, Search, Upload, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Alerta, Botao, BotaoLink, Carregando, EstadoVazio, Selecao, Selo, TituloPagina } from "../../componentes/ui";
import { chamarFuncao, mensagemErro } from "../../lib/api";
import { dataHora } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";
import { type CodigoEmitido, FolhaCodigos } from "./FolhaCodigos";

const POR_PAGINA = 50;
export const SITUACOES: Record<string, { rotulo: string; cor: string }> = {
  ativo: { rotulo: "Ativo", cor: "bg-emerald-100 text-emerald-900" },
  ferias: { rotulo: "Férias", cor: "bg-blue-100 text-blue-900" },
  afastado: { rotulo: "Afastado", cor: "bg-amber-100 text-amber-900" },
  desligado: { rotulo: "Desligado", cor: "bg-slate-200 text-slate-700" },
};
export const ACESSOS: Record<string, { rotulo: string; cor: string }> = {
  com_acesso: { rotulo: "Com acesso", cor: "bg-emerald-100 text-emerald-900" },
  sem_acesso: { rotulo: "Não ativou", cor: "bg-slate-100 text-slate-800" },
  desativado: { rotulo: "Acesso desativado", cor: "bg-red-100 text-red-900" },
};

interface Linha {
  id: string; nome: string; matricula: string; cargo: string | null; unidade: string | null; situacao: string;
  acesso: string; ultimo_acesso_em: string | null; total: number;
}

export function useUnidades() {
  return useQuery({
    queryKey: ["unidades"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("unidades").select("id, nome").eq("ativo", true).order("nome");
      if (error) throw error;
      return data;
    },
  });
}

export function Colaboradores() {
  const { tem } = useSessao();
  const [params, setParams] = useSearchParams();
  const busca = params.get("busca") ?? "";
  const situacao = params.get("situacao") ?? "";
  const unidade = params.get("unidade") ?? "";
  const acesso = params.get("acesso") ?? "";
  const pagina = Math.max(1, Number(params.get("pagina") ?? 1));
  const [termo, setTermo] = useState(busca);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [codigos, setCodigos] = useState<CodigoEmitido[] | null>(null);
  const [emitindo, setEmitindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const unidades = useUnidades();
  const podeEmitir = tem("acessos.emitir_codigo");

  function filtrar(chave: string, valor: string) {
    const p = new URLSearchParams(params);
    if (valor) p.set(chave, valor); else p.delete(chave);
    if (chave !== "pagina") p.delete("pagina");
    setParams(p, { replace: true });
    setSelecionados(new Set());
  }
  useEffect(() => {
    const t = window.setTimeout(() => { if (termo.trim() !== busca) filtrar("busca", termo.trim()); }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termo]);

  const lista = useQuery({
    queryKey: ["colaboradores", busca, situacao, unidade, acesso, pagina],
    placeholderData: (anterior) => anterior,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("listar_colaboradores", {
        p_busca: busca || null, p_situacao: situacao || null, p_unidade: unidade || null, p_acesso: acesso || null,
        p_limite: POR_PAGINA, p_deslocamento: (pagina - 1) * POR_PAGINA,
      });
      if (error) throw error;
      return data as Linha[];
    },
  });
  const linhas = lista.data ?? [];
  const total = linhas[0]?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const elegiveis = linhas.filter((l) => l.situacao !== "desligado" && l.acesso !== "desativado");

  function alternar(id: string) {
    const s = new Set(selecionados);
    if (s.has(id)) s.delete(id); else s.add(id);
    setSelecionados(s);
  }

  async function emitir() {
    setEmitindo(true);
    setErro(null);
    try {
      const r = await chamarFuncao<{ resultados: CodigoEmitido[] }>("admin-acesso", { acao: "emitir-codigos-lote", colaborador_ids: [...selecionados] }, true);
      setCodigos(r.resultados);
      setSelecionados(new Set());
      lista.refetch();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setEmitindo(false);
    }
  }

  return (
    <div className="space-y-5">
      <TituloPagina titulo="Colaboradores" subtitulo={lista.data ? `${total} encontrado(s)` : undefined}
        acoes={tem("importacoes.gerenciar") ? <BotaoLink variante="secundario" icone={Upload} to="/rh/importacoes/nova?tipo=cadastro">Importar planilha</BotaoLink> : null} />

      {codigos ? <FolhaCodigos codigos={codigos} aoFechar={() => setCodigos(null)} /> : null}
      {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}

      <div className="grid gap-3 md:grid-cols-4">
        <div className="md:col-span-1">
          <label htmlFor="busca" className="mb-1.5 block font-semibold">Buscar</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-suave" aria-hidden />
            <input id="busca" value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Nome ou matrícula"
              className="block min-h-12 w-full rounded-cartao border-2 border-borda-campo bg-white pr-3 pl-10 outline-none focus:border-marca-500" />
          </div>
        </div>
        <Selecao rotulo="Situação" value={situacao} onChange={(e) => filtrar("situacao", e.target.value)}>
          <option value="">Todas</option>
          {Object.entries(SITUACOES).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
        </Selecao>
        <Selecao rotulo="Unidade" value={unidade} onChange={(e) => filtrar("unidade", e.target.value)}>
          <option value="">Todas</option>
          {(unidades.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </Selecao>
        <Selecao rotulo="Acesso ao portal" value={acesso} onChange={(e) => filtrar("acesso", e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(ACESSOS).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
        </Selecao>
      </div>

      {podeEmitir && selecionados.size > 0 ? (
        <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-cartao bg-marca-800 p-3 text-white shadow-lg">
          <span className="font-semibold">{selecionados.size} selecionado(s)</span>
          <div className="flex gap-2">
            <Botao variante="fantasma" onClick={() => setSelecionados(new Set())}><span className="text-white">Limpar</span></Botao>
            <Botao variante="destaque" icone={KeyRound} carregando={emitindo} onClick={emitir}>Emitir códigos de acesso</Botao>
          </div>
        </div>
      ) : null}

      {lista.isLoading ? <Carregando /> : lista.isError ? <Alerta tipo="erro">{mensagemErro(lista.error)}</Alerta> : linhas.length === 0 ? (
        <EstadoVazio icone={Users} titulo="Nenhum colaborador encontrado">Ajuste os filtros ou importe a planilha de colaboradores.</EstadoVazio>
      ) : (
        <div className="overflow-x-auto rounded-cartao bg-white shadow-cartao">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="border-b bg-marca-50 text-suave">
              <tr>
                {podeEmitir ? (
                  <th className="w-12 p-3">
                    <input type="checkbox" className="size-5 accent-marca-700" aria-label="Selecionar todos desta página"
                      checked={elegiveis.length > 0 && elegiveis.every((l) => selecionados.has(l.id))}
                      onChange={(e) => setSelecionados(e.target.checked ? new Set([...selecionados, ...elegiveis.map((l) => l.id)]) : new Set())} />
                  </th>
                ) : null}
                <th className="p-3">Nome</th><th className="p-3">Matrícula</th><th className="p-3">Cargo / unidade</th><th className="p-3">Situação</th><th className="p-3">Portal</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.id} className="border-b last:border-0 hover:bg-marca-50">
                  {podeEmitir ? (
                    <td className="p-3">
                      <input type="checkbox" className="size-5 accent-marca-700" aria-label={`Selecionar ${l.nome}`}
                        disabled={l.situacao === "desligado" || l.acesso === "desativado"} checked={selecionados.has(l.id)} onChange={() => alternar(l.id)} />
                    </td>
                  ) : null}
                  <td className="p-3"><Link to={`/rh/colaboradores/${l.id}`} className="font-semibold text-marca-700 hover:underline">{l.nome}</Link></td>
                  <td className="p-3 tabular-nums">{l.matricula}</td>
                  <td className="p-3"><p>{l.cargo ?? "—"}</p><p className="text-suave">{l.unidade ?? ""}</p></td>
                  <td className="p-3"><Selo texto={SITUACOES[l.situacao]?.rotulo ?? l.situacao} cor={SITUACOES[l.situacao]?.cor ?? ""} /></td>
                  <td className="p-3">
                    <Selo texto={ACESSOS[l.acesso].rotulo} cor={ACESSOS[l.acesso].cor} />
                    {l.ultimo_acesso_em ? <p className="mt-1 text-xs text-suave">Último: {dataHora(l.ultimo_acesso_em)}</p> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {paginas > 1 ? (
        <nav className="flex items-center justify-center gap-3" aria-label="Paginação">
          <Botao variante="secundario" icone={ChevronLeft} disabled={pagina <= 1} onClick={() => filtrar("pagina", String(pagina - 1))}>Anterior</Botao>
          <span className="text-sm text-suave">Página {pagina} de {paginas}</span>
          <Botao variante="secundario" disabled={pagina >= paginas} onClick={() => filtrar("pagina", String(pagina + 1))}>Próxima<ChevronRight className="size-5" aria-hidden /></Botao>
        </nav>
      ) : null}
    </div>
  );
}
