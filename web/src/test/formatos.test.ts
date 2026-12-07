import { describe, expect, it } from "vitest";
import { mensagemErro, ErroApi } from "../lib/api";
import { conferirConteudoArquivo, cpfValido, data, dataHora, mascararCpfDigitado, nomeSeguro, primeiroNome, rotuloCompetencia, tamanhoArquivo, tempoRelativo } from "../lib/formatos";

describe("CPF", () => {
  it("aplica máscara progressiva e ignora excesso", () => {
    expect(mascararCpfDigitado("529")).toBe("529");
    expect(mascararCpfDigitado("5299822")).toBe("529.982.2");
    expect(mascararCpfDigitado("52998224725999")).toBe("529.982.247-25");
    expect(mascararCpfDigitado("abc529.982")).toBe("529.982");
  });
  it("valida dígitos verificadores", () => {
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("529.982.247-24")).toBe(false);
    expect(cpfValido("111.111.111-11")).toBe(false);
    expect(cpfValido("123")).toBe(false);
  });
});

describe("formatação", () => {
  it("rótulo de competência não sofre deslocamento de fuso", () => {
    expect(rotuloCompetencia("2026-01-01")).toBe("Janeiro/2026");
    expect(rotuloCompetencia("2026-12-01")).toBe("Dezembro/2026");
  });
  it("data sem hora não muda de dia por causa do fuso", () => {
    expect(data("2021-03-15")).toBe("15/03/2021");
    expect(data("2026-12-07T01:30:00Z")).toBe("06/12/2026"); // 22h30 do dia 6 em Brasília
    expect(dataHora("2026-12-07T15:00:00Z")).toContain("12:00");
    expect(data(null)).toBe("—");
  });
  it("tempo relativo", () => {
    const agora = Date.parse("2026-12-07T12:00:00Z");
    expect(tempoRelativo("2026-12-07T11:59:40Z", agora)).toBe("agora");
    expect(tempoRelativo("2026-12-07T11:30:00Z", agora)).toBe("há 30 min");
    expect(tempoRelativo("2026-12-06T12:00:00Z", agora)).toBe("ontem");
  });
  it("nome de arquivo seguro para storage", () => {
    expect(nomeSeguro("Folha Março/2026 (final).pdf")).toBe("Folha-Marco-2026-final-.pdf");
    expect(nomeSeguro("../../etc/passwd")).toBe("etc-passwd");
    expect(nomeSeguro("###")).toBe("arquivo");
  });
  it("primeiro nome e tamanho", () => {
    expect(primeiroNome("  MARIA DA SILVA ")).toBe("Maria");
    expect(tamanhoArquivo(2_621_440)).toBe("2,5 MB");
  });
});

describe("mensagens de erro", () => {
  it("nunca repassa mensagem técnica do banco", () => {
    expect(mensagemErro({ code: "42501", message: "permission denied for table colaboradores" })).toBe("Você não tem permissão para esta ação.");
    expect(mensagemErro({ code: "23505", message: 'duplicate key value violates unique constraint "x"' })).toBe("Este registro já existe.");
    expect(mensagemErro({ code: "XX000", message: "relation public.usuarios cpf_hash=abc" })).toMatch(/Não foi possível/);
  });
  it("repassa mensagens de regra de negócio escritas para o usuário", () => {
    expect(mensagemErro({ code: "P0001", message: "A justificativa deve ter ao menos 5 caracteres." })).toBe("A justificativa deve ter ao menos 5 caracteres.");
    expect(mensagemErro(new ErroApi(429, "bloqueado", "Muitas tentativas. Aguarde 15 minutos."))).toBe("Muitas tentativas. Aguarde 15 minutos.");
  });
});

describe("conferência do arquivo enviado", () => {
  const blob = (bytes: number[] | string, type = "") => new Blob([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], { type });

  it("aceita PDF mesmo sem tipo informado pelo celular", async () => {
    expect(await conferirConteudoArquivo(blob("%PDF-1.7\n...", ""), "contracheques")).toBe(true);
    expect(await conferirConteudoArquivo(blob("﻿%PDF-1.4", "application/octet-stream"), "contracheques")).toBe(true);
  });

  it("recusa imagem renomeada para .pdf e planilha que não é xlsx", async () => {
    expect(await conferirConteudoArquivo(blob([0xff, 0xd8, 0xff, 0xe0]), "contracheques")).toBe(false);
    expect(await conferirConteudoArquivo(blob("Matricula;Nome;CPF\n1;ANA;000"), "cadastro")).toBe(false);
    expect(await conferirConteudoArquivo(blob([0xd0, 0xcf, 0x11, 0xe0]), "cadastro")).toBe(false); // .xls antigo
  });

  it("aceita xlsx (zip)", async () => {
    expect(await conferirConteudoArquivo(blob([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), "cadastro")).toBe(true);
  });
});

describe("mensagens de erro do envio de arquivos", () => {
  const erro = (statusCode: string, message: string) => Object.assign(new Error(message), { name: "StorageApiError", statusCode, status: Number(statusCode) });
  it("traduz tamanho, tipo e permissão", () => {
    expect(mensagemErro(erro("413", "The object exceeded the maximum allowed size"))).toMatch(/100 MB/);
    expect(mensagemErro(erro("415", "mime type application/zip is not supported"))).toMatch(/Tipo de arquivo não aceito/);
    expect(mensagemErro(erro("403", "new row violates row-level security policy"))).toMatch(/permissão/);
  });
  it("erro desconhecido do armazenamento não vaza detalhes técnicos", () => {
    expect(mensagemErro(erro("500", "internal error at bucket xyz"))).toBe("Não foi possível concluir agora. Tente novamente em instantes.");
  });
});
