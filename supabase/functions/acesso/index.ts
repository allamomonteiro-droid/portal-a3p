// POST /functions/v1/acesso  { acao, ... }
//
// Ações públicas (sem sessão):
//   config            -> recursos disponíveis (ex.: SMS)
//   verificar-codigo  -> CPF + matrícula + código de ativação/redefinição emitido pelo RH
//   sms-enviar        -> envia código por SMS ao celular JÁ VALIDADO (recuperação)
//   sms-verificar     -> confere o código SMS
//   definir-senha     -> com o token da verificação, cria a conta (1º acesso) ou redefine a senha
// Ações autenticadas:
//   telefone-enviar, telefone-confirmar, alterar-senha
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { clientePublico, clienteServico, clienteUsuario, emailSintetico } from "../_shared/clientes.ts";
import { hashCpf, hmacHex, normalizarCpf } from "../_shared/cpf.ts";
import { env } from "../_shared/env.ts";
import { ErroHttp, json, lerCorpo, servir, texto } from "../_shared/http.ts";
import {
  chaveIp, erroDeBloqueio, type Limite, limparFalhas, registrarAcesso, registrarFalha, verificarBloqueio,
} from "../_shared/registro.ts";
import {
  gerarOtp, gerarToken, hashCodigo, mascararTelefone, normalizarTelefoneBR, validarSenha,
} from "../_shared/seguranca.ts";
import { enviarSms, smsHabilitado } from "../_shared/sms.ts";

type Corpo = Record<string, unknown>;
interface Localizado {
  colaborador_id: string; primeiro_nome: string; elegivel: boolean; usuario_id: string | null;
  usuario_ativo: boolean | null; telefone: string | null; telefone_validado: boolean | null;
}

const FALHA_VERIFICACAO = "Os dados não conferem. Confira CPF, matrícula e código, ou procure o RH.";

async function localizar(svc: SupabaseClient, cpfHash: string): Promise<Localizado | null> {
  const { data } = await svc.rpc("acesso_localizar", { p_cpf_hash: cpfHash }).maybeSingle<Localizado>();
  return data ?? null;
}

async function limitesPublicos(req: Request, pepper: string, cpf: string | null): Promise<Limite[]> {
  const l: Limite[] = [{ tipo: "acesso_ip", chave: await chaveIp(req, pepper), max: 20, janela: "15 minutes", bloqueio: "15 minutes" }];
  if (cpf) l.push({ tipo: "acesso_cpf", chave: await hmacHex(pepper, `acesso:${cpf}`), max: 5, janela: "30 minutes", bloqueio: "30 minutes" });
  return l;
}

async function falharVerificacao(svc: SupabaseClient, req: Request, limites: Limite[], motivo: string): Promise<never> {
  const ate = await registrarFalha(svc, limites);
  await registrarAcesso(svc, req, "acesso_verificacao_falha", { sucesso: false, detalhe: { motivo } });
  if (ate) throw erroDeBloqueio(ate);
  throw new ErroHttp(400, "dados_nao_conferem", FALHA_VERIFICACAO);
}

async function emitirToken(svc: SupabaseClient, pepper: string, cpfHash: string, colab: string, origem: string) {
  const token = gerarToken();
  const { error } = await svc.rpc("token_emitir", {
    p_cpf_hash: cpfHash, p_colaborador: colab, p_token_hash: await hashCodigo(token, pepper), p_finalidade_origem: origem,
  });
  if (error) throw error;
  return token;
}

// ------------------------------------------------------------------ públicas
async function verificarCodigo(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  const cpf = normalizarCpf(corpo.cpf);
  const matricula = texto(corpo, "matricula", 30);
  const codigo = texto(corpo, "codigo", 20);
  const limites = await limitesPublicos(req, pepper, cpf);
  await verificarBloqueio(svc, limites);
  if (!cpf) return await falharVerificacao(svc, req, limites, "cpf_invalido");

  const cpfHash = await hashCpf(cpf, pepper);
  const { data: colab } = await svc.rpc("acesso_conferir_matricula", { p_cpf_hash: cpfHash, p_matricula: matricula });
  const loc = await localizar(svc, cpfHash);
  if (!colab || !loc?.elegivel || loc.usuario_ativo === false) {
    return await falharVerificacao(svc, req, limites, "cadastro_nao_confere");
  }
  const { data: conferido } = await svc.rpc("codigo_conferir", {
    p_cpf_hash: cpfHash, p_canais: ["rh"], p_finalidades: ["primeiro_acesso", "redefinicao"],
    p_codigo_hash: await hashCodigo(codigo, pepper),
  });
  if (!Array.isArray(conferido) || conferido.length !== 1) return await falharVerificacao(svc, req, limites, "codigo_invalido");

  await limparFalhas(svc, limites.slice(1));
  const token = await emitirToken(svc, pepper, cpfHash, loc.colaborador_id, "rh");
  await registrarAcesso(svc, req, "primeiro_acesso_verificado", { usuario_id: loc.usuario_id, colaborador_id: loc.colaborador_id });
  return json(req, 200, { token, primeiro_nome: loc.primeiro_nome, possui_cadastro: !!loc.usuario_id });
}

