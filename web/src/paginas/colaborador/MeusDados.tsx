import { useQuery } from "@tanstack/react-query";
import { KeyRound, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { Alerta, Botao, Campo, Cartao, TituloPagina } from "../../componentes/ui";
import { chamarFuncao, ErroApi, mensagemErro } from "../../lib/api";
import { dataHora } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

const EVENTOS: Record<string, string> = {
  login_sucesso: "Entrada no portal", login_falha: "Tentativa de entrada recusada", login_bloqueado: "Entrada bloqueada temporariamente",
  primeiro_acesso_concluido: "Primeiro acesso", senha_redefinida: "Senha redefinida", senha_alterada: "Senha alterada",
  contracheque_visualizado: "Contracheque visualizado", contracheque_baixado: "Contracheque baixado", telefone_validado: "Celular confirmado",
  sms_enviado: "Código SMS enviado", sms_verificado: "Código SMS confirmado",
};

function Linha({ rotulo, valor }: { rotulo: string; valor: string | null | undefined }) {
  return (
    <div className="flex justify-between gap-4 border-b border-marca-200 py-2.5 last:border-0">
      <dt className="text-suave">{rotulo}</dt><dd className="text-right font-semibold">{valor || "—"}</dd>
    </div>
  );
}

function Celular() {
  const { perfil, recarregarPerfil } = useSessao();
  const config = useQuery({ queryKey: ["config-acesso"], queryFn: () => chamarFuncao<{ sms_habilitado: boolean }>("acesso", { acao: "config" }) });
  const [telefone, setTelefone] = useState("");
  const [codigo, setCodigo] = useState("");
  const [etapa, setEtapa] = useState<"numero" | "codigo">("numero");
  const [msg, setMsg] = useState<{ tipo: "erro" | "sucesso" | "info"; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!config.data?.sms_habilitado) {
    return <p className="text-suave">A confirmação de celular por SMS ainda não está disponível. Para recuperar a senha, o RH entrega um código de acesso.</p>;
  }
  async function enviarNumero(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setMsg(null);
    try {
      const r = await chamarFuncao<{ telefone: string }>("acesso", { acao: "telefone-enviar", telefone }, true);
      setMsg({ tipo: "info", texto: `Enviamos um código para ${r.telefone}.` });
      setEtapa("codigo");
    } catch (err) { setMsg({ tipo: "erro", texto: mensagemErro(err) }); } finally { setEnviando(false); }
  }
  async function confirmar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    try {
      await chamarFuncao("acesso", { acao: "telefone-confirmar", codigo }, true);
      setMsg({ tipo: "sucesso", texto: "Celular confirmado! Agora você pode recuperar a senha por SMS." });
      setEtapa("numero");
      setTelefone("");
      setCodigo("");
      await recarregarPerfil();
    } catch (err) { setMsg({ tipo: "erro", texto: mensagemErro(err) }); } finally { setEnviando(false); }
  }
  return (
    <div className="space-y-4">
      <p className="text-suave">{perfil?.telefoneValidado ? "Seu celular está confirmado. Para trocar, informe o novo número." : "Confirme seu celular para recuperar a senha sozinho."}</p>
      {msg ? <Alerta tipo={msg.tipo}>{msg.texto}</Alerta> : null}
      {etapa === "numero" ? (
        <form onSubmit={enviarNumero} className="space-y-3">
          <Campo rotulo="Celular com DDD" inputMode="tel" autoComplete="tel" placeholder="(31) 99999-9999" value={telefone} onChange={(e) => setTelefone(e.target.value)} />
          <Botao type="submit" largo carregando={enviando}>Enviar código</Botao>
        </form>
      ) : (
        <form onSubmit={confirmar} className="space-y-3">
          <Campo rotulo="Código recebido" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} />
          <Botao type="submit" largo carregando={enviando} disabled={codigo.length !== 6}>Confirmar</Botao>
        </form>
      )}
    </div>
  );
}

