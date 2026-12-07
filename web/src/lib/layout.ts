/**
 * Layout de leitura do PDF da folha (o mesmo formato do processador Python).
 * `testarLayout` é uma PRÉVIA no navegador: reproduz as regras de
 * worker/a3p_worker/parser.py (analisar_pagina) convertendo a sintaxe de grupos
 * do Python, (?P<nome>...), para a do JavaScript, (?<nome>...).
 */
import padrao from "./layoutPadrao.json";

export interface Layout {
  padroes_matricula: string[];
  padroes_nome: string[];
  padroes_competencia: string[];
  marcadores_fim: string[];
  min_caracteres_pagina: number;
}
type CampoLista = Exclude<keyof Layout, "min_caracteres_pagina">;

export const LAYOUT_PADRAO: Layout = padrao;

export const LAYOUT_CAMPOS: { campo: CampoLista; rotulo: string; ajuda: string; grupos: string[][] }[] = [
  { campo: "padroes_matricula", rotulo: "Matrícula", grupos: [["matricula"]], ajuda: "Marque o número com (?P<matricula>...). Ex.: Matrícula:\\s*(?P<matricula>\\d+)" },
  { campo: "padroes_nome", rotulo: "Nome do colaborador", grupos: [["nome"]], ajuda: "Marque o nome com (?P<nome>...)." },
  { campo: "padroes_competencia", rotulo: "Competência (mês/ano)", grupos: [["ano"], ["mes", "mesnome"]], ajuda: "Marque o ano com (?P<ano>...) e o mês com (?P<mes>...) (número) ou (?P<mesnome>...) (por extenso)." },
  { campo: "marcadores_fim", rotulo: "Fim do contracheque", grupos: [], ajuda: "Texto que só aparece no fim de cada contracheque, como \"Líquido a receber\"." },
];

const MESES: Record<string, number> = {
  JANEIRO: 1, FEVEREIRO: 2, MARCO: 3, ABRIL: 4, MAIO: 5, JUNHO: 6, JULHO: 7, AGOSTO: 8, SETEMBRO: 9, OUTUBRO: 10, NOVEMBRO: 11, DEZEMBRO: 12,
  JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12,
};

export interface Problema { campo?: keyof Layout; texto: string; bloqueia: boolean }
export interface ResultadoTeste {
  legivel: boolean; matriculas: string[]; nome: string | null; competencia: string | null; fim: boolean; problemas: Problema[];
}

const semAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
const aparar = (t: string, chars: string) => {
  let i = 0, j = t.length;
  while (i < j && chars.includes(t[i])) i++;
  while (j > i && chars.includes(t[j - 1])) j--;
  return t.slice(i, j);
};

/** Converte um padrão Python em RegExp; null se o navegador não souber interpretar. */
export function paraRegExp(padrao: string, flags: string): RegExp | null {
  try {
    return new RegExp(padrao.replace(/\(\?P</g, "(?<").replace(/\(\?P=(\w+)\)/g, "\\k<$1>"), flags);
  } catch {
    return null;
  }
}

export function validarLayout(l: Layout): Problema[] {
  const problemas: Problema[] = [];
  for (const c of LAYOUT_CAMPOS) {
    const lista = l[c.campo];
    if (!lista.length || lista.length > 10) {
      problemas.push({ campo: c.campo, texto: `${c.rotulo}: informe de 1 a 10 padrões, um por linha.`, bloqueia: true });
      continue;
    }
    for (const p of lista) {
      if (p.length > 500) problemas.push({ campo: c.campo, texto: `${c.rotulo}: cada padrão pode ter até 500 caracteres.`, bloqueia: true });
      for (const grupo of c.grupos) {
        if (!grupo.some((g) => p.includes(`(?P<${g}>`))) {
          problemas.push({ campo: c.campo, texto: `${c.rotulo}: cada padrão precisa marcar ${grupo.map((g) => `(?P<${g}>...)`).join(" ou ")}.`, bloqueia: true });
        }
      }
      if (!paraRegExp(p, "i")) {
        problemas.push({ campo: c.campo, texto: `${c.rotulo}: o navegador não conseguiu testar "${p.slice(0, 60)}". Se estiver incorreto, o processador recusará o layout e avisará na importação.`, bloqueia: false });
      }
    }
  }
  const n = l.min_caracteres_pagina;
  if (!Number.isInteger(n) || n < 0 || n > 2000) problemas.push({ campo: "min_caracteres_pagina", texto: "Mínimo de caracteres: informe um inteiro entre 0 e 2000.", bloqueia: true });
  return problemas;
}

export function testarLayout(l: Layout, texto: string): ResultadoTeste {
  const problemas = validarLayout(l);
  const r: ResultadoTeste = { legivel: false, matriculas: [], nome: null, competencia: null, fim: false, problemas };
  r.legivel = texto.replace(/\s/g, "").length >= l.min_caracteres_pagina;
  if (!r.legivel) return r;

  for (const p of l.padroes_matricula) {
    const re = paraRegExp(p, "gi");
    if (!re) continue;
    for (const m of texto.matchAll(re)) {
      const v = aparar((m.groups?.matricula ?? "").trim(), " .-/");
      if (v && !r.matriculas.includes(v)) r.matriculas.push(v);
    }
    if (r.matriculas.length) break;
  }
  for (const p of l.padroes_nome) {
    const m = paraRegExp(p, "m")?.exec(texto);
    if (!m?.groups?.nome) continue;
    const nome = aparar(m.groups.nome.replace(/\s+/g, " "), " .-");
    if (nome.length >= 3) { r.nome = nome; break; }
  }
  for (const p of l.padroes_competencia) {
    const g = paraRegExp(p, "i")?.exec(texto)?.groups;
    if (!g?.ano) continue;
    const ano = Number(g.ano);
    const mes = g.mes ? Number(g.mes) : MESES[semAcentos(g.mesnome ?? "").toUpperCase()];
    if (mes >= 1 && mes <= 12 && ano >= 2000 && ano <= 2100) { r.competencia = `${String(mes).padStart(2, "0")}/${ano}`; break; }
  }
  r.fim = l.marcadores_fim.some((p) => !!paraRegExp(p, "i")?.test(texto));
  return r;
}
