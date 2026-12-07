import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Briefcase, CheckCircle2, Gift, Paperclip, Receipt, type LucideIcon } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Alerta, AreaTexto, Botao, BotaoLink, Campo, Carregando, Selecao, TituloPagina } from "../../componentes/ui";
import { enviarAnexo, validarAnexo } from "../../lib/anexos";
import { mensagemErro } from "../../lib/api";
import { rotuloCompetencia } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

interface Categoria { id: string; grupo: string; nome: string; slug: string; exige_competencia: boolean }

const GRUPOS: { nome: string; icone: LucideIcon; texto: string }[] = [
  { nome: "Folha de pagamento", icone: Receipt, texto: "Descontos, valores, horas extras, adiantamento" },
  { nome: "Departamento Pessoal", icone: Briefcase, texto: "Férias, rescisão, documentos, declarações" },
  { nome: "Benefícios", icone: Gift, texto: "Vale-alimentação, vale-transporte, plano de saúde" },
];

function ultimasCompetencias(n = 24): string[] {
  const hoje = new Date();
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  });
}

export function NovaSolicitacao() {
  const [params] = useSearchParams();
  const { perfil } = useSessao();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const competenciaInicial = params.get("competencia") ?? "";
  const [grupo, setGrupo] = useState<string | null>(competenciaInicial ? "Folha de pagamento" : null);
  const [categoria, setCategoria] = useState<Categoria | null>(null);
  const [assunto, setAssunto] = useState("");
  const [competencia, setCompetencia] = useState(competenciaInicial);
  const [descricao, setDescricao] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [criada, setCriada] = useState<{ id: string; protocolo: string; avisoAnexo?: string } | null>(null);

  const cats = useQuery({
    queryKey: ["categorias"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("categorias_solicitacao").select("id, grupo, nome, slug, exige_competencia").eq("ativo", true).order("ordem");
      if (error) throw error;
      return data as Categoria[];
    },
  });
  const competencias = useMemo(() => ultimasCompetencias(), []);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!categoria) return;
    if (assunto.trim().length < 3) return setErro("Escreva um assunto curto (ex.: Desconto de vale-transporte).");
    if (categoria.exige_competencia && !competencia) return setErro("Escolha o mês do contracheque.");
    if (descricao.trim().length < 10) return setErro("Conte com um pouco mais de detalhe o que aconteceu (mínimo 10 letras).");
    if (arquivo) {
      const e2 = validarAnexo(arquivo);
      if (e2) return setErro(e2);
    }
    setErro(null);
    setEnviando(true);
    try {
      const { data, error } = await supabase.rpc("abrir_solicitacao", {
        p_categoria: categoria.id, p_assunto: assunto, p_descricao: descricao, p_competencia: competencia || null,
      });
      if (error) throw error;
      const nova = (data as { id: string; protocolo: string }[])[0];
      let avisoAnexo: string | undefined;
      if (arquivo && perfil) {
        try {
          await enviarAnexo({ solicitacaoId: nova.id, usuarioId: perfil.usuarioId, arquivo, pasta: "c" });
        } catch (err) {
          avisoAnexo = `A solicitação foi aberta, mas o anexo não foi enviado: ${mensagemErro(err)} Você pode anexar novamente na conversa.`;
        }
      }
      await qc.invalidateQueries({ queryKey: ["solicitacoes"] });
      setCriada({ ...nova, avisoAnexo });
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  if (criada) {
    return (
      <div className="py-6 text-center">
        <CheckCircle2 className="mx-auto size-16 text-emerald-600" aria-hidden />
        <h1 className="mt-4 text-2xl font-bold text-marca-700">Solicitação enviada!</h1>
        <p className="mt-2 text-suave">Anote o seu protocolo:</p>
        <p className="mt-1 text-3xl font-extrabold tracking-wide text-marca-700">{criada.protocolo}</p>
        <p className="mx-auto mt-3 max-w-sm text-suave">Você vai receber um aviso aqui no portal quando o RH responder.</p>
        {criada.avisoAnexo ? <div className="mt-4 text-left"><Alerta tipo="aviso">{criada.avisoAnexo}</Alerta></div> : null}
        <div className="mt-6 grid gap-3">
          <BotaoLink to={`/solicitacoes/${criada.id}`} grande largo>Acompanhar solicitação</BotaoLink>
          <BotaoLink to="/" variante="secundario" grande largo>Voltar ao início</BotaoLink>
        </div>
      </div>
    );
  }

  if (cats.isLoading) return <Carregando />;

  if (!grupo) {
    return (
      <div>
        <TituloPagina titulo="Falar com o RH" subtitulo="Sobre qual assunto é a sua dúvida?" />
        <div className="grid gap-3">
          {GRUPOS.map(({ nome, icone: Icone, texto }) => (
            <button key={nome} type="button" onClick={() => setGrupo(nome)}
              className="flex min-h-24 items-center gap-4 rounded-cartao bg-white p-4 text-left shadow-cartao hover:ring-marca-500">
              <span className="rounded-painel bg-marca-50 p-3"><Icone className="size-7 text-marca-700" aria-hidden /></span>
              <span><span className="block text-lg font-bold text-marca-700">{nome}</span><span className="text-sm text-suave">{texto}</span></span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (!categoria) {
    return (
      <div>
        <button type="button" onClick={() => setGrupo(null)} className="mb-3 inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Voltar</button>
        <TituloPagina titulo={grupo} subtitulo="Escolha o que melhor descreve a sua dúvida." />
        <div className="grid gap-2">
          {(cats.data ?? []).filter((c) => c.grupo === grupo).map((c) => (
            <button key={c.id} type="button" onClick={() => { setCategoria(c); setAssunto(c.nome); }}
              className="min-h-14 rounded-cartao bg-white px-4 text-left text-lg font-semibold text-marca-700 shadow-cartao hover:ring-marca-500">
              {c.nome}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="space-y-5" noValidate>
      <button type="button" onClick={() => setCategoria(null)} className="inline-flex min-h-11 items-center gap-2 font-semibold text-marca-700"><ArrowLeft className="size-5" />Voltar</button>
      <TituloPagina titulo={categoria.nome} subtitulo={grupo} />
      {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
      <Campo rotulo="Assunto" value={assunto} onChange={(e) => setAssunto(e.target.value)} maxLength={150} />
      <Selecao rotulo={categoria.exige_competencia ? "Mês do contracheque" : "Mês relacionado (opcional)"} value={competencia} onChange={(e) => setCompetencia(e.target.value)}>
        <option value="">{categoria.exige_competencia ? "Escolha o mês" : "Não se aplica"}</option>
        {competencias.map((c) => <option key={c} value={c}>{rotuloCompetencia(c)}</option>)}
      </Selecao>
      <AreaTexto rotulo="Conte o que aconteceu" value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={5000}
        placeholder="Ex.: No contracheque de outubro veio um desconto de vale-transporte maior do que o normal." />
      <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-cartao border-2 border-dashed border-borda-campo bg-white px-4 font-semibold text-marca-700">
        <Paperclip className="size-5" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{arquivo ? arquivo.name : "Anexar foto ou PDF (opcional)"}</span>
        <input type="file" className="sr-only" accept="application/pdf,image/*" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
      </label>
      <Botao type="submit" grande largo carregando={enviando}>Enviar solicitação</Botao>
      <Botao variante="fantasma" largo onClick={() => navegar("/solicitacoes")}>Cancelar</Botao>
    </form>
  );
}
