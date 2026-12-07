import { assert, assertEquals, assertMatch, assertNotEquals } from "jsr:@std/assert@1";
import { cpfValido, hashCpf, normalizarCpf } from "./cpf.ts";
import {
  gerarCodigoAtivacao, gerarOtp, gerarToken, hashCodigo, normalizarTelefoneBR, validarSenha,
} from "./seguranca.ts";

Deno.test("CPF: validação e normalização", () => {
  assertEquals(normalizarCpf("529.982.247-25"), "52998224725");
  assertEquals(normalizarCpf("529.982.247-24"), null);
  assertEquals(normalizarCpf("111.111.111-11"), null);
  assertEquals(normalizarCpf(""), null);
  assert(cpfValido("01234567890"));
});

Deno.test("CPF: HMAC idêntico ao do worker Python (paridade)", async () => {
  // mesmo vetor de worker/tests/test_cpf.py
  assertEquals(await hashCpf("52998224725", "pepper-de-teste"),
    "52c9d5293ca5aaa3322752dc140a1e022176e80436c86bc5b626677415236726");
});

Deno.test("código de ativação: formato legível, sem caracteres ambíguos, aleatório", () => {
  const codigos = new Set(Array.from({ length: 2000 }, gerarCodigoAtivacao));
  assertEquals(codigos.size, 2000);
  for (const c of codigos) assertMatch(c, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
});

Deno.test("hash de código ignora traço e caixa (o colaborador digita como quiser)", async () => {
  assertEquals(await hashCodigo("abcd-efgh", "p"), await hashCodigo("ABCDEFGH", "p"));
  assertNotEquals(await hashCodigo("ABCDEFGH", "p"), await hashCodigo("ABCDEFGH", "q"));
});

Deno.test("OTP de 6 dígitos e token de 256 bits", () => {
  for (let i = 0; i < 500; i++) assertMatch(gerarOtp(), /^\d{6}$/);
  assertMatch(gerarToken(), /^[0-9a-f]{64}$/);
});

Deno.test("política de senha", () => {
  assertEquals(validarSenha("482913"), []);                       // PIN aceitável
  assertEquals(validarSenha("Cerveja#Gelada2026"), []);
  assert(validarSenha("12345").length > 0);                        // curta
  assert(validarSenha("123456").length > 0);                       // sequência/comum
  assert(validarSenha("987654").length > 0);                       // sequência descendente
  assert(validarSenha("777777").length > 0);                       // repetição
  assert(validarSenha("982247", { cpf: "52998224725" }).length > 0); // trecho do CPF
  assert(validarSenha("x01500y", { matricula: "001500" }).length > 0); // matrícula
  assert(validarSenha("a".repeat(73)).length > 0);
});

Deno.test("telefone celular brasileiro", () => {
  assertEquals(normalizarTelefoneBR("(31) 99876-5432"), "+5531998765432");
  assertEquals(normalizarTelefoneBR("+55 31 99876-5432"), "+5531998765432");
  assertEquals(normalizarTelefoneBR("31 3333-4444"), "+553133334444");
  assertEquals(normalizarTelefoneBR("(31) 89876-5432"), null);
  assertEquals(normalizarTelefoneBR("123"), null);
});
