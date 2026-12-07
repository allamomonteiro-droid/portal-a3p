import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Alerta, Botao, Campo, Carregando, Selecao, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

const POR_PAGINA = 50;
const EVENTOS: Record<string, string> = {
  login_sucesso: "Entrada no portal", login_falha: "Falha de login", login_bloqueado: "Login bloqueado (tentativas)", logout: "Saída",
  primeiro_acesso_verificado: "Primeiro acesso verificado", primeiro_acesso_concluido: "Primeiro acesso concluído",
  senha_redefinida: "Senha redefinida", senha_alterada: "Senha alterada", acesso_verificacao_falha: "Falha na verificação de acesso",
  sms_enviado: "SMS enviado", sms_verificado: "SMS verificado", telefone_validado: "Celular validado", codigo_emitido: "Código emitido pelo RH",
  contracheque_visualizado: "Contracheque visualizado", contracheque_baixado: "Contracheque baixado",
  documento_rh_visualizado: "Documento aberto pelo RH", usuario_desativado: "Usuário desativado", usuario_reativado: "Usuário reativado",
};

function Detalhes({ valor }: { valor: unknown }) {
  if (!valor || (typeof valor === "object" && Object.keys(valor as object).length === 0)) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-semibold text-marca-700">detalhes</summary>
      <pre className="mt-1 max-w-xl overflow-x-auto rounded bg-marca-50 p-2 text-xs whitespace-pre-wrap">{JSON.stringify(valor, null, 2)}</pre>
    </details>
  );
}

function Paginacao({ pagina, temMais, mudar }: { pagina: number; temMais: boolean; mudar: (p: number) => void }) {
  return (
    <nav className="flex items-center justify-center gap-3" aria-label="Paginação">
      <Botao variante="secundario" icone={ChevronLeft} disabled={pagina <= 1} onClick={() => mudar(pagina - 1)}>Anterior</Botao>
      <span className="text-sm text-suave">Página {pagina}</span>
      <Botao variante="secundario" disabled={!temMais} onClick={() => mudar(pagina + 1)}>Próxima<ChevronRight className="size-5" aria-hidden /></Botao>
    </nav>
  );
}

function fimDoDia(d: string) { return new Date(`${d}T23:59:59.999`).toISOString(); }
function inicioDoDia(d: string) { return new Date(`${d}T00:00:00`).toISOString(); }

