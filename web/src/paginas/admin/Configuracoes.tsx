import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, FileSpreadsheet, FileText, Pencil, Plus, RotateCcw, Save, ScanText, SlidersHorizontal, Tags, Upload } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Alerta, AreaTexto, Botao, BotaoLink, Campo, Cartao, Carregando, Modal, Selo, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora, STATUS_IMPORTACAO } from "../../lib/formatos";
import { type Layout, LAYOUT_CAMPOS, LAYOUT_PADRAO, testarLayout } from "../../lib/layout";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

const ABAS = [
  { id: "enviar", rotulo: "Enviar arquivos", icone: Upload },
  { id: "parametros", rotulo: "Parâmetros", icone: SlidersHorizontal },
  { id: "unidades", rotulo: "Unidades", icone: Building2 },
  { id: "categorias", rotulo: "Categorias", icone: Tags },
  { id: "leitura", rotulo: "Leitura do PDF", icone: ScanText },
] as const;
type Aba = (typeof ABAS)[number]["id"];

interface Config { chave: string; valor: unknown; descricao: string; atualizado_em: string }

function useConfiguracoes() {
  return useQuery({
    queryKey: ["configuracoes"],
    queryFn: async () => {
      const { data, error } = await supabase.from("configuracoes").select("chave, valor, descricao, atualizado_em");
      if (error) throw error;
      return Object.fromEntries((data as Config[]).map((c) => [c.chave, c])) as Record<string, Config>;
    },
  });
}

async function salvarConfig(chave: string, valor: unknown) {
  const { data, error } = await supabase.from("configuracoes").update({ valor }).eq("chave", chave).select("chave");
  if (error) throw error;
  if (!data?.length) throw new Error("Você não tem permissão para alterar esta configuração.");
}

