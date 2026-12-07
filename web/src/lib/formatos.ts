// Formatação e rótulos (pt-BR). Funções puras, testadas em formatos.test.ts.

export function mascararCpfDigitado(valor: string): string {
  const d = valor.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function cpfValido(valor: string): boolean {
  const cpf = valor.replace(/\D/g, "");
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const t of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(cpf[t])) return false;
  }
  return true;
}

export const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** "2026-10-01" -> "Outubro/2026" (sem fuso: competência é só mês/ano). */
export function rotuloCompetencia(iso: string): string {
  const [ano, mes] = iso.split("-").map(Number);
  return `${MESES[mes - 1]}/${ano}`;
}

export function mesDe(iso: string): number {
  return Number(iso.split("-")[1]);
}

export function anoDe(iso: string): number {
  return Number(iso.split("-")[0]);
}

const fmtData = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });
const fmtDataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

/** Datas sem hora ("2021-03-15": admissão, desligamento) não passam por fuso — senão viram o dia anterior. */
export const data = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return soData ? `${soData[3]}/${soData[2]}/${soData[1]}` : fmtData.format(new Date(iso));
};
export const dataHora = (iso: string | null | undefined) => (iso ? fmtDataHora.format(new Date(iso)) : "—");

export function tempoRelativo(iso: string, agora = Date.now()): string {
  const min = Math.round((agora - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
}

export const TIPOS_FOLHA: Record<string, string> = {
  mensal: "Mensal",
  adiantamento: "Adiantamento",
  ferias: "Férias",
  decimo_terceiro_1: "13º salário — 1ª parcela",
  decimo_terceiro_2: "13º salário — 2ª parcela",
  plr: "PLR",
  rescisao: "Rescisão",
};

export type StatusSolicitacao = "recebida" | "em_analise" | "aguardando_colaborador" | "respondida" | "finalizada";

export const STATUS_SOLICITACAO: Record<StatusSolicitacao, { rotulo: string; rotuloColaborador: string; cor: string }> = {
  recebida: { rotulo: "Recebida", rotuloColaborador: "Recebida", cor: "bg-slate-100 text-slate-800" },
  em_analise: { rotulo: "Em análise", rotuloColaborador: "Em análise", cor: "bg-blue-100 text-blue-900" },
  aguardando_colaborador: { rotulo: "Aguardando colaborador", rotuloColaborador: "Aguardando você", cor: "bg-amber-100 text-amber-900" },
  respondida: { rotulo: "Respondida", rotuloColaborador: "Respondida", cor: "bg-emerald-100 text-emerald-900" },
  finalizada: { rotulo: "Finalizada", rotuloColaborador: "Finalizada", cor: "bg-zinc-200 text-zinc-700" },
};

export const STATUS_IMPORTACAO: Record<string, { rotulo: string; cor: string }> = {
  na_fila: { rotulo: "Na fila", cor: "bg-slate-100 text-slate-800" },
  processando: { rotulo: "Processando", cor: "bg-blue-100 text-blue-900" },
  em_revisao: { rotulo: "Em conferência", cor: "bg-amber-100 text-amber-900" },
  publicada: { rotulo: "Publicada", cor: "bg-emerald-100 text-emerald-900" },
  concluida: { rotulo: "Concluída", cor: "bg-emerald-100 text-emerald-900" },
  falhou: { rotulo: "Falhou", cor: "bg-red-100 text-red-900" },
  cancelada: { rotulo: "Cancelada", cor: "bg-zinc-200 text-zinc-700" },
};

export const STATUS_DOCUMENTO: Record<string, { rotulo: string; cor: string }> = {
  identificado: { rotulo: "Identificado", cor: "bg-emerald-100 text-emerald-900" },
  pendente: { rotulo: "Pendente", cor: "bg-amber-100 text-amber-900" },
  validado: { rotulo: "Validado", cor: "bg-blue-100 text-blue-900" },
  descartado: { rotulo: "Descartado", cor: "bg-zinc-200 text-zinc-700" },
  publicado: { rotulo: "Publicado", cor: "bg-marca-100 text-marca-800" },
};

// Mesmo dicionário de worker/a3p_worker/matching.py
export const MOTIVOS_PENDENCIA: Record<string, string> = {
  matricula_nao_encontrada: "Matrícula não encontrada na base cadastral",
  sem_identificacao: "Documento sem matrícula identificável",
  duplicidade_arquivo: "Mais de um documento para a mesma matrícula neste arquivo",
  ja_publicado: "Já existe contracheque publicado nesta competência",
  pagina_incompleta: "Documento sem o fechamento esperado (ex.: 'Líquido a receber')",
  divergencia_nome: "Nome no documento diverge do cadastro",
  nome_nao_lido: "Nome do colaborador não foi lido no documento",
  falha_leitura: "Página sem texto legível (possivelmente digitalizada)",
  divergencia_competencia: "Competência do documento diverge da selecionada",
  competencia_nao_lida: "Competência não foi lida no documento",
  multiplos_colaboradores: "Página contém mais de um colaborador",
};

export function tamanhoArquivo(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

export async function sha256Arquivo(arquivo: Blob): Promise<string> {
  const buf = await arquivo.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Confere o tipo pelo CONTEÚDO, não só pela extensão/MIME: alguns celulares e apps
 * (Drive, WhatsApp) entregam o PDF sem tipo ou como "application/octet-stream".
 * PDF: "%PDF-" no primeiro 1 KB. XLSX: arquivo ZIP ("PK\x03\x04").
 */
export async function conferirConteudoArquivo(arquivo: Blob, tipo: "cadastro" | "contracheques"): Promise<boolean> {
  const inicio = new Uint8Array(await arquivo.slice(0, 1024).arrayBuffer());
  if (tipo === "cadastro") return inicio[0] === 0x50 && inicio[1] === 0x4b && inicio[2] === 0x03 && inicio[3] === 0x04;
  const texto = String.fromCharCode(...inicio);
  return texto.includes("%PDF-");
}

/** Nome seguro para caminho de storage. */
export function nomeSeguro(nome: string): string {
  const base = nome.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-");
  return base.slice(-120).replace(/^[-.]+/, "") || "arquivo";
}

export function saudacao(hora = new Date().getHours()): string {
  if (hora < 12) return "Bom dia";
  if (hora < 18) return "Boa tarde";
  return "Boa noite";
}

export function primeiroNome(nome: string): string {
  const p = nome.trim().split(/\s+/)[0] ?? "";
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}
