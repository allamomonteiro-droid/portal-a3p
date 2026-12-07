import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, CheckCircle2, Eye, RefreshCw, Send, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Alerta, AreaTexto, Botao, Cartao, Carregando, Modal, Selo, TituloPagina } from "../../componentes/ui";
import { abrirDocumento, mensagemErro } from "../../lib/api";
import { dataHora, MOTIVOS_PENDENCIA, rotuloCompetencia, STATUS_DOCUMENTO, STATUS_IMPORTACAO, TIPOS_FOLHA } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";
import { BuscaColaborador, type ColaboradorEncontrado } from "./BuscaColaborador";

interface Documento {
  id: string; ordem: number; pagina_inicial: number; pagina_final: number; matricula_extraida: string | null; nome_extraido: string | null;
  competencia_extraida: string | null; colaborador_id: string | null; status: string; motivos: string[]; similaridade_nome: number | null;
  observacao: string | null; colaboradores: { nome: string; matricula: string } | null;
}

function Numero({ rotulo, valor, cor = "text-marca-700" }: { rotulo: string; valor: number | string | null; cor?: string }) {
  return (
    <div className="rounded-cartao bg-white p-4 shadow-cartao">
      <p className="text-sm text-suave">{rotulo}</p><p className={`text-2xl font-bold tabular-nums ${cor}`}>{valor ?? "—"}</p>
    </div>
  );
}

function ModalValidar({ doc, competencia, aoFechar }: { doc: Documento; competencia: string; aoFechar: (ok: boolean) => void }) {
  const [colab, setColab] = useState<ColaboradorEncontrado | null>(
    doc.colaborador_id && doc.colaboradores ? { id: doc.colaborador_id, nome: doc.colaboradores.nome, matricula: doc.colaboradores.matricula } : null);
  const [obs, setObs] = useState("");
  const [substituir, setSubstituir] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const jaPublicado = doc.motivos.includes("ja_publicado");

  async function salvar() {
    if (!colab) return setErro("Escolha o colaborador dono deste documento.");
    setSalvando(true);
    const { error } = await supabase.rpc("validar_documento", { p_documento: doc.id, p_colaborador: colab.id, p_observacao: obs, p_substituir: substituir });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoFechar(true);
  }
  return (
    <Modal aberto aoFechar={() => aoFechar(false)} titulo={`Validar documento nº ${doc.ordem}`}>
      <div className="space-y-4">
        <Alerta tipo="aviso">Abra o PDF e confirme visualmente nome, matrícula e competência ({rotuloCompetencia(competencia)}) antes de validar.
          Sua validação fica registrada na auditoria.</Alerta>
        <Botao variante="secundario" icone={Eye} onClick={() => abrirDocumento("documento", doc.id, "visualizar").catch((e) => setErro(mensagemErro(e)))}>Abrir PDF</Botao>
        <div className="text-sm">
          <p><span className="text-suave">Lido no PDF:</span> {doc.nome_extraido ?? "nome não lido"} · mat. {doc.matricula_extraida ?? "não lida"}</p>
          <ul className="mt-1 list-disc pl-5 text-amber-900">{doc.motivos.map((m) => <li key={m}>{MOTIVOS_PENDENCIA[m] ?? m}</li>)}</ul>
        </div>
        <BuscaColaborador selecionado={colab} aoSelecionar={setColab} />
        <AreaTexto rotulo="Justificativa" value={obs} onChange={(e) => setObs(e.target.value)} rows={3} maxLength={500}
          placeholder="Ex.: Conferido no PDF — nome abreviado pelo sistema de folha." />
        {jaPublicado ? (
          <label className="flex items-start gap-3 rounded-cartao bg-amber-50 p-3 ring-1 ring-amber-200">
            <input type="checkbox" className="mt-1 size-5 accent-amber-600" checked={substituir} onChange={(e) => setSubstituir(e.target.checked)} />
            <span>Substituir o contracheque já publicado (ex.: folha retificada). O anterior fica no histórico como “substituído”.</span>
          </label>
        ) : null}
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Botao variante="fantasma" onClick={() => aoFechar(false)}>Cancelar</Botao>
          <Botao icone={ShieldCheck} carregando={salvando} onClick={salvar}>Validar documento</Botao>
        </div>
      </div>
    </Modal>
  );
}

