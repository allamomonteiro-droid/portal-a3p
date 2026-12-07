import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Upload } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Alerta, Botao, Cartao, Selecao, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { conferirConteudoArquivo, nomeSeguro, rotuloCompetencia, sha256Arquivo, TIPOS_FOLHA, tamanhoArquivo } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

function mesAnterior(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Anos oferecidos: dois anteriores, o atual e o próximo. */
function anosDisponiveis(): number[] {
  const atual = new Date().getFullYear();
  return [atual + 1, atual, atual - 1, atual - 2];
}

export function NovaImportacao() {
  const [params] = useSearchParams();
  const tipo = params.get("tipo") === "cadastro" ? "cadastro" : "contracheques";
  const { perfil } = useSessao();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const [competencia, setCompetencia] = useState(mesAnterior());
  const [tipoFolha, setTipoFolha] = useState("mensal");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [etapa, setEtapa] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function verificarCompetencia(valor: string, folha: string) {
    setAviso(null);
    if (tipo !== "contracheques" || !valor) return;
    const { count } = await supabase.from("contracheques").select("id", { count: "exact", head: true })
      .eq("competencia", `${valor}-01`).eq("tipo_folha", folha).eq("status", "publicado");
    if (count) setAviso(`Já existem ${count} contracheques publicados para ${rotuloCompetencia(`${valor}-01`)} (${TIPOS_FOLHA[folha]}). Documentos repetidos irão para conferência e só substituem os atuais se você confirmar.`);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!arquivo || !perfil) return setErro("Selecione o arquivo.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) return setErro("Escolha o mês e o ano da competência.");
    if (arquivo.size === 0) return setErro("O arquivo está vazio. Gere-o novamente no sistema de origem.");
    if (arquivo.size > 100 * 1024 * 1024) return setErro("O arquivo pode ter no máximo 100 MB.");
    if (!(await conferirConteudoArquivo(arquivo, tipo))) {
      return setErro(tipo === "cadastro"
        ? "Este arquivo não é uma planilha .xlsx. No Excel, use Arquivo > Salvar como > Pasta de Trabalho do Excel (.xlsx). Arquivos .xls antigos e .csv não são aceitos."
        : "Este arquivo não é um PDF. Envie o PDF gerado pelo sistema de folha (não uma foto ou imagem).");
    }
    try {
      setEtapa("Verificando o arquivo...");
      const hash = await sha256Arquivo(arquivo);
      let dup = supabase.from("importacoes").select("id, criado_em").eq("arquivo_sha256", hash).eq("tipo", tipo).not("status", "in", "(cancelada,falhou)");
      dup = tipo === "contracheques" ? dup.eq("competencia", `${competencia}-01`).eq("tipo_folha", tipoFolha) : dup.is("competencia", null);
      const { data: existentes } = await dup.limit(1);
      if (existentes?.length) {
        setEtapa(null);
        return setErro("Este mesmo arquivo já foi importado para esta referência. Abra a importação existente ou cancele-a antes de reenviar.");
      }
      setEtapa("Enviando o arquivo com segurança...");
      const pasta = crypto.randomUUID();
      const caminho = `${pasta}/${nomeSeguro(arquivo.name)}`;
      const { error: erroUp } = await supabase.storage.from("importacoes").upload(caminho, arquivo, {
        contentType: tipo === "cadastro" ? XLSX : "application/pdf", upsert: false,
      });
      if (erroUp) throw erroUp;
      setEtapa("Colocando na fila de processamento...");
      const { data, error } = await supabase.from("importacoes").insert({
        tipo, competencia: tipo === "contracheques" ? `${competencia}-01` : null, tipo_folha: tipo === "contracheques" ? tipoFolha : null,
        arquivo_nome: arquivo.name.slice(0, 255), arquivo_path: caminho, arquivo_sha256: hash, arquivo_bytes: arquivo.size, criado_por: perfil.usuarioId,
      }).select("id").single();
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["importacoes"] });
      navegar(`/rh/importacoes/${data.id}`, { replace: true });
    } catch (err) {
      setErro(mensagemErro(err));
      setEtapa(null);
    }
  }

  return (
    <div className="max-w-2xl">
      <TituloPagina titulo={tipo === "cadastro" ? "Importar planilha de colaboradores" : "Importar contracheques"}
        subtitulo={tipo === "cadastro" ? "Cria e atualiza cadastros. Ninguém é excluído: o histórico de desligados é preservado."
          : "Envie o PDF único gerado pelo sistema de folha. O portal separa e identifica cada contracheque."} />
      <Cartao>
        <form onSubmit={enviar} className="space-y-5">
          {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
          {tipo === "contracheques" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
                <legend className="mb-1.5 font-semibold">Competência</legend>
                {/* Mês e ano em listas: o campo "month" do navegador não existe no Safari e no Firefox de computador. */}
                <Selecao rotulo="Mês" value={competencia.slice(5, 7)}
                  onChange={(e) => { const v = `${competencia.slice(0, 4)}-${e.target.value}`; setCompetencia(v); verificarCompetencia(v, tipoFolha); }}>
                  {MESES.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}
                </Selecao>
                <Selecao rotulo="Ano" value={competencia.slice(0, 4)}
                  onChange={(e) => { const v = `${e.target.value}-${competencia.slice(5, 7)}`; setCompetencia(v); verificarCompetencia(v, tipoFolha); }}>
                  {anosDisponiveis().map((a) => <option key={a} value={a}>{a}</option>)}
                </Selecao>
              </fieldset>
              <Selecao rotulo="Tipo de folha" value={tipoFolha} onChange={(e) => { setTipoFolha(e.target.value); verificarCompetencia(competencia, e.target.value); }}>
                {Object.entries(TIPOS_FOLHA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Selecao>
            </div>
          ) : (
            <Alerta tipo="info" titulo="Colunas esperadas">
              Obrigatórias: <strong>Matrícula, Nome, CPF</strong>. Opcionais: Cargo, Unidade, Situação, Data de admissão, Data de desligamento.
              O cabeçalho pode estar em qualquer uma das 15 primeiras linhas.
            </Alerta>
          )}
          {aviso ? <Alerta tipo="aviso">{aviso}</Alerta> : null}
          <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-painel border-2 border-dashed border-marca-200 bg-marca-50 p-6 text-center hover:border-marca-500">
            {tipo === "cadastro" ? <FileSpreadsheet className="size-8 text-marca-600" /> : <FileText className="size-8 text-marca-600" />}
            <span className="font-semibold text-marca-700">{arquivo ? arquivo.name : `Escolher ${tipo === "cadastro" ? "planilha (.xlsx)" : "PDF consolidado"}`}</span>
            {arquivo ? <span className="text-sm text-suave">{tamanhoArquivo(arquivo.size)}</span> : null}
            <input type="file" className="sr-only" accept={tipo === "cadastro" ? ".xlsx," + XLSX : ".pdf,application/pdf"} onChange={(e) => { setArquivo(e.target.files?.[0] ?? null); setErro(null); }} />
          </label>
          <Botao type="submit" grande largo icone={Upload} carregando={!!etapa} disabled={!arquivo}>{etapa ?? "Enviar e processar"}</Botao>
          <p className="text-sm text-suave">O arquivo fica em armazenamento privado e é processado no servidor. Nenhum contracheque é publicado sem a sua conferência.</p>
        </form>
      </Cartao>
    </div>
  );
}
