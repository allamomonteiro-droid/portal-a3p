import { useQuery } from "@tanstack/react-query";
import { Search, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Alerta, Botao, Carregando, EstadoVazio, Modal, Selecao, Selo, TituloPagina } from "../../componentes/ui";
import { mensagemErro } from "../../lib/api";
import { dataHora } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";

interface Usuario {
  usuario_id: string; colaborador_id: string; nome: string; matricula: string; perfil: string; ativo: boolean;
  ultimo_acesso_em: string | null; telefone_validado: boolean;
}
const PERFIS: Record<string, { rotulo: string; descricao: string; cor: string }> = {
  colaborador: { rotulo: "Colaborador", descricao: "Vê apenas os próprios documentos e solicitações.", cor: "bg-slate-100 text-slate-800" },
  rh: { rotulo: "RH", descricao: "Importa e publica contracheques, atende solicitações e gerencia colaboradores.", cor: "bg-blue-100 text-blue-900" },
  admin: { rotulo: "Administrador", descricao: "Tudo do RH, mais perfis de usuários, auditoria e configurações.", cor: "bg-purple-100 text-purple-900" },
};

export function Usuarios() {
  const { perfil: eu } = useSessao();
  const [termo, setTermo] = useState("");
  const [busca, setBusca] = useState("");
  const [somenteEquipe, setSomenteEquipe] = useState(true);
  const [alterando, setAlterando] = useState<Usuario | null>(null);
  const [novoPerfil, setNovoPerfil] = useState("colaborador");
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setBusca(termo.trim()), 350); return () => window.clearTimeout(t); }, [termo]);

  const lista = useQuery({
    queryKey: ["usuarios", busca],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("listar_usuarios", { p_busca: busca || null });
      if (error) throw error;
      return data as Usuario[];
    },
  });
  const linhas = (lista.data ?? []).filter((u) => !somenteEquipe || busca || u.perfil !== "colaborador");

  async function salvar() {
    if (!alterando) return;
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc("admin_definir_perfil", { p_usuario: alterando.usuario_id, p_perfil: novoPerfil });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    setSucesso(`Perfil de ${alterando.nome} alterado para ${PERFIS[novoPerfil].rotulo}. Vale a partir da próxima ação do usuário.`);
    setAlterando(null);
    lista.refetch();
  }

  return (
    <div className="space-y-5">
      <TituloPagina titulo="Usuários e perfis" subtitulo="Defina quem faz parte da equipe de Gente e Gestão." />
      {sucesso ? <Alerta tipo="sucesso">{sucesso}</Alerta> : null}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1">
          <label htmlFor="busca-u" className="mb-1.5 block font-semibold">Buscar usuário</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-suave" aria-hidden />
            <input id="busca-u" value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Nome ou matrícula"
              className="block min-h-12 w-full rounded-cartao border-2 border-borda-campo bg-white pr-3 pl-10 outline-none focus:border-marca-500" />
          </div>
        </div>
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" className="size-5 accent-marca-700" checked={somenteEquipe} onChange={(e) => setSomenteEquipe(e.target.checked)} />
          Mostrar só RH e administradores
        </label>
      </div>
      <p className="text-sm text-suave">Para dar acesso de RH a alguém, a pessoa precisa primeiro ativar o próprio acesso como colaborador. Depois, busque o nome aqui.</p>

      {lista.isLoading ? <Carregando /> : lista.isError ? <Alerta tipo="erro">{mensagemErro(lista.error)}</Alerta> : linhas.length === 0 ? (
        <EstadoVazio icone={ShieldCheck} titulo="Nenhum usuário encontrado" />
      ) : (
        <div className="overflow-x-auto rounded-cartao bg-white shadow-cartao">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b bg-marca-50 text-suave"><tr><th className="p-3">Nome</th><th className="p-3">Perfil</th><th className="p-3">Situação</th><th className="p-3">Último acesso</th><th className="p-3" /></tr></thead>
            <tbody>{linhas.map((u) => (
              <tr key={u.usuario_id} className="border-b last:border-0">
                <td className="p-3"><Link to={`/rh/colaboradores/${u.colaborador_id}`} className="font-semibold text-marca-700 hover:underline">{u.nome}</Link><p className="text-suave">Matrícula {u.matricula}</p></td>
                <td className="p-3"><Selo texto={PERFIS[u.perfil]?.rotulo ?? u.perfil} cor={PERFIS[u.perfil]?.cor ?? ""} /></td>
                <td className="p-3">{u.ativo ? "Ativo" : <span className="text-red-800">Desativado</span>}</td>
                <td className="p-3">{dataHora(u.ultimo_acesso_em)}</td>
                <td className="p-3 text-right">
                  {u.usuario_id === eu?.usuarioId ? <span className="text-xs text-suave">você</span>
                    : <Botao variante="secundario" onClick={() => { setAlterando(u); setNovoPerfil(u.perfil); setErro(null); setSucesso(null); }}>Alterar perfil</Botao>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <Modal aberto={!!alterando} aoFechar={() => setAlterando(null)} titulo={`Perfil de ${alterando?.nome ?? ""}`}>
        <div className="space-y-4">
          <Selecao rotulo="Perfil" value={novoPerfil} onChange={(e) => setNovoPerfil(e.target.value)}>
            {Object.entries(PERFIS).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
          </Selecao>
          <p className="text-sm text-suave">{PERFIS[novoPerfil].descricao}</p>
          {novoPerfil !== "colaborador" ? <Alerta tipo="aviso">Este perfil dá acesso a dados pessoais e contracheques de todos os colaboradores. Conceda apenas a quem precisa (LGPD: necessidade).</Alerta> : null}
          {erro ? <Alerta tipo="erro">{erro}</Alerta> : null}
          <div className="flex justify-end gap-2">
            <Botao variante="fantasma" onClick={() => setAlterando(null)}>Cancelar</Botao>
            <Botao carregando={salvando} disabled={novoPerfil === alterando?.perfil} onClick={salvar}>Salvar</Botao>
          </div>
        </div>
      </Modal>
    </div>
  );
}