export function Configuracoes() {
  const [params, setParams] = useSearchParams();
  const aba = (ABAS.find((a) => a.id === params.get("aba"))?.id ?? "enviar") as Aba;
  return (
    <div className="space-y-5">
      <TituloPagina titulo="Configurações" subtitulo="Prepare o portal: envie os arquivos, ajuste regras e cadastros e a leitura do PDF da folha." />
      <div role="tablist" aria-label="Seções" className="flex gap-2 overflow-x-auto pb-1">
        {ABAS.map(({ id, rotulo, icone: Icone }) => (
          <button key={id} role="tab" aria-selected={aba === id} type="button" onClick={() => setParams({ aba: id }, { replace: true })}
            className={`inline-flex min-h-12 shrink-0 items-center gap-2 rounded-full px-4 font-semibold ${aba === id ? "bg-marca-700 text-white" : "bg-white text-marca-700 shadow-cartao hover:bg-marca-50"}`}>
            <Icone className="size-4" aria-hidden />{rotulo}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {aba === "enviar" ? <EnviarArquivos /> : aba === "parametros" ? <Parametros /> : aba === "unidades" ? <Unidades />
          : aba === "categorias" ? <Categorias /> : <LeituraPdf />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Enviar arquivos
function EnviarArquivos() {
  const ultimas = useQuery({
    queryKey: ["importacoes", "ultimas-por-tipo"],
    queryFn: async () => {
      const r = await Promise.all((["cadastro", "contracheques"] as const).map((tipo) =>
        supabase.from("importacoes").select("id, arquivo_nome, status, criado_em").eq("tipo", tipo).order("criado_em", { ascending: false }).limit(1)));
      for (const x of r) if (x.error) throw x.error;
      return { cadastro: r[0].data?.[0], contracheques: r[1].data?.[0] } as Record<string, { id: string; arquivo_nome: string; status: string; criado_em: string } | undefined>;
    },
  });
  const cartoes = [
    { tipo: "cadastro", icone: FileSpreadsheet, titulo: "Planilha de colaboradores", formato: "Excel (.xlsx)", para: "/rh/importacoes/nova?tipo=cadastro",
      texto: "Cria e atualiza o cadastro: matrícula, nome, CPF, cargo, unidade, situação e admissão. Envie sempre que houver admissões, desligamentos ou mudanças." },
    { tipo: "contracheques", icone: FileText, titulo: "PDF da folha (contracheques)", formato: "PDF gerado pelo sistema de folha", para: "/rh/importacoes/nova",
      texto: "O portal separa o PDF por colaborador e confere matrícula, nome e competência. Nada é publicado antes da sua conferência." },
  ];
  const passos = [
    "Confira as abas Unidades e Categorias.",
    "Envie a planilha de colaboradores.",
    "Na primeira folha, confira a leitura do PDF com o texto de uma página.",
    "Envie o PDF da folha e resolva as pendências na conferência.",
    "Publique os contracheques identificados.",
    "Emita os códigos de primeiro acesso em Colaboradores.",
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="grid gap-5 md:grid-cols-2">
        {cartoes.map(({ tipo, icone: Icone, titulo, formato, para, texto }) => {
          const u = ultimas.data?.[tipo];
          const st = u ? STATUS_IMPORTACAO[u.status] : null;
          return (
            <Cartao key={tipo} className="flex flex-col">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-12 items-center justify-center rounded-cartao bg-marca-50 text-marca-700"><Icone className="size-6" aria-hidden /></span>
                <div><h2 className="text-lg font-bold text-marca-700">{titulo}</h2><p className="text-sm text-suave">{formato}</p></div>
              </div>
              <p className="mt-3 flex-1 text-suave">{texto}</p>
              <p className="mt-3 text-sm">
                {ultimas.isLoading ? "Verificando último envio..." : u ? (
                  <>Último envio: <Link className="font-semibold text-marca-700 underline" to={`/rh/importacoes/${u.id}`}>{u.arquivo_nome}</Link>, {dataHora(u.criado_em)} {st ? <Selo texto={st.rotulo} cor={st.cor} /> : null}</>
                ) : "Nenhum envio ainda."}
              </p>
              <div className="mt-4"><BotaoLink to={para} variante="destaque" largo icone={Upload}>Enviar arquivo</BotaoLink></div>
            </Cartao>
          );
        })}
      </div>
      <Cartao>
        <h2 className="text-lg font-bold text-marca-700">Ordem recomendada</h2>
        <ol className="mt-3 space-y-3">
          {passos.map((p, i) => (
            <li key={p} className="flex gap-3"><span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-marca-100 text-sm font-bold text-marca-700">{i + 1}</span><span>{p}</span></li>
          ))}
        </ol>
      </Cartao>
    </div>
  );
}

// ------------------------------------------------------------------ Parâmetros
const PARAMETROS = [
  { chave: "limite_solicitacoes_abertas", rotulo: "Solicitações abertas por colaborador", unidade: "solicitações", min: 1, max: 100, ajuda: "Ao atingir o limite, o colaborador precisa aguardar uma resposta para abrir outra." },
  { chave: "codigo_ativacao_validade_horas", rotulo: "Validade do código de primeiro acesso", unidade: "horas", min: 1, max: 720, ajuda: "Vale para os próximos códigos emitidos." },
  { chave: "acesso_desligados_dias", rotulo: "Acesso de ex-colaboradores após o desligamento", unidade: "dias", min: 0, max: 3650, ajuda: "Período para consultar contracheques antigos. 0 encerra o acesso no desligamento." },
  { chave: "retencao_consolidado_dias", rotulo: "Guardar o PDF consolidado original por", unidade: "dias", min: 1, max: 3650, ajuda: "Depois disso o arquivo original é apagado; os contracheques individuais publicados continuam disponíveis." },
  { chave: "retencao_planilha_dias", rotulo: "Guardar a planilha cadastral original por", unidade: "dias", min: 0, max: 90, ajuda: "A planilha contém CPFs: pela LGPD, guarde só o necessário (máximo 90 dias)." },
] as const;

function Parametros() {
  const cfg = useConfiguracoes();
  const qc = useQueryClient();
  const [valores, setValores] = useState<Record<string, string>>({});
  const [erros, setErros] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tipo: "sucesso" | "erro"; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!cfg.data) return;
    const v: Record<string, string> = {};
    for (const p of PARAMETROS) v[p.chave] = String(cfg.data[p.chave]?.valor ?? "");
    v.mensagem_login = String(cfg.data.mensagem_login?.valor ?? "");
    setValores(v);
  }, [cfg.data]);

  if (cfg.isLoading) return <Carregando />;
  if (cfg.error) return <Alerta tipo="erro">{mensagemErro(cfg.error)}</Alerta>;

  async function salvar() {
    setMsg(null);
    const novosErros: Record<string, string> = {};
    const alteracoes: [string, unknown][] = [];
    for (const p of PARAMETROS) {
      const n = Number(valores[p.chave]);
      if (!Number.isInteger(n) || n < p.min || n > p.max) novosErros[p.chave] = `Informe um número inteiro entre ${p.min} e ${p.max}.`;
      else if (n !== cfg.data![p.chave]?.valor) alteracoes.push([p.chave, n]);
    }
    const texto = (valores.mensagem_login ?? "").trim();
    if (texto.length < 1 || texto.length > 300) novosErros.mensagem_login = "Escreva de 1 a 300 caracteres.";
    else if (texto !== cfg.data!.mensagem_login?.valor) alteracoes.push(["mensagem_login", texto]);
    setErros(novosErros);
    if (Object.keys(novosErros).length) return;
    if (!alteracoes.length) return setMsg({ tipo: "sucesso", texto: "Nada a salvar: os valores não mudaram." });
    setSalvando(true);
    try {
      for (const [chave, valor] of alteracoes) await salvarConfig(chave, valor);
      setMsg({ tipo: "sucesso", texto: `${alteracoes.length} parâmetro(s) salvo(s). A alteração fica registrada na auditoria.` });
    } catch (e) {
      setMsg({ tipo: "erro", texto: mensagemErro(e) });
    } finally {
      setSalvando(false);
      qc.invalidateQueries({ queryKey: ["configuracoes"] });
      qc.invalidateQueries({ queryKey: ["config-acesso"] });
    }
  }

  const canais = (cfg.data?.canais_notificacao_ativos?.valor as string[] | undefined) ?? ["portal"];
  return (
    <Cartao className="space-y-5">
      {msg ? <Alerta tipo={msg.tipo}>{msg.texto}</Alerta> : null}
      <div className="grid gap-5 md:grid-cols-2">
        {PARAMETROS.map((p) => (
          <Campo key={p.chave} rotulo={`${p.rotulo} (${p.unidade})`} type="number" inputMode="numeric" min={p.min} max={p.max} step={1}
            value={valores[p.chave] ?? ""} onChange={(e) => setValores((v) => ({ ...v, [p.chave]: e.target.value }))}
            erro={erros[p.chave]} ajuda={p.ajuda} />
        ))}
      </div>
      <AreaTexto rotulo="Mensagem da tela de entrada" maxLength={300} rows={2} value={valores.mensagem_login ?? ""}
        onChange={(e) => setValores((v) => ({ ...v, mensagem_login: e.target.value }))} erro={erros.mensagem_login}
        ajuda={`Aparece abaixo de "Entrar". ${(valores.mensagem_login ?? "").length}/300 caracteres.`} />
      <div className="rounded-cartao bg-marca-50 p-4">
        <p className="font-semibold">Canais de aviso ao colaborador</p>
        <p className="mt-1 text-suave">Ativo: {canais.map((c) => (c === "portal" ? "notificações no portal" : c)).join(", ")}. WhatsApp e e-mail ainda dependem de integração com um provedor e por isso não podem ser ligados aqui.</p>
      </div>
      <Botao icone={Save} carregando={salvando} onClick={salvar}>Salvar parâmetros</Botao>
    </Cartao>
  );
}

// ------------------------------------------------------------------ Unidades
interface Unidade { id: string; nome: string; codigo: string | null; ativo: boolean }

function Unidades() {
  const { tem } = useSessao();
  const pode = tem("colaboradores.gerenciar");
  const lista = useQuery({
    queryKey: ["unidades", "todas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("unidades").select("id, nome, codigo, ativo").order("nome");
      if (error) throw error;
      return data as Unidade[];
    },
  });
  const qc = useQueryClient();
  const [editando, setEditando] = useState<Partial<Unidade> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (!editando) return;
    const nome = (editando.nome ?? "").trim().replace(/\s+/g, " ");
    if (nome.length < 2 || nome.length > 80) return setErro("O nome deve ter de 2 a 80 caracteres.");
    setSalvando(true);
    setErro(null);
    const dados = { nome, codigo: editando.codigo?.trim() || null, ativo: editando.ativo ?? true };
    const { error } = editando.id
      ? await supabase.from("unidades").update(dados).eq("id", editando.id)
      : await supabase.from("unidades").insert(dados);
    setSalvando(false);
    if (error) return setErro(error.code === "23505" ? "Já existe uma unidade com esse nome ou código." : mensagemErro(error));
    setEditando(null);
    qc.invalidateQueries({ queryKey: ["unidades"] });
  }

  return (
    <Cartao className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-suave">Unidades aparecem no cadastro e nos filtros. A planilha também cria as que ainda não existem.</p>
        {pode ? <Botao variante="secundario" icone={Plus} onClick={() => { setErro(null); setEditando({ ativo: true }); }}>Nova unidade</Botao> : null}
      </div>
      {!pode ? <Alerta>Para alterar unidades é preciso a permissão de gerenciar colaboradores.</Alerta> : null}
      {lista.isLoading ? <Carregando /> : lista.error ? <Alerta tipo="erro">{mensagemErro(lista.error)}</Alerta> : (
        <ul className="divide-y divide-marca-200">
          {(lista.data ?? []).map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div><p className="font-semibold">{u.nome}</p><p className="text-sm text-suave">{u.codigo ? `Código ${u.codigo}` : "Sem código"}</p></div>
              <div className="flex items-center gap-3">
                <Selo texto={u.ativo ? "Ativa" : "Inativa"} cor={u.ativo ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-700"} />
                {pode ? <Botao variante="fantasma" icone={Pencil} onClick={() => { setErro(null); setEditando(u); }} aria-label={`Editar ${u.nome}`}>Editar</Botao> : null}
              </div>
            </li>
          ))}
          {!lista.data?.length ? <li className="py-3 text-suave">Nenhuma unidade cadastrada.</li> : null}
        </ul>
      )}
      <Modal aberto={!!editando} aoFechar={() => setEditando(null)} titulo={editando?.id ? "Editar unidade" : "Nova unidade"}>
        <div className="space-y-4">
          {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
          <Campo rotulo="Nome" value={editando?.nome ?? ""} maxLength={80} onChange={(e) => setEditando((x) => ({ ...x, nome: e.target.value }))} />
          <Campo rotulo="Código (opcional)" value={editando?.codigo ?? ""} maxLength={20} onChange={(e) => setEditando((x) => ({ ...x, codigo: e.target.value }))} />
          <Checkbox marcado={editando?.ativo ?? true} aoMudar={(v) => setEditando((x) => ({ ...x, ativo: v }))}>Unidade ativa</Checkbox>
          <Botao largo icone={Save} carregando={salvando} onClick={salvar}>Salvar</Botao>
        </div>
      </Modal>
    </Cartao>
  );
}

function Checkbox({ marcado, aoMudar, children }: { marcado: boolean; aoMudar: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center gap-3">
      <input type="checkbox" className="size-5 accent-marca-700" checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// ------------------------------------------------------------------ Categorias
interface Categoria { id: string; grupo: string; nome: string; slug: string; descricao: string; exige_competencia: boolean; sla_horas: number; ordem: number; ativo: boolean }

export function gerarSlug(grupo: string, nome: string): string {
  const s = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${s(grupo).split("-")[0] || "cat"}-${s(nome)}`.slice(0, 60).replace(/-+$/, "");
}

function Categorias() {
  const lista = useQuery({
    queryKey: ["categorias", "todas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("categorias_solicitacao")
        .select("id, grupo, nome, slug, descricao, exige_competencia, sla_horas, ordem, ativo").order("ordem").order("nome");
      if (error) throw error;
      return data as Categoria[];
    },
  });
  const qc = useQueryClient();
  const [editando, setEditando] = useState<Partial<Categoria> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const grupos = useMemo(() => [...new Set((lista.data ?? []).map((c) => c.grupo))], [lista.data]);

  async function salvar() {
    if (!editando) return;
    const grupo = (editando.grupo ?? "").trim(), nome = (editando.nome ?? "").trim();
    const sla = Number(editando.sla_horas);
    if (grupo.length < 2 || grupo.length > 60) return setErro("O grupo deve ter de 2 a 60 caracteres.");
    if (nome.length < 2 || nome.length > 80) return setErro("O nome deve ter de 2 a 80 caracteres.");
    if (!Number.isInteger(sla) || sla < 1 || sla > 720) return setErro("O prazo deve ser um número inteiro de 1 a 720 horas.");
    setSalvando(true);
    setErro(null);
    const dados = { grupo, nome, descricao: (editando.descricao ?? "").trim().slice(0, 300), exige_competencia: !!editando.exige_competencia,
      sla_horas: sla, ordem: Number(editando.ordem) || 0, ativo: editando.ativo ?? true };
    const { error } = editando.id
      ? await supabase.from("categorias_solicitacao").update(dados).eq("id", editando.id)
      : await supabase.from("categorias_solicitacao").insert({ ...dados, slug: gerarSlug(grupo, nome) });
    setSalvando(false);
    if (error) return setErro(error.code === "23505" ? "Já existe uma categoria com esse nome neste grupo." : mensagemErro(error));
    setEditando(null);
    qc.invalidateQueries({ queryKey: ["categorias"] });
  }

  const novaOrdem = Math.max(0, ...(lista.data ?? []).map((c) => c.ordem)) + 10;
  return (
    <Cartao className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-suave">Assuntos que o colaborador escolhe ao falar com o RH, com o prazo de resposta de cada um. Desativar esconde do colaborador sem apagar o histórico.</p>
        <Botao variante="secundario" icone={Plus} onClick={() => { setErro(null); setEditando({ ativo: true, sla_horas: 72, ordem: novaOrdem, grupo: grupos[0] ?? "" }); }}>Nova categoria</Botao>
      </div>
      {lista.isLoading ? <Carregando /> : lista.error ? <Alerta tipo="erro">{mensagemErro(lista.error)}</Alerta> : grupos.map((g) => (
        <section key={g}>
          <h3 className="mt-2 font-bold text-marca-700">{g}</h3>
          <ul className="divide-y divide-marca-200">
            {(lista.data ?? []).filter((c) => c.grupo === g).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className={`font-semibold ${c.ativo ? "" : "text-suave line-through"}`}>{c.nome}</p>
                  <p className="text-sm text-suave">Prazo {c.sla_horas} h{c.exige_competencia ? " · pede a competência" : ""}</p>
                </div>
                <div className="flex items-center gap-3">
                  {!c.ativo ? <Selo texto="Inativa" cor="bg-slate-200 text-slate-700" /> : null}
                  <Botao variante="fantasma" icone={Pencil} onClick={() => { setErro(null); setEditando(c); }} aria-label={`Editar ${c.nome}`}>Editar</Botao>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Modal aberto={!!editando} aoFechar={() => setEditando(null)} titulo={editando?.id ? "Editar categoria" : "Nova categoria"}>
        <div className="space-y-4">
          {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
          <Campo rotulo="Grupo" list="grupos-categoria" maxLength={60} value={editando?.grupo ?? ""} onChange={(e) => setEditando((x) => ({ ...x, grupo: e.target.value }))} ajuda="Escolha um existente ou digite um novo." />
          <datalist id="grupos-categoria">{grupos.map((g) => <option key={g} value={g} />)}</datalist>
          <Campo rotulo="Nome" maxLength={80} value={editando?.nome ?? ""} onChange={(e) => setEditando((x) => ({ ...x, nome: e.target.value }))} />
          <AreaTexto rotulo="Descrição (opcional)" rows={2} maxLength={300} value={editando?.descricao ?? ""} onChange={(e) => setEditando((x) => ({ ...x, descricao: e.target.value }))} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Prazo de resposta (horas)" type="number" min={1} max={720} value={editando?.sla_horas ?? ""} onChange={(e) => setEditando((x) => ({ ...x, sla_horas: e.target.value as unknown as number }))} />
            <Campo rotulo="Ordem na lista" type="number" value={editando?.ordem ?? ""} onChange={(e) => setEditando((x) => ({ ...x, ordem: e.target.value as unknown as number }))} />
          </div>
          <Checkbox marcado={!!editando?.exige_competencia} aoMudar={(v) => setEditando((x) => ({ ...x, exige_competencia: v }))}>Pedir o mês da folha (competência)</Checkbox>
          <Checkbox marcado={editando?.ativo ?? true} aoMudar={(v) => setEditando((x) => ({ ...x, ativo: v }))}>Categoria ativa</Checkbox>
          <Botao largo icone={Save} carregando={salvando} onClick={salvar}>Salvar</Botao>
        </div>
      </Modal>
    </Cartao>
  );
}

// ------------------------------------------------------------------ Leitura do PDF
type Rascunho = Record<keyof Omit<Layout, "min_caracteres_pagina">, string> & { min_caracteres_pagina: string };
const paraRascunho = (l: Layout): Rascunho => ({
  padroes_matricula: l.padroes_matricula.join("\n"), padroes_nome: l.padroes_nome.join("\n"),
  padroes_competencia: l.padroes_competencia.join("\n"), marcadores_fim: l.marcadores_fim.join("\n"),
  min_caracteres_pagina: String(l.min_caracteres_pagina),
});
const deRascunho = (r: Rascunho): Layout => ({
  padroes_matricula: linhas(r.padroes_matricula), padroes_nome: linhas(r.padroes_nome),
  padroes_competencia: linhas(r.padroes_competencia), marcadores_fim: linhas(r.marcadores_fim),
  min_caracteres_pagina: Number(r.min_caracteres_pagina),
});
const linhas = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);

function LeituraPdf() {
  const cfg = useConfiguracoes();
  const qc = useQueryClient();
  const salvo = cfg.data?.layout_contracheque;
  const personalizado = !!salvo && Object.keys((salvo.valor as object) ?? {}).length > 0;
  const vigente: Layout = { ...LAYOUT_PADRAO, ...((salvo?.valor as Partial<Layout>) ?? {}) };
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [amostra, setAmostra] = useState("");
  const [msg, setMsg] = useState<{ tipo: "sucesso" | "erro"; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => { if (cfg.data) setRascunho(paraRascunho(vigente)); }, [cfg.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = rascunho ? deRascunho(rascunho) : vigente;
  const teste = useMemo(() => testarLayout(layout, amostra), [layout, amostra]);

  if (cfg.isLoading || !rascunho) return <Carregando />;
  if (cfg.error) return <Alerta tipo="erro">{mensagemErro(cfg.error)}</Alerta>;

  async function gravar(valor: Partial<Layout>, texto: string) {
    setSalvando(true);
    setMsg(null);
    try {
      await salvarConfig("layout_contracheque", valor);
      setMsg({ tipo: "sucesso", texto });
      await qc.invalidateQueries({ queryKey: ["configuracoes"] });
    } catch (e) {
      setMsg({ tipo: "erro", texto: mensagemErro(e) });
    } finally {
      setSalvando(false);
    }
  }
  function salvar() {
    const problemas = teste.problemas.filter((p) => p.bloqueia);
    if (problemas.length) return setMsg({ tipo: "erro", texto: problemas[0].texto });
    // Grava só o que difere do padrão: assim melhorias futuras do padrão continuam valendo nos demais campos.
    const diferenca = Object.fromEntries(Object.entries(layout).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(LAYOUT_PADRAO[k as keyof Layout])));
    gravar(diferenca, Object.keys(diferenca).length
      ? "Layout salvo. Vale para os próximos envios; para uma importação em conferência, use Reprocessar."
      : "Os campos estão iguais ao padrão do sistema: o padrão continua valendo.");
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Cartao className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-suave">Como o portal encontra, em cada página do PDF, a matrícula, o nome, a competência e o fim do contracheque. Um padrão por linha; o primeiro que encontrar vale.</p>
          <Selo texto={personalizado ? `Personalizado · ${dataHora(salvo!.atualizado_em)}` : "Padrão do sistema"} cor={personalizado ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"} />
        </div>
        {msg ? <Alerta tipo={msg.tipo}>{msg.texto}{msg.tipo === "sucesso" ? <> <Link className="font-semibold underline" to="/rh/importacoes">Ver importações</Link></> : null}</Alerta> : null}
        {LAYOUT_CAMPOS.map((c) => (
          <AreaTexto key={c.campo} rotulo={c.rotulo} rows={3} spellCheck={false} style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.9rem" }}
            value={rascunho[c.campo]} onChange={(e) => setRascunho((r) => ({ ...r!, [c.campo]: e.target.value }))}
            erro={teste.problemas.find((p) => p.campo === c.campo && p.bloqueia)?.texto} ajuda={c.ajuda} />
        ))}
        <Campo rotulo="Mínimo de caracteres para a página contar como legível" type="number" min={0} max={2000} className="max-w-sm"
          value={rascunho.min_caracteres_pagina} onChange={(e) => setRascunho((r) => ({ ...r!, min_caracteres_pagina: e.target.value }))}
          ajuda="Páginas com menos texto (digitalizadas) viram pendência de leitura." />
        <div className="flex flex-wrap gap-3">
          <Botao icone={Save} carregando={salvando} onClick={salvar}>Salvar layout</Botao>
          <Botao variante="secundario" icone={RotateCcw} disabled={salvando} onClick={() => { setRascunho(paraRascunho(LAYOUT_PADRAO)); if (personalizado) gravar({}, "Padrão do sistema restaurado."); }}>Restaurar padrão</Botao>
        </div>
      </Cartao>
      <Cartao className="space-y-4 self-start">
        <h2 className="text-lg font-bold text-marca-700">Testar com uma página</h2>
        <p className="text-suave">Abra o PDF da folha, copie o texto de uma página e cole abaixo. O teste roda só neste navegador: nada é enviado.</p>
        <AreaTexto rotulo="Texto da página" rows={8} spellCheck={false} value={amostra} onChange={(e) => setAmostra(e.target.value)} />
        {amostra.trim() ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
            <Resultado rotulo="Página legível" ok={teste.legivel}>{teste.legivel ? "Sim" : "Não: texto curto demais"}</Resultado>
            <Resultado rotulo="Matrícula" ok={teste.matriculas.length === 1}>{teste.matriculas.join(", ") || "não encontrada"}{teste.matriculas.length > 1 ? " (mais de uma: vira pendência)" : ""}</Resultado>
            <Resultado rotulo="Nome" ok={!!teste.nome}>{teste.nome ?? "não encontrado"}</Resultado>
            <Resultado rotulo="Competência" ok={!!teste.competencia}>{teste.competencia ?? "não encontrada"}</Resultado>
            <Resultado rotulo="Fim do documento" ok={teste.fim}>{teste.fim ? "encontrado" : "não encontrado"}</Resultado>
          </dl>
        ) : null}
        {teste.problemas.filter((p) => !p.bloqueia).map((p) => <Alerta key={p.texto}>{p.texto}</Alerta>)}
        <p className="text-sm text-suave">Prévia aproximada: a leitura definitiva é feita pelo processador do servidor, que valida o layout de novo antes de usar.</p>
      </Cartao>
    </div>
  );
}

function Resultado({ rotulo, ok, children }: { rotulo: string; ok: boolean; children: ReactNode }) {
  return (
    <>
      <dt className="font-semibold">{rotulo}</dt>
      <dd className={`flex items-center gap-2 ${ok ? "text-emerald-800" : "text-amber-800"}`}>
        {ok ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <span aria-hidden className="inline-block size-4 shrink-0 rounded-full border-2 border-current" />}
        <span className="min-w-0 break-words">{children}</span>
      </dd>
    </>
  );
}
