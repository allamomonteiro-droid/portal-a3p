import { describe, expect, it } from "vitest";
import { LAYOUT_PADRAO, paraRegExp, testarLayout, validarLayout } from "../lib/layout";
import { gerarSlug } from "../paginas/admin/Configuracoes";

// Mesmo texto do teste do processador (worker/tests/test_parser_matching.py::test_competencia_por_extenso).
const PAGINA = "Referência: Novembro/2026  Matrícula: 12  Nome: ANA LIMA   Cargo: X  Líquido a receber 10";

describe("prévia do layout de leitura", () => {
  it("com o padrão, lê a página como o processador", () => {
    const r = testarLayout(LAYOUT_PADRAO, PAGINA);
    expect(r).toMatchObject({ legivel: true, matriculas: ["12"], nome: "ANA LIMA", competencia: "11/2026", fim: true });
    expect(r.problemas).toEqual([]);
  });

  it("página curta conta como ilegível", () => {
    expect(testarLayout(LAYOUT_PADRAO, "Matrícula: 1").legivel).toBe(false);
  });

  it("layout personalizado lê outro formato", () => {
    const l = { ...LAYOUT_PADRAO, padroes_matricula: ["Chapa\\s*:\\s*(?P<matricula>\\d+)"], padroes_competencia: ["Ref\\.\\s*(?P<mes>\\d{2})-(?P<ano>\\d{4})"] };
    const r = testarLayout(l, "Chapa: 0045 Ref. 03-2026 Nome: JOSE PAULO  Cargo Líquido a receber " + "x".repeat(20));
    expect([r.matriculas, r.competencia, r.nome]).toEqual([["0045"], "03/2026", "JOSE PAULO"]);
  });

  it("bloqueia padrão sem o trecho marcado e lista vazia", () => {
    const p = validarLayout({ ...LAYOUT_PADRAO, padroes_matricula: ["Matricula (\\d+)"], marcadores_fim: [] });
    expect(p.filter((x) => x.bloqueia).map((x) => x.campo)).toEqual(["padroes_matricula", "marcadores_fim"]);
  });

  it("padrão que o navegador não entende só avisa (o servidor decide)", () => {
    const p = validarLayout({ ...LAYOUT_PADRAO, padroes_nome: ["(?i)Nome: (?P<nome>.+)"] });
    expect(p).toHaveLength(1);
    expect(p[0].bloqueia).toBe(false);
  });

  it("converte grupos do Python para o JavaScript", () => {
    expect(paraRegExp("(?P<a>x)(?P=a)", "")?.exec("xx")?.groups?.a).toBe("x");
  });
});

describe("categorias", () => {
  it("gera identificador estável e sem acentos", () => {
    expect(gerarSlug("Benefícios", "Auxílio creche")).toBe("beneficios-auxilio-creche");
    expect(gerarSlug("Departamento Pessoal", "Férias")).toBe("departamento-ferias");
    expect(gerarSlug("Outros", "a".repeat(80))).toHaveLength(60);
  });
});
