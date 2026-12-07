// POST /functions/v1/auth-login  { cpf, senha }
// Login por CPF + senha. A senha é verificada pelo Supabase Auth (bcrypt) usando
// uma identidade técnica (e-mail sintético) que o colaborador nunca vê.
// Proteções: bloqueio progressivo por CPF e por IP, mensagens genéricas,
// atraso mínimo em falhas (dificulta enumeração por tempo) e registro de eventos.
import { clientePublico, clienteServico } from "../_shared/clientes.ts";
import { hashCpf, hmacHex, normalizarCpf } from "../_shared/cpf.ts";
import { env } from "../_shared/env.ts";
import { ErroHttp, json, lerCorpo, servir } from "../_shared/http.ts";
import {
  chaveIp, erroDeBloqueio, type Limite, limparFalhas, registrarAcesso, registrarFalha, verificarBloqueio,
} from "../_shared/registro.ts";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

servir(async (req) => {
  const inicio = Date.now();
  const pepper = env("CPF_PEPPER");
  const corpo = await lerCorpo(req);
  const cpf = normalizarCpf(corpo.cpf);
  const senha = typeof corpo.senha === "string" ? corpo.senha : "";
  if (!senha || senha.length > 72) throw new ErroHttp(400, "campo_invalido", "Informe CPF e senha.");

  const svc = clienteServico();
  const limiteIp: Limite = { tipo: "ip", chave: await chaveIp(req, pepper), max: 30, janela: "15 minutes", bloqueio: "15 minutes" };
  const limiteCpf: Limite | null = cpf
    ? { tipo: "cpf", chave: await hmacHex(pepper, `login:${cpf}`), max: 5, janela: "15 minutes", bloqueio: "15 minutes" }
    : null;
  const limites = limiteCpf ? [limiteIp, limiteCpf] : [limiteIp];

  try {
    await verificarBloqueio(svc, limites);
  } catch (e) {
    await registrarAcesso(svc, req, "login_bloqueado", { sucesso: false });
    throw e;
  }

  const falhar = async (motivo: string, ids: { usuario_id?: string; colaborador_id?: string } = {}): Promise<never> => {
    const ate = await registrarFalha(svc, limites);
    await registrarAcesso(svc, req, "login_falha", { ...ids, sucesso: false, detalhe: { motivo } });
    await espera(Math.max(0, 400 - (Date.now() - inicio)) + Math.random() * 150);
    if (ate) throw erroDeBloqueio(ate);
    throw new ErroHttp(401, "credenciais", "CPF ou senha incorretos.");
  };

  if (!cpf) return await falhar("cpf_invalido");
  const cpfHash = await hashCpf(cpf, pepper);
  const { data: loc } = await svc.rpc("acesso_localizar", { p_cpf_hash: cpfHash }).maybeSingle<{
    colaborador_id: string; primeiro_nome: string; elegivel: boolean; usuario_id: string | null; usuario_ativo: boolean | null;
  }>();
  if (!loc?.usuario_id) return await falhar("sem_cadastro_ou_primeiro_acesso");

  const { data: authUser } = await svc.auth.admin.getUserById(loc.usuario_id);
  if (!authUser?.user?.email) return await falhar("identidade_ausente", { colaborador_id: loc.colaborador_id });

  const { data: sessao, error } = await clientePublico().auth.signInWithPassword({ email: authUser.user.email, password: senha });
  if (error || !sessao.session) {
    if (error?.code === "user_banned") {
      await registrarAcesso(svc, req, "login_falha", { usuario_id: loc.usuario_id, sucesso: false, detalhe: { motivo: "inativo" } });
      throw new ErroHttp(403, "acesso_bloqueado", "Seu acesso ao portal está suspenso. Procure o RH da sua unidade.");
    }
    return await falhar("senha_incorreta", { usuario_id: loc.usuario_id, colaborador_id: loc.colaborador_id });
  }

  // Senha correta, mas acesso não permitido: encerra a sessão recém-criada.
  if (!loc.usuario_ativo || !loc.elegivel) {
    await svc.auth.admin.signOut(sessao.session.access_token, "global");
    await registrarAcesso(svc, req, "login_falha", {
      usuario_id: loc.usuario_id, sucesso: false, detalhe: { motivo: loc.usuario_ativo ? "desligado_fora_do_prazo" : "inativo" },
    });
    throw new ErroHttp(403, "acesso_bloqueado", loc.usuario_ativo
      ? "O prazo de acesso após o desligamento terminou. Para documentos, procure o RH."
      : "Seu acesso ao portal está suspenso. Procure o RH da sua unidade.");
  }

  await limparFalhas(svc, limiteCpf ? [limiteCpf] : []);
  await svc.from("usuarios").update({ ultimo_acesso_em: new Date().toISOString() }).eq("id", loc.usuario_id);
  await registrarAcesso(svc, req, "login_sucesso", { usuario_id: loc.usuario_id, colaborador_id: loc.colaborador_id });

  const s = sessao.session;
  return json(req, 200, {
    sessao: { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at, expires_in: s.expires_in },
    primeiro_nome: loc.primeiro_nome,
  });
});
