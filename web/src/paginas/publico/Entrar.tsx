import { Eye, EyeOff, KeyRound, LogIn } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { LayoutPublico } from "../../componentes/layouts";
import { Alerta, Botao, BotaoLink, Campo } from "../../componentes/ui";
import { chamarFuncao, mensagemErro } from "../../lib/api";
import { cpfValido, mascararCpfDigitado } from "../../lib/formatos";
import { type SessaoBruta, useSessao } from "../../lib/sessao";
import { lembrarAparelho, supabaseConfigurado } from "../../lib/supabase";

export function Entrar() {
  const { sessao, perfil, entrar, avisoSaida, tem } = useSessao();
  const local = useLocation();
  const [cpf, setCpf] = useState("");
  const [senha, setSenha] = useState("");
  const [ver, setVer] = useState(false);
  const [lembrar, setLembrar] = useState(lembrarAparelho());
  const [erro, setErro] = useState<string | null>(null);
  const config = useQuery({
    queryKey: ["config-acesso"], enabled: supabaseConfigurado, staleTime: 5 * 60_000,
    queryFn: () => chamarFuncao<{ sms_habilitado: boolean; mensagem_login?: string | null }>("acesso", { acao: "config" }),
  });
  const [erroCpf, setErroCpf] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Sem destino pedido, quem é da equipe (RH/admin) começa no painel; o colaborador, no início.
  const destino = (local.state as { de?: string } | null)?.de ?? (tem("painel_rh") ? "/rh" : "/");

  if (sessao && perfil) return <Navigate to={destino} replace />;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!cpfValido(cpf)) return setErroCpf("Confira o CPF: ele deve ter 11 números.");
    if (!senha) return setErro("Digite sua senha.");
    setEnviando(true);
    try {
      const r = await chamarFuncao<{ sessao: SessaoBruta }>("auth-login", { cpf, senha });
      await entrar(r.sessao, lembrar);
      // O redirecionamento acontece na renderização acima, já com o perfil carregado.
      setEnviando(false);
    } catch (err) {
      setErro(mensagemErro(err));
      setSenha("");
      setEnviando(false);
    }
  }

  return (
    <LayoutPublico>
      <form onSubmit={enviar} className="space-y-5" noValidate>
        <div>
          <h1 className="text-2xl font-bold text-marca-700">Entrar</h1>
          <p className="mt-1 text-suave">{config.data?.mensagem_login || "Use seu CPF e a senha que você criou."}</p>
        </div>
        {!supabaseConfigurado ? (
          <Alerta tipo="aviso" titulo="Configuração pendente">Defina VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY (veja web/.env.example).</Alerta>
        ) : null}
        {avisoSaida ? <Alerta tipo="info">{avisoSaida}</Alerta> : null}
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        <Campo rotulo="CPF" inputMode="numeric" autoComplete="username" placeholder="000.000.000-00" value={cpf}
          onChange={(e) => { setCpf(mascararCpfDigitado(e.target.value)); setErroCpf(null); }} erro={erroCpf} autoFocus />
        <div>
          <Campo rotulo="Senha" type={ver ? "text" : "password"} autoComplete="current-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} maxLength={72} />
          <button type="button" onClick={() => setVer(!ver)} className="mt-1 flex min-h-11 items-center gap-2 font-semibold text-marca-700">
            {ver ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}{ver ? "Esconder senha" : "Mostrar senha"}
          </button>
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-marca-700" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} />
          <span>Manter conectado neste aparelho <span className="block text-sm text-suave">Não marque em celular ou computador compartilhado.</span></span>
        </label>
        <Botao type="submit" variante="destaque" grande largo icone={LogIn} carregando={enviando}>Entrar</Botao>
      </form>
      <div className="mt-6 space-y-3 border-t pt-6">
        <BotaoLink to="/primeiro-acesso" variante="secundario" grande largo icone={KeyRound}>Primeiro acesso</BotaoLink>
        <p className="text-center"><Link to="/recuperar" className="inline-block min-h-11 py-2 font-semibold text-marca-700 underline-offset-4 hover:underline">Esqueci minha senha</Link></p>
      </div>
    </LayoutPublico>
  );
}