function AlterarSenha() {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirma, setConfirma] = useState("");
  const [msg, setMsg] = useState<{ tipo: "erro" | "sucesso"; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (nova !== confirma) return setMsg({ tipo: "erro", texto: "As duas senhas novas precisam ser iguais." });
    setEnviando(true);
    setMsg(null);
    try {
      await chamarFuncao("acesso", { acao: "alterar-senha", senha_atual: atual, nova_senha: nova }, true);
      setMsg({ tipo: "sucesso", texto: "Senha alterada. Outros aparelhos conectados foram desconectados." });
      setAtual(""); setNova(""); setConfirma("");
    } catch (err) {
      setMsg({ tipo: "erro", texto: err instanceof ErroApi ? err.message : mensagemErro(err) });
    } finally { setEnviando(false); }
  }
  return (
    <form onSubmit={enviar} className="space-y-3">
      {msg ? <Alerta tipo={msg.tipo}>{msg.texto}</Alerta> : null}
      <Campo rotulo="Senha atual" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} maxLength={72} />
      <Campo rotulo="Nova senha" type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} maxLength={72}
        ajuda="Pelo menos 6 caracteres, sem sequências (123456) nem repetições." />
      <Campo rotulo="Repita a nova senha" type="password" autoComplete="new-password" value={confirma} onChange={(e) => setConfirma(e.target.value)} maxLength={72} />
      <Botao type="submit" largo icone={KeyRound} carregando={enviando}>Alterar senha</Botao>
    </form>
  );
}

export function MeusDados() {
  const { perfil, sair } = useSessao();
  const c = perfil?.colaborador;
  const acessos = useQuery({
    queryKey: ["meus-acessos"],
    queryFn: async () => {
      const { data } = await supabase.from("historico_acessos").select("id, evento, sucesso, ocorrido_em")
        .eq("usuario_id", perfil!.usuarioId).order("ocorrido_em", { ascending: false }).limit(10);
      return data ?? [];
    },
    enabled: !!perfil,
  });

  return (
    <div className="space-y-5">
      <TituloPagina titulo="Meus dados" />
      <Cartao>
        <dl>
          <Linha rotulo="Nome" valor={c?.nome} />
          <Linha rotulo="Matrícula" valor={c?.matricula} />
          <Linha rotulo="CPF" valor={c?.cpfMascarado} />
          <Linha rotulo="Cargo" valor={c?.cargo} />
          <Linha rotulo="Unidade" valor={c?.unidade} />
        </dl>
        <p className="mt-3 text-sm text-suave">Algum dado errado? <Link className="font-semibold text-marca-700 underline" to="/solicitacoes/nova">Abra uma solicitação</Link> em Departamento Pessoal → Dados cadastrais.</p>
      </Cartao>
      <Cartao>
        <h2 id="celular" className="mb-3 flex items-center gap-2 text-lg font-bold text-marca-700"><Smartphone className="size-5" />Celular</h2>
        <Celular />
      </Cartao>
      <Cartao>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-marca-700"><KeyRound className="size-5" />Alterar senha</h2>
        <AlterarSenha />
      </Cartao>
      <Cartao>
        <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-marca-700"><ShieldCheck className="size-5" />Seus acessos recentes</h2>
        <p className="mb-3 text-sm text-suave">Não reconhece algum acesso? Troque sua senha e avise o RH.</p>
        <ul className="divide-y divide-marca-200 text-sm">
          {(acessos.data ?? []).map((a) => (
            <li key={a.id} className="flex justify-between gap-3 py-2">
              <span className={a.sucesso ? "" : "text-red-700"}>{EVENTOS[a.evento] ?? a.evento}</span>
              <span className="text-suave">{dataHora(a.ocorrido_em)}</span>
            </li>
          ))}
        </ul>
      </Cartao>
      <Cartao>
        <h2 className="mb-2 text-lg font-bold text-marca-700">Privacidade</h2>
        <p className="text-sm text-suave">
          A A3P usa seus dados apenas para disponibilizar seus documentos de trabalho e atender suas solicitações (LGPD, art. 7º, II e V).
          Seu CPF é armazenado de forma cifrada e só você e a equipe de Gente e Gestão autorizada acessam seus documentos.
          Para exercer seus direitos de titular, abra uma solicitação em Departamento Pessoal → Dados cadastrais.
        </p>
      </Cartao>
      <Botao variante="secundario" grande largo icone={LogOut} onClick={() => sair()}>Sair do portal</Botao>
    </div>
  );
}