async function smsEnviar(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  if (!smsHabilitado()) {
    throw new ErroHttp(503, "sms_indisponivel", "A recuperação por SMS não está disponível. Procure o RH para receber um código de acesso.");
  }
  const cpf = normalizarCpf(corpo.cpf);
  if (!cpf) throw new ErroHttp(400, "cpf_invalido", "CPF inválido.");
  const limites = await limitesPublicos(req, pepper, null);
  const limiteSms: Limite = { tipo: "sms_cpf", chave: await hmacHex(pepper, `sms:${cpf}`), max: 3, janela: "60 minutes", bloqueio: "60 minutes" };
  await verificarBloqueio(svc, [...limites, limiteSms]);
  await registrarFalha(svc, [limiteSms]); // conta envios (máx. 3/hora por CPF)

  const cpfHash = await hashCpf(cpf, pepper);
  const loc = await localizar(svc, cpfHash);
  if (loc?.usuario_id && loc.usuario_ativo && loc.elegivel && loc.telefone_validado && loc.telefone) {
    const otp = gerarOtp();
    await svc.rpc("codigo_emitir", {
      p_cpf_hash: cpfHash, p_colaborador: loc.colaborador_id, p_canal: "sms", p_finalidade: "recuperacao",
      p_codigo_hash: await hashCodigo(otp, pepper), p_validade: "10 minutes", p_telefone: loc.telefone,
    });
    await enviarSms(loc.telefone, `Portal A3P: seu codigo de recuperacao e ${otp}. Valido por 10 minutos. Nao compartilhe.`);
    await registrarAcesso(svc, req, "sms_enviado", { usuario_id: loc.usuario_id, detalhe: { finalidade: "recuperacao" } });
  }
  // Resposta idêntica em qualquer caso (não revela se o CPF tem cadastro/celular).
  return json(req, 200, {
    ok: true,
    mensagem: "Se este CPF tiver um celular confirmado no portal, você receberá um SMS com o código em instantes.",
  });
}

async function smsVerificar(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  const cpf = normalizarCpf(corpo.cpf);
  const codigo = texto(corpo, "codigo", 10);
  const limites = await limitesPublicos(req, pepper, cpf);
  await verificarBloqueio(svc, limites);
  if (!cpf) return await falharVerificacao(svc, req, limites, "cpf_invalido");
  const cpfHash = await hashCpf(cpf, pepper);
  const { data: conferido } = await svc.rpc("codigo_conferir", {
    p_cpf_hash: cpfHash, p_canais: ["sms"], p_finalidades: ["recuperacao"], p_codigo_hash: await hashCodigo(codigo, pepper),
  });
  const loc = await localizar(svc, cpfHash);
  if (!Array.isArray(conferido) || conferido.length !== 1 || !loc?.usuario_id || !loc.usuario_ativo || !loc.elegivel) {
    return await falharVerificacao(svc, req, limites, "sms_invalido");
  }
  await limparFalhas(svc, limites.slice(1));
  const token = await emitirToken(svc, pepper, cpfHash, loc.colaborador_id, "sms");
  await registrarAcesso(svc, req, "sms_verificado", { usuario_id: loc.usuario_id });
  return json(req, 200, { token, primeiro_nome: loc.primeiro_nome, possui_cadastro: true });
}