function ModalDescartar({ doc, aoFechar }: { doc: Documento; aoFechar: (ok: boolean) => void }) {
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    setSalvando(true);
    const { error } = await supabase.rpc("descartar_documento", { p_documento: doc.id, p_observacao: obs });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoFechar(true);
  }
  return (
    <Modal aberto aoFechar={() => aoFechar(false)} titulo={`Descartar documento nº ${doc.ordem}`}>
      <div className="space-y-4">
        <p>O documento não será publicado. Use para páginas em branco, capas, duplicatas ou documentos que serão tratados fora do portal.</p>
        <AreaTexto rotulo="Motivo" value={obs} onChange={(e) => setObs(e.target.value)} rows={3} maxLength={500} />
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={() => aoFechar(false)}>Cancelar</Botao>
          <Botao variante="perigo" icone={Trash2} carregando={salvando} onClick={salvar}>Descartar</Botao>
        </div>
      </div>
    </Modal>
  );
}

function RelatorioCadastro({ imp }: { imp: Record<string, any> }) {
  const erros = (imp.relatorio?.erros ?? []) as { linha: number; matricula: string | null; mensagem: string }[];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Numero rotulo="Linhas lidas" valor={imp.qtd_linhas} />
        <Numero rotulo="Novos colaboradores" valor={imp.qtd_inseridos} cor="text-emerald-800" />
        <Numero rotulo="Atualizados" valor={imp.qtd_atualizados} />
        <Numero rotulo="Linhas com erro" valor={imp.qtd_erros} cor={imp.qtd_erros ? "text-red-800" : "text-marca-700"} />
      </div>
      {imp.relatorio?.ativos_ausentes_na_planilha ? (
        <Alerta tipo="aviso">{imp.relatorio.ativos_ausentes_na_planilha} colaborador(es) ativo(s) no portal não estavam nesta planilha. Eles NÃO foram alterados;
          se foram desligados, envie a planilha com a situação “Desligado”.</Alerta>
      ) : null}
      {erros.length ? (
        <Cartao>
          <h2 className="mb-3 font-bold text-marca-700">Linhas não importadas</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-suave"><tr><th className="p-2">Linha</th><th className="p-2">Matrícula</th><th className="p-2">Problema</th></tr></thead>
              <tbody>{erros.map((e) => <tr key={e.linha} className="border-t"><td className="p-2">{e.linha}</td><td className="p-2">{e.matricula ?? "—"}</td><td className="p-2">{e.mensagem}</td></tr>)}</tbody>
            </table>
          </div>
        </Cartao>
      ) : null}
    </div>
  );
}

