import { Check, Eye, EyeOff, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { Alerta, Botao, Campo } from "../../componentes/ui";
import { chamarFuncao, ErroApi, mensagemErro } from "../../lib/api";
import { type SessaoBruta, useSessao } from "../../lib/sessao";

function regras(senha: string) {
  const seq = "01234567890123456789";
  const inv = seq.split("").reverse().join("");
  return [
    { ok: senha.length >= 6, texto: "Pelo menos 6 caracteres" },
    { ok: senha.length > 0 && !/^(.)\1+$/.test(senha), texto: "Sem repetir o mesmo número (ex.: 111111)" },
    { ok: senha.length > 0 && !(/^\d+$/.test(senha) && (seq.includes(senha) || inv.includes(senha))), texto: "Sem sequência (ex.: 123456)" },
  ];
}

export function CriarSenha({ cpf, token, primeiroNome }: { cpf: string; token: string; primeiroNome: string }) {
  const { entrar } = useSessao();
  const navegar = useNavigate();
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [ver, setVer] = useState(false);
  const [lembrar, setLembrar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const lista = regras(senha);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!lista.every((r) => r.ok)) return setErro("A senha ainda não atende às regras abaixo.");
    if (senha !== confirmacao) return setErro("As duas senhas precisam ser iguais.");
    setEnviando(true);
    try {
      const r = await chamarFuncao<{ sessao: SessaoBruta }>("acesso", { acao: "definir-senha", cpf, token, senha });
      await entrar(r.sessao, lembrar);
      navegar("/", { replace: true, state: { boasVindas: true } });
    } catch (err) {
      setErro(err instanceof ErroApi && err.codigo === "senha_fraca" ? err.message : mensagemErro(err));
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="space-y-5" noValidate>
      <div>
        <h1 className="text-2xl font-bold text-marca-700">Olá, {primeiroNome}!</h1>
        <p className="mt-1 text-suave">Agora crie a sua senha. Você vai usar ela, junto com o CPF, para entrar no portal.</p>
      </div>
      {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
      <Campo rotulo="Nova senha" type={ver ? "text" : "password"} autoComplete="new-password" value={senha}
        onChange={(e) => setSenha(e.target.value)} maxLength={72} autoFocus />
      <ul className="space-y-1 text-sm" aria-label="Regras da senha">
        {lista.map((r) => (
          <li key={r.texto} className={`flex items-center gap-2 ${r.ok ? "text-emerald-700" : "text-suave"}`}>
            {r.ok ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}{r.texto}
          </li>
        ))}
      </ul>
      <Campo rotulo="Repita a senha" type={ver ? "text" : "password"} autoComplete="new-password" value={confirmacao}
        onChange={(e) => setConfirmacao(e.target.value)} maxLength={72} />
      <button type="button" onClick={() => setVer(!ver)} className="flex min-h-11 items-center gap-2 font-semibold text-marca-700">
        {ver ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}{ver ? "Esconder senha" : "Mostrar senha"}
      </button>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 accent-marca-700" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} />
        Manter conectado neste aparelho
      </label>
      <Botao type="submit" grande largo carregando={enviando}>Criar senha e entrar</Botao>
    </form>
  );
}
