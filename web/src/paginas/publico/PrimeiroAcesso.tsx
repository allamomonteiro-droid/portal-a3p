import { ArrowRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { LayoutPublico } from "../../componentes/layouts";
import { Alerta, Botao, Campo } from "../../componentes/ui";
import { chamarFuncao, mensagemErro } from "../../lib/api";
import { cpfValido, mascararCpfDigitado } from "../../lib/formatos";
import { CriarSenha } from "./CriarSenha";

function mascararCodigo(v: string) {
  const s = v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return s.length > 4 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}

/** Primeiro acesso e redefinição de senha com o código entregue pelo RH. */
export function PrimeiroAcesso() {
  const [params] = useSearchParams();
  const redefinir = params.get("modo") === "redefinir";
  const [cpf, setCpf] = useState("");
  const [matricula, setMatricula] = useState("");
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [verificado, setVerificado] = useState<{ token: string; primeiro_nome: string } | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!cpfValido(cpf)) return setErro("Confira o CPF: ele deve ter 11 números.");
    if (!matricula.trim()) return setErro("Informe sua matrícula.");
    if (codigo.replace("-", "").length !== 8) return setErro("O código tem 8 letras e números, como ABCD-2345.");
    setEnviando(true);
    try {
      const r = await chamarFuncao<{ token: string; primeiro_nome: string }>("acesso", { acao: "verificar-codigo", cpf, matricula, codigo });
      setVerificado(r);
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  if (verificado) {
    return <LayoutPublico><CriarSenha cpf={cpf} token={verificado.token} primeiroNome={verificado.primeiro_nome} /></LayoutPublico>;
  }

  return (
    <LayoutPublico>
      <form onSubmit={enviar} className="space-y-5" noValidate>
        <div>
          <h1 className="text-2xl font-bold text-marca-700">{redefinir ? "Criar nova senha" : "Primeiro acesso"}</h1>
          <p className="mt-1 text-suave">
            {redefinir ? "Use o código que o RH entregou para você." : "Você vai precisar do código de acesso entregue pelo RH. Não tem o código? Procure o RH da sua unidade."}
          </p>
        </div>
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        <Campo rotulo="CPF" inputMode="numeric" autoComplete="username" placeholder="000.000.000-00" value={cpf}
          onChange={(e) => setCpf(mascararCpfDigitado(e.target.value))} autoFocus />
        <Campo rotulo="Matrícula" inputMode="numeric" autoComplete="off" value={matricula} maxLength={30}
          onChange={(e) => setMatricula(e.target.value)} ajuda="Está no seu crachá ou em um contracheque antigo." />
        <Campo rotulo="Código do RH" autoComplete="one-time-code" autoCapitalize="characters" placeholder="ABCD-2345"
          value={codigo} onChange={(e) => setCodigo(mascararCodigo(e.target.value))} ajuda="Vale por poucos dias e só pode ser usado uma vez." />
        <Botao type="submit" grande largo icone={ArrowRight} carregando={enviando}>Continuar</Botao>
      </form>
      <p className="mt-6 text-center"><Link to="/entrar" className="inline-block min-h-11 py-2 font-semibold text-marca-700">Voltar para entrar</Link></p>
    </LayoutPublico>
  );
}
