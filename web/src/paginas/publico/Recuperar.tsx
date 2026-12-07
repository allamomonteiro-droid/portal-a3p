import { useQuery } from "@tanstack/react-query";
import { MessageSquareText, UserRoundCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { LayoutPublico } from "../../componentes/layouts";
import { Alerta, Botao, BotaoLink, Campo, Carregando } from "../../componentes/ui";
import { chamarFuncao, mensagemErro } from "../../lib/api";
import { cpfValido, mascararCpfDigitado } from "../../lib/formatos";
import { CriarSenha } from "./CriarSenha";

export function Recuperar() {
  const config = useQuery({
    queryKey: ["config-acesso"],
    queryFn: () => chamarFuncao<{ sms_habilitado: boolean }>("acesso", { acao: "config" }),
    staleTime: 5 * 60_000,
  });
  const [etapa, setEtapa] = useState<"escolha" | "cpf" | "codigo">("escolha");
  const [cpf, setCpf] = useState("");
  const [codigo, setCodigo] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [verificado, setVerificado] = useState<{ token: string; primeiro_nome: string } | null>(null);

  async function pedirSms(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!cpfValido(cpf)) return setErro("Confira o CPF: ele deve ter 11 números.");
    setEnviando(true);
    try {
      const r = await chamarFuncao<{ mensagem: string }>("acesso", { acao: "sms-enviar", cpf });
      setAviso(r.mensagem);
      setEtapa("codigo");
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  async function conferir(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      setVerificado(await chamarFuncao("acesso", { acao: "sms-verificar", cpf, codigo }));
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  if (verificado) return <LayoutPublico><CriarSenha cpf={cpf} token={verificado.token} primeiroNome={verificado.primeiro_nome} /></LayoutPublico>;

  return (
    <LayoutPublico>
      <h1 className="text-2xl font-bold text-marca-700">Esqueci minha senha</h1>
      <div className="mt-5 space-y-5">
        {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
        {config.isLoading ? <Carregando /> : null}

        {etapa === "escolha" && !config.isLoading ? (
          <>
            {config.data?.sms_habilitado ? (
              <Botao grande largo icone={MessageSquareText} onClick={() => setEtapa("cpf")}>Receber código por SMS</Botao>
            ) : (
              <Alerta tipo="info">A recuperação por SMS ainda não está disponível. Peça um novo código de acesso ao RH da sua unidade.</Alerta>
            )}
            <BotaoLink to="/primeiro-acesso?modo=redefinir" variante="secundario" grande largo icone={UserRoundCheck}>Já tenho um código do RH</BotaoLink>
            <p className="text-sm text-suave">O SMS só funciona se você confirmou seu celular em “Meus dados”. Sem celular confirmado, o RH entrega um código para você criar uma nova senha.</p>
          </>
        ) : null}

        {etapa === "cpf" ? (
          <form onSubmit={pedirSms} className="space-y-5" noValidate>
            <Campo rotulo="CPF" inputMode="numeric" autoComplete="username" value={cpf} placeholder="000.000.000-00"
              onChange={(e) => setCpf(mascararCpfDigitado(e.target.value))} autoFocus />
            <Botao type="submit" grande largo carregando={enviando}>Enviar código</Botao>
          </form>
        ) : null}

        {etapa === "codigo" ? (
          <form onSubmit={conferir} className="space-y-5" noValidate>
            {aviso ? <Alerta tipo="info">{aviso}</Alerta> : null}
            <Campo rotulo="Código recebido por SMS" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} autoFocus />
            <Botao type="submit" grande largo carregando={enviando} disabled={codigo.length !== 6}>Confirmar código</Botao>
            <p className="text-sm text-suave">Não chegou? Aguarde alguns minutos ou peça um código ao RH.</p>
          </form>
        ) : null}
      </div>
      <p className="mt-6 text-center"><Link to="/entrar" className="inline-block min-h-11 py-2 font-semibold text-marca-700">Voltar para entrar</Link></p>
    </LayoutPublico>
  );
}