async function definirSenha(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  const cpf = normalizarCpf(corpo.cpf);
  const token = texto(corpo, "token", 100);
  const senha = typeof corpo.senha === "string" ? corpo.senha : "";
  const limites = await limitesPublicos(req, pepper, null);
  await verificarBloqueio(svc, limites);
  const expirado = new ErroHttp(400, "token_invalido", "O tempo para criar a senha terminou. Comece novamente.");
  if (!cpf) throw expirado;

  const tokenHash = await hashCodigo(token, pepper);
  const cpfHash = await hashCpf(cpf, pepper);
  const { data: tok } = await svc.rpc("token_consultar", { p_token_hash: tokenHash })
    .maybeSingle<{ cpf_hash: string; colaborador_id: string }>();
  if (!tok || tok.cpf_hash !== cpfHash) {
    await registrarFalha(svc, limites);
    throw expirado;
  }

  const { data: colab } = await svc.from("colaboradores").select("matricula").eq("id", tok.colaborador_id).single();
  const erros = validarSenha(senha, { cpf, matricula: colab?.matricula });
  if (erros.length) throw new ErroHttp(422, "senha_fraca", erros[0], { erros });

  const loc = await localizar(svc, cpfHash);
  if (!loc?.elegivel || loc.usuario_ativo === false) throw new ErroHttp(403, "acesso_bloqueado", "Seu acesso não está liberado. Procure o RH.");

  const { data: consumido } = await svc.rpc("token_consumir", { p_token_hash: tokenHash });
  if (consumido !== true) throw expirado;

  let usuarioId = loc.usuario_id;
  let email: string;
  const agora = new Date().toISOString();
  if (usuarioId) {
    const { data: u, error } = await svc.auth.admin.updateUserById(usuarioId, { password: senha });
    if (error || !u.user?.email) throw error ?? new Error("usuário sem identidade");
    email = u.user.email;
    await svc.from("usuarios").update({ senha_definida_em: agora }).eq("id", usuarioId);
    await registrarAcesso(svc, req, "senha_redefinida", { usuario_id: usuarioId, colaborador_id: loc.colaborador_id });
  } else {
    email = emailSintetico();
    const { data: criado, error } = await svc.auth.admin.createUser({
      email, password: senha, email_confirm: true, app_metadata: { origem: "portal-a3p" },
    });
    if (error || !criado.user) throw error ?? new Error("falha ao criar identidade");
    usuarioId = criado.user.id;
    const { error: erroUsuario } = await svc.from("usuarios").insert({
      id: usuarioId, cpf_hash: cpfHash, perfil: "colaborador", senha_definida_em: agora,
    });
    if (erroUsuario) {
      await svc.auth.admin.deleteUser(usuarioId); // não deixa identidade órfã
      if (erroUsuario.code === "23505") throw new ErroHttp(409, "ja_cadastrado", "Este CPF já concluiu o primeiro acesso. Use \"Entrar\".");
      throw erroUsuario;
    }
    await registrarAcesso(svc, req, "primeiro_acesso_concluido", { usuario_id: usuarioId, colaborador_id: loc.colaborador_id });
  }

  const { data: sessao, error } = await clientePublico().auth.signInWithPassword({ email, password: senha });
  if (error || !sessao.session) throw error ?? new Error("falha ao iniciar sessão");
  if (loc.usuario_id) await svc.auth.admin.signOut(sessao.session.access_token, "others"); // derruba sessões antigas
  await svc.from("usuarios").update({ ultimo_acesso_em: agora }).eq("id", usuarioId);
  const s = sessao.session;
  return json(req, 200, {
    sessao: { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at, expires_in: s.expires_in },
    primeiro_nome: loc.primeiro_nome,
  });
}

// ------------------------------------------------------------------ autenticadas
async function usuarioAtual(req: Request, svc: SupabaseClient) {
  const { usuario } = await clienteUsuario(req);
  const { data } = await svc.from("usuarios").select("id, cpf_hash, ativo").eq("id", usuario.id).single();
  if (!data?.ativo) throw new ErroHttp(403, "acesso_bloqueado", "Seu acesso está suspenso.");
  return { auth: usuario, perfil: data as { id: string; cpf_hash: string; ativo: boolean } };
}

async function telefoneEnviar(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  if (!smsHabilitado()) throw new ErroHttp(503, "sms_indisponivel", "A confirmação de celular por SMS ainda não está disponível.");
  const { perfil } = await usuarioAtual(req, svc);
  const telefone = normalizarTelefoneBR(texto(corpo, "telefone", 30));
  if (!telefone) throw new ErroHttp(400, "telefone_invalido", "Informe o celular com DDD, por exemplo (31) 99999-9999.");
  const limite: Limite = { tipo: "sms_cpf", chave: await hmacHex(pepper, `tel:${perfil.id}`), max: 3, janela: "60 minutes", bloqueio: "60 minutes" };
  await verificarBloqueio(svc, [limite]);
  await registrarFalha(svc, [limite]);
  const otp = gerarOtp();
  await svc.rpc("codigo_emitir", {
    p_cpf_hash: perfil.cpf_hash, p_colaborador: null, p_canal: "sms", p_finalidade: "validar_telefone",
    p_codigo_hash: await hashCodigo(otp, pepper), p_validade: "10 minutes", p_telefone: telefone,
  });
  await enviarSms(telefone, `Portal A3P: codigo para confirmar seu celular: ${otp}. Valido por 10 minutos.`);
  await registrarAcesso(svc, req, "sms_enviado", { usuario_id: perfil.id, detalhe: { finalidade: "validar_telefone" } });
  return json(req, 200, { ok: true, telefone: mascararTelefone(telefone) });
}