export function ImportacaoDetalhe() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const [aba, setAba] = useState<"pendentes" | "todos">("pendentes");
  const [validando, setValidando] = useState<Documento | null>(null);
  const [descartando, setDescartando] = useState<Documento | null>(null);
  const [confirmarPublicacao, setConfirmarPublicacao] = useState(false);
  const [msg, setMsg] = useState<{ tipo: "erro" | "sucesso"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const imp = useQuery({
    queryKey: ["importacao", id],
    refetchInterval: (q) => (["na_fila", "processando"].includes(q.state.data?.status ?? "") ? 2000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("importacoes").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const docs = useQuery({
    queryKey: ["documentos", id],
    enabled: imp.data?.tipo === "contracheques" && ["em_revisao", "publicada"].includes(imp.data?.status),
    queryFn: async () => {
      const { data, error } = await supabase.from("documentos_processados")
        .select("id, ordem, pagina_inicial, pagina_final, matricula_extraida, nome_extraido, competencia_extraida, colaborador_id, status, motivos, similaridade_nome, observacao, colaboradores(nome, matricula)")
        .eq("importacao_id", id).order("ordem");
      if (error) throw error;
      return data as unknown as Documento[];
    },
  });

  const recarregar = () => {
    qc.invalidateQueries({ queryKey: ["importacao", id] });
    qc.invalidateQueries({ queryKey: ["documentos", id] });
    qc.invalidateQueries({ queryKey: ["importacoes"] });
  };

  async function rpc(nome: "publicar_importacao" | "reprocessar_importacao" | "cancelar_importacao", sucesso: (r: unknown) => string) {
    setOcupado(true);
    setMsg(null);
    const { data, error } = await supabase.rpc(nome, { p_importacao: id });
    setOcupado(false);
    setConfirmarPublicacao(false);
    if (error) setMsg({ tipo: "erro", texto: mensagemErro(error) });
    else setMsg({ tipo: "sucesso", texto: sucesso(data) });
    recarregar();
  }

  if (imp.isLoading) return <Carregando />;
  if (!imp.data) return <Alerta tipo="aviso">Importação não encontrada.</Alerta>;
  const i = imp.data;
  const st = STATUS_IMPORTACAO[i.status];
  const prontos = (docs.data ?? []).filter((d) => ["identificado", "validado"].includes(d.status)).length;
  const lista = (docs.data ?? []).filter((d) => aba === "todos" || d.status === "pendente");
  const emAndamento = ["na_fila", "processando"].includes(i.status);

  return (
    <div className="space-y-5">
      <Link to="/rh/importacoes" className="inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Importações</Link>
      <TituloPagina titulo={i.arquivo_nome}
        subtitulo={<>{i.tipo === "cadastro" ? "Planilha de colaboradores" : `${rotuloCompetencia(i.competencia)} · ${TIPOS_FOLHA[i.tipo_folha]}`} · enviado {dataHora(i.criado_em)}</>}
        acoes={<Selo texto={st.rotulo} cor={st.cor} />} />
      {msg ? <Alerta tipo={msg.tipo}>{msg.texto}</Alerta> : null}

      {emAndamento ? (
        <Cartao>
          <p className="font-semibold">{i.etapa ?? "Aguardando o processador..."}</p>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-marca-100" role="progressbar" aria-valuenow={i.progresso} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-3 rounded-full bg-marca-500 transition-all" style={{ width: `${Math.max(3, i.progresso)}%` }} />
          </div>
          <p className="mt-2 text-sm text-suave">{i.progresso}% · Você pode sair desta tela; o processamento continua no servidor.</p>
          {i.status === "na_fila" ? <div className="mt-3"><Botao variante="fantasma" icone={Ban} carregando={ocupado} onClick={() => rpc("cancelar_importacao", () => "Importação cancelada.")}>Cancelar</Botao></div> : null}
        </Cartao>
      ) : null}

      {i.status === "falhou" ? (
        <Alerta tipo="erro" titulo="O processamento falhou">{i.erro}
          <div className="mt-3"><Botao variante="secundario" icone={RefreshCw} carregando={ocupado} onClick={() => rpc("reprocessar_importacao", () => "Reenviado para processamento.")}>Tentar novamente</Botao></div>
        </Alerta>
      ) : null}

      {i.tipo === "cadastro" && i.status === "concluida" ? <RelatorioCadastro imp={i} /> : null}

      {i.tipo === "contracheques" && ["em_revisao", "publicada"].includes(i.status) ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Numero rotulo="Páginas" valor={i.total_paginas} />
            <Numero rotulo="Documentos localizados" valor={i.qtd_identificados} />
            <Numero rotulo="Prontos para publicar" valor={prontos} cor="text-emerald-800" />
            <Numero rotulo="Pendências" valor={i.qtd_pendencias} cor={i.qtd_pendencias ? "text-amber-800" : "text-marca-700"} />
            <Numero rotulo="Publicados" valor={i.qtd_publicados} />
            <Numero rotulo="Descartados" valor={i.qtd_descartados} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Botao variante="destaque" grande icone={Send} disabled={!prontos} onClick={() => setConfirmarPublicacao(true)}>Publicar {prontos} contracheque(s)</Botao>
            {i.qtd_publicados === 0 ? <>
              <Botao variante="secundario" icone={RefreshCw} carregando={ocupado} onClick={() => rpc("reprocessar_importacao", () => "Reenviado para processamento.")}>Reprocessar</Botao>
              <Botao variante="fantasma" icone={XCircle} carregando={ocupado} onClick={() => rpc("cancelar_importacao", () => "Importação cancelada.")}>Cancelar importação</Botao>
            </> : null}
          </div>

          <div className="flex gap-2" role="tablist">
            {(["pendentes", "todos"] as const).map((a) => (
              <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)}
                className={`min-h-11 rounded-full px-4 font-semibold ${aba === a ? "bg-marca-700 text-white" : "bg-white text-marca-700 ring-1 ring-marca-200"}`}>
                {a === "pendentes" ? `Pendências (${i.qtd_pendencias})` : `Todos (${i.qtd_identificados})`}
              </button>
            ))}
          </div>

          {docs.isLoading ? <Carregando /> : lista.length === 0 ? (
            <Alerta tipo="sucesso">{aba === "pendentes" ? "Nenhuma pendência. Todos os documentos foram identificados com segurança." : "Nenhum documento."}</Alerta>
          ) : (
            <div className="overflow-x-auto rounded-cartao bg-white shadow-cartao">
              <table className="w-full min-w-[56rem] text-left text-sm">
                <thead className="border-b bg-marca-50 text-suave"><tr>
                  <th className="p-3">Nº</th><th className="p-3">Págs.</th><th className="p-3">Lido no PDF</th><th className="p-3">Colaborador</th><th className="p-3">Situação</th><th className="p-3 text-right">Ações</th>
                </tr></thead>
                <tbody>
                  {lista.map((d) => {
                    const sd = STATUS_DOCUMENTO[d.status];
                    return (
                      <tr key={d.id} className="border-b align-top last:border-0">
                        <td className="p-3 font-semibold">{d.ordem}</td>
                        <td className="p-3">{d.pagina_inicial === d.pagina_final ? d.pagina_inicial : `${d.pagina_inicial}–${d.pagina_final}`}</td>
                        <td className="p-3"><p>{d.nome_extraido ?? <em className="text-suave">nome não lido</em>}</p><p className="text-suave">mat. {d.matricula_extraida ?? "—"}</p></td>
                        <td className="p-3">{d.colaboradores ? <><p>{d.colaboradores.nome}</p><p className="text-suave">mat. {d.colaboradores.matricula}{d.similaridade_nome !== null ? ` · nome ${Math.round(d.similaridade_nome * 100)}%` : ""}</p></> : <span className="text-suave">—</span>}</td>
                        <td className="p-3">
                          <Selo texto={sd.rotulo} cor={sd.cor} />
                          {d.motivos.length ? <ul className="mt-1 space-y-0.5 text-xs text-amber-900">{d.motivos.map((m) => <li key={m}>• {MOTIVOS_PENDENCIA[m] ?? m}</li>)}</ul> : null}
                          {d.observacao ? <p className="mt-1 text-xs text-suave">Obs.: {d.observacao}</p> : null}
                        </td>
                        <td className="p-3">
                          <div className="flex justify-end gap-1">
                            <Botao variante="fantasma" icone={Eye} aria-label={`Ver PDF do documento ${d.ordem}`}
                              onClick={() => abrirDocumento("documento", d.id, "visualizar").catch((e) => setMsg({ tipo: "erro", texto: mensagemErro(e) }))}>PDF</Botao>
                            {["pendente", "identificado", "validado"].includes(d.status) ? <>
                              {!d.motivos.includes("multiplos_colaboradores") ? <Botao variante="secundario" icone={CheckCircle2} onClick={() => setValidando(d)}>Validar</Botao> : null}
                              <Botao variante="fantasma" icone={Trash2} aria-label={`Descartar documento ${d.ordem}`} onClick={() => setDescartando(d)}>Descartar</Botao>
                            </> : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}

      {validando ? <ModalValidar doc={validando} competencia={i.competencia} aoFechar={(ok) => { setValidando(null); if (ok) recarregar(); }} /> : null}
      {descartando ? <ModalDescartar doc={descartando} aoFechar={(ok) => { setDescartando(null); if (ok) recarregar(); }} /> : null}
      <Modal aberto={confirmarPublicacao} aoFechar={() => setConfirmarPublicacao(false)} titulo="Publicar contracheques">
        <div className="space-y-4">
          <p><strong>{prontos}</strong> contracheque(s) ficarão disponíveis para os colaboradores, que serão avisados no portal.</p>
          {i.qtd_pendencias ? <Alerta tipo="aviso">{i.qtd_pendencias} documento(s) pendente(s) NÃO serão publicados. Você pode validá-los depois e publicar novamente.</Alerta> : null}
          <div className="flex justify-end gap-2">
            <Botao variante="fantasma" onClick={() => setConfirmarPublicacao(false)}>Voltar</Botao>
            <Botao icone={Send} carregando={ocupado} onClick={() => rpc("publicar_importacao", (n) => `${n} contracheque(s) publicado(s). Os colaboradores foram notificados.`)}>Confirmar publicação</Botao>
          </div>
        </div>
      </Modal>
    </div>
  );
}