export function Auditoria() {
  const [aba, setAba] = useState<"alteracoes" | "acessos">("alteracoes");
  const [tabela, setTabela] = useState("");
  const [evento, setEvento] = useState("");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [registro, setRegistro] = useState("");
  const [pagina, setPagina] = useState(1);

  const alteracoes = useQuery({
    queryKey: ["auditoria", tabela, de, ate, registro, pagina],
    enabled: aba === "alteracoes",
    queryFn: async () => {
      let q = supabase.from("auditoria").select("id, ocorrido_em, usuario_id, ator, acao, tabela, registro_id, dados_anteriores, dados_novos, contexto")
        .order("ocorrido_em", { ascending: false }).range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
      if (tabela) q = q.eq("tabela", tabela);
      if (registro.trim()) q = q.eq("registro_id", registro.trim());
      if (de) q = q.gte("ocorrido_em", inicioDoDia(de));
      if (ate) q = q.lte("ocorrido_em", fimDoDia(ate));
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });
  const acessos = useQuery({
    queryKey: ["historico-acessos", evento, de, ate, pagina],
    enabled: aba === "acessos",
    queryFn: async () => {
      let q = supabase.from("historico_acessos").select("id, ocorrido_em, usuario_id, colaborador_id, evento, sucesso, ip, user_agent, detalhe")
        .order("ocorrido_em", { ascending: false }).range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
      if (evento) q = q.eq("evento", evento);
      if (de) q = q.gte("ocorrido_em", inicioDoDia(de));
      if (ate) q = q.lte("ocorrido_em", fimDoDia(ate));
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });
  // Buscamos POR_PAGINA + 1 linhas para saber se existe próxima página.
  const atual = aba === "alteracoes" ? alteracoes : acessos;
  const temMais = (atual.data?.length ?? 0) > POR_PAGINA;
  const linhas = (atual.data ?? []).slice(0, POR_PAGINA);
  const mudar = (fn: () => void) => { fn(); setPagina(1); };

  return (
    <div className="space-y-5">
      <TituloPagina titulo="Auditoria" subtitulo="Registros imutáveis. Dados sensíveis aparecem como [protegido]." />
      <div className="flex gap-2" role="tablist">
        {([["alteracoes", "Alterações de dados"], ["acessos", "Acessos e documentos"]] as const).map(([k, r]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => mudar(() => setAba(k))}
            className={`min-h-11 rounded-full px-4 font-semibold ${aba === k ? "bg-marca-700 text-white" : "bg-white text-marca-700 ring-1 ring-marca-200"}`}>{r}</button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        {aba === "alteracoes" ? (
          <>
            <Selecao rotulo="Tabela" value={tabela} onChange={(e) => mudar(() => setTabela(e.target.value))}>
              <option value="">Todas</option>
              {["colaboradores", "usuarios", "importacoes", "documentos_processados", "contracheques", "solicitacoes", "mensagens", "configuracoes", "perfis_acesso", "unidades"]
                .map((t) => <option key={t} value={t}>{t}</option>)}
            </Selecao>
            <Campo rotulo="ID do registro" value={registro} onChange={(e) => mudar(() => setRegistro(e.target.value))} className="[&_input]:min-h-12 [&_input]:text-base" />
          </>
        ) : (
          <Selecao rotulo="Evento" value={evento} onChange={(e) => mudar(() => setEvento(e.target.value))}>
            <option value="">Todos</option>
            {Object.entries(EVENTOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Selecao>
        )}
        <Campo rotulo="De" type="date" value={de} onChange={(e) => mudar(() => setDe(e.target.value))} className="[&_input]:min-h-12 [&_input]:text-base" />
        <Campo rotulo="Até" type="date" value={ate} onChange={(e) => mudar(() => setAte(e.target.value))} className="[&_input]:min-h-12 [&_input]:text-base" />
      </div>

      {atual.isLoading ? <Carregando /> : atual.isError ? <Alerta tipo="erro">{mensagemErro(atual.error)}</Alerta> : linhas.length === 0 ? (
        <Alerta tipo="info">Nenhum registro para os filtros escolhidos.</Alerta>
      ) : (
        <div className="overflow-x-auto rounded-cartao bg-white shadow-cartao">
          {aba === "alteracoes" ? (
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-b bg-marca-50 text-suave"><tr><th className="p-3">Quando</th><th className="p-3">Quem</th><th className="p-3">Ação</th><th className="p-3">Registro</th></tr></thead>
              <tbody>{(linhas as any[]).map((r) => (
                <tr key={r.id} className="border-b align-top last:border-0">
                  <td className="p-3 whitespace-nowrap">{dataHora(r.ocorrido_em)}</td>
                  <td className="p-3"><span className="font-mono text-xs">{r.ator === "usuario" ? (r.usuario_id ?? "—").slice(0, 8) : r.ator}</span></td>
                  <td className="p-3"><span className="font-semibold">{r.acao}</span><Detalhes valor={{ antes: r.dados_anteriores, depois: r.dados_novos, contexto: r.contexto }} /></td>
                  <td className="p-3"><p>{r.tabela ?? "—"}</p><p className="font-mono text-xs text-suave">{r.registro_id}</p></td>
                </tr>
              ))}</tbody>
            </table>
          ) : (
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-b bg-marca-50 text-suave"><tr><th className="p-3">Quando</th><th className="p-3">Evento</th><th className="p-3">Usuário</th><th className="p-3">Origem</th></tr></thead>
              <tbody>{(linhas as any[]).map((r) => (
                <tr key={r.id} className="border-b align-top last:border-0">
                  <td className="p-3 whitespace-nowrap">{dataHora(r.ocorrido_em)}</td>
                  <td className="p-3"><span className={r.sucesso ? "font-semibold" : "font-semibold text-red-800"}>{EVENTOS[r.evento] ?? r.evento}</span><Detalhes valor={r.detalhe} /></td>
                  <td className="p-3 font-mono text-xs">{(r.usuario_id ?? "—").slice(0, 8)}</td>
                  <td className="p-3"><p className="font-mono text-xs">{r.ip ?? "—"}</p><p className="max-w-xs truncate text-xs text-suave" title={r.user_agent ?? ""}>{r.user_agent ?? ""}</p></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
      <Paginacao pagina={pagina} temMais={temMais} mudar={setPagina} />
    </div>
  );
}