async function telefoneConfirmar(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  const { perfil } = await usuarioAtual(req, svc);
  const codigo = texto(corpo, "codigo", 10);
  const { data } = await svc.rpc("codigo_conferir", {
    p_cpf_hash: perfil.cpf_hash, p_canais: ["sms"], p_finalidades: ["validar_telefone"], p_codigo_hash: await hashCodigo(codigo, pepper),
  });
  const telefone = Array.isArray(data) && data.length === 1 ? (data[0] as { telefone: string }).telefone : null;
  if (!telefone) throw new ErroHttp(400, "codigo_invalido", "Código incorreto ou expirado.");
  await svc.from("usuarios").update({ telefone, telefone_validado_em: new Date().toISOString() }).eq("id", perfil.id);
  await registrarAcesso(svc, req, "telefone_validado", { usuario_id: perfil.id });
  return json(req, 200, { ok: true, telefone: mascararTelefone(telefone) });
}

async function alterarSenha(req: Request, corpo: Corpo, svc: SupabaseClient, pepper: string) {
  const { auth, perfil } = await usuarioAtual(req, svc);
  const atual = typeof corpo.senha_atual === "string" ? corpo.senha_atual : "";
  const nova = typeof corpo.nova_senha === "string" ? corpo.nova_senha : "";
  const limite: Limite = { tipo: "cpf", chave: await hmacHex(pepper, `troca:${perfil.id}`), max: 5, janela: "15 minutes", bloqueio: "15 minutes" };
  await verificarBloqueio(svc, [limite]);
  const { data: conferida, error } = await clientePublico().auth.signInWithPassword({ email: auth.email!, password: atual });
  if (error || !conferida.session) {
    const ate = await registrarFalha(svc, [limite]);
    if (ate) throw erroDeBloqueio(ate);
    throw new ErroHttp(400, "senha_atual", "A senha atual não confere.");
  }
  await svc.auth.admin.signOut(conferida.session.access_token, "local");
  const { data: colab } = await svc.rpc("vinculo_principal", { p_cpf_hash: perfil.cpf_hash });
  const { data: c } = await svc.from("colaboradores").select("matricula").eq("id", colab).maybeSingle();
  const erros = validarSenha(nova, { matricula: c?.matricula });
  if (nova === atual) erros.unshift("A nova senha precisa ser diferente da atual.");
  if (erros.length) throw new ErroHttp(422, "senha_fraca", erros[0], { erros });
  const { error: erroTroca } = await svc.auth.admin.updateUserById(perfil.id, { password: nova });
  if (erroTroca) throw erroTroca;
  await limparFalhas(svc, [limite]);
  await svc.from("usuarios").update({ senha_definida_em: new Date().toISOString() }).eq("id", perfil.id);
  const token = req.headers.get("authorization")!.slice(7);
  await svc.auth.admin.signOut(token, "others");
  await registrarAcesso(svc, req, "senha_alterada", { usuario_id: perfil.id });
  return json(req, 200, { ok: true });
}

/** Texto de apoio da tela de entrada, editável em Admin > Configurações (somente chaves públicas). */
async function mensagemLogin(svc: ReturnType<typeof clienteServico>): Promise<string | null> {
  const { data, error } = await svc.from("configuracoes").select("valor").eq("chave", "mensagem_login").eq("publica", true).maybeSingle();
  if (error || typeof data?.valor !== "string") return null;
  return data.valor.slice(0, 300);
}

// ------------------------------------------------------------------ roteador
servir(async (req) => {
  const corpo = await lerCorpo<Corpo>(req);
  const acao = corpo.acao;
  const svc = clienteServico();
  if (acao === "config") return json(req, 200, { sms_habilitado: smsHabilitado(), mensagem_login: await mensagemLogin(svc) });
  const pepper = env("CPF_PEPPER");
  switch (acao) {
    case "verificar-codigo": return await verificarCodigo(req, corpo, svc, pepper);
    case "sms-enviar": return await smsEnviar(req, corpo, svc, pepper);
    case "sms-verificar": return await smsVerificar(req, corpo, svc, pepper);
    case "definir-senha": return await definirSenha(req, corpo, svc, pepper);
    case "telefone-enviar": return await telefoneEnviar(req, corpo, svc, pepper);
    case "telefone-confirmar": return await telefoneConfirmar(req, corpo, svc, pepper);
    case "alterar-senha": return await alterarSenha(req, corpo, svc, pepper);
    default: throw new ErroHttp(400, "acao_invalida", "Ação inválida.");
  }
});
