import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Paperclip, Send } from "lucide-react";
import { type FormEvent, useState } from "react";
import { abrirAnexo, enviarAnexo, validarAnexo } from "../lib/anexos";
import { mensagemErro } from "../lib/api";
import { dataHora, STATUS_SOLICITACAO, type StatusSolicitacao, tamanhoArquivo } from "../lib/formatos";
import { useSessao } from "../lib/sessao";
import { supabase } from "../lib/supabase";
import { Alerta, Botao, Selecao } from "./ui";

interface Mensagem { id: string; autor_tipo: "colaborador" | "rh" | "sistema"; conteudo: string; interna: boolean; criado_em: string }
interface Anexo { id: string; mensagem_id: string | null; storage_path: string; nome_arquivo: string; tamanho_bytes: number; interno: boolean; criado_em: string }

export function useConversa(solicitacaoId: string) {
  return useQuery({
    queryKey: ["conversa", solicitacaoId],
    refetchInterval: 30_000,
    queryFn: async () => {
      const [m, a] = await Promise.all([
        supabase.from("mensagens").select("id, autor_tipo, conteudo, interna, criado_em").eq("solicitacao_id", solicitacaoId).order("criado_em"),
        supabase.from("anexos").select("id, mensagem_id, storage_path, nome_arquivo, tamanho_bytes, interno, criado_em").eq("solicitacao_id", solicitacaoId).order("criado_em"),
      ]);
      if (m.error) throw m.error;
      if (a.error) throw a.error;
      return { mensagens: m.data as Mensagem[], anexos: a.data as Anexo[] };
    },
  });
}

function ListaAnexos({ anexos }: { anexos: Anexo[] }) {
  const [erro, setErro] = useState<string | null>(null);
  if (!anexos.length) return null;
  return (
    <ul className="mt-2 space-y-1">
      {anexos.map((a) => (
        <li key={a.id}>
          <button type="button" onClick={() => abrirAnexo(a.storage_path).catch((e) => setErro(mensagemErro(e)))}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-white/70 px-3 text-sm font-semibold text-marca-700 ring-1 ring-marca-200 hover:bg-white">
            <Paperclip className="size-4" aria-hidden />{a.nome_arquivo}<span className="font-normal text-suave">({tamanhoArquivo(a.tamanho_bytes)})</span>
            {a.interno ? <span className="text-xs text-amber-800">interno</span> : null}
          </button>
        </li>
      ))}
      {erro ? <li className="text-sm text-red-700">{erro}</li> : null}
    </ul>
  );
}

export function LinhaDoTempo({ solicitacaoId, visao }: { solicitacaoId: string; visao: "colaborador" | "rh" }) {
  const { data } = useConversa(solicitacaoId);
  if (!data) return null;
  const iniciais = data.anexos.filter((a) => !a.mensagem_id);
  return (
    <div className="space-y-3">
      {iniciais.length ? (<div><p className="text-sm font-semibold text-suave">Anexos da abertura</p><ListaAnexos anexos={iniciais} /></div>) : null}
      {data.mensagens.map((m) => {
        const minha = (visao === "colaborador" && m.autor_tipo === "colaborador") || (visao === "rh" && m.autor_tipo === "rh");
        if (m.autor_tipo === "sistema") {
          return <p key={m.id} className="text-center text-sm text-suave">{m.conteudo} · {dataHora(m.criado_em)}</p>;
        }
        return (
          <div key={m.id} className={`flex ${minha ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-painel px-4 py-3 ${m.interna ? "bg-amber-50 ring-1 ring-amber-300" : minha ? "bg-marca-100" : "bg-white ring-1 ring-marca-200"}`}>
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-suave">
                {m.interna ? <><EyeOff className="size-3.5" aria-hidden />Observação interna (o colaborador não vê)</> : m.autor_tipo === "rh" ? "Gente e Gestão" : "Colaborador"}
                <span className="font-normal">· {dataHora(m.criado_em)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words">{m.conteudo}</p>
              <ListaAnexos anexos={data.anexos.filter((a) => a.mensagem_id === m.id)} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const STATUS_RESPOSTA: StatusSolicitacao[] = ["respondida", "aguardando_colaborador", "em_analise", "finalizada"];

export function CaixaResposta({ solicitacaoId, visao, aoEnviar }: { solicitacaoId: string; visao: "colaborador" | "rh"; aoEnviar?: () => void }) {
  const { perfil } = useSessao();
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [interna, setInterna] = useState(false);
  const [status, setStatus] = useState<StatusSolicitacao>("respondida");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!texto.trim()) return setErro("Escreva uma mensagem.");
    if (arquivo) {
      const e2 = validarAnexo(arquivo);
      if (e2) return setErro(e2);
    }
    setErro(null);
    setEnviando(true);
    try {
      const { data: id, error } = await supabase.rpc("enviar_mensagem", {
        p_solicitacao: solicitacaoId, p_conteudo: texto, p_interna: visao === "rh" && interna,
        p_novo_status: visao === "rh" && !interna ? status : null,
      });
      if (error) throw error;
      if (arquivo && perfil) {
        await enviarAnexo({ solicitacaoId, usuarioId: perfil.usuarioId, arquivo, mensagemId: id as string,
          pasta: visao === "colaborador" ? "c" : interna ? "interno" : "rh" });
      }
      setTexto("");
      setArquivo(null);
      setInterna(false);
      await qc.invalidateQueries({ queryKey: ["conversa", solicitacaoId] });
      await qc.invalidateQueries({ queryKey: ["solicitacao", solicitacaoId] });
      aoEnviar?.();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="space-y-3">
      {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
      <label className="block">
        <span className="mb-1.5 block font-semibold">{visao === "rh" ? (interna ? "Observação interna" : "Resposta ao colaborador") : "Sua mensagem"}</span>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={5000} rows={4}
          className={`block w-full rounded-cartao border-2 p-3 outline-none focus:border-marca-500 ${interna ? "border-amber-300 bg-amber-50" : "border-borda-campo bg-white"}`} />
      </label>
      {visao === "rh" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-amber-600" checked={interna} onChange={(e) => setInterna(e.target.checked)} />
            Observação interna (não visível ao colaborador)
          </label>
          {!interna ? (
            <Selecao rotulo="Status após responder" value={status} onChange={(e) => setStatus(e.target.value as StatusSolicitacao)}>
              {STATUS_RESPOSTA.map((s) => <option key={s} value={s}>{STATUS_SOLICITACAO[s].rotulo}</option>)}
            </Selecao>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-cartao px-3 font-semibold text-marca-700 ring-2 ring-marca-200 hover:ring-marca-500">
          <Paperclip className="size-5" aria-hidden />
          {arquivo ? <span className="max-w-48 truncate">{arquivo.name}</span> : "Anexar arquivo"}
          <input type="file" className="sr-only" accept="application/pdf,image/*" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
        </label>
        <Botao type="submit" icone={Send} carregando={enviando}>Enviar</Botao>
      </div>
    </form>
  );
}
