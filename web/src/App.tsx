import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router";
import { LayoutColaborador, LayoutPublico, LayoutRH, RotaProtegida } from "./componentes/layouts";
import { Carregando } from "./componentes/ui";
import { Contracheques } from "./paginas/colaborador/Contracheques";
import { Inicio } from "./paginas/colaborador/Inicio";
import { MeusDados } from "./paginas/colaborador/MeusDados";
import { Notificacoes } from "./paginas/colaborador/Notificacoes";
import { NovaSolicitacao } from "./paginas/colaborador/NovaSolicitacao";
import { SolicitacaoDetalhe } from "./paginas/colaborador/SolicitacaoDetalhe";
import { Solicitacoes } from "./paginas/colaborador/Solicitacoes";
import { Entrar } from "./paginas/publico/Entrar";
import { PrimeiroAcesso } from "./paginas/publico/PrimeiroAcesso";
import { Recuperar } from "./paginas/publico/Recuperar";

// A área do RH é carregada sob demanda: o colaborador (maioria, no celular) não baixa esse código.
const rh = <T extends string>(nome: T, carregar: () => Promise<Record<T, React.ComponentType>>) =>
  lazy(async () => ({ default: (await carregar())[nome] }));
const Painel = rh("Painel", () => import("./paginas/rh/Painel"));
const SolicitacoesRH = rh("SolicitacoesRH", () => import("./paginas/rh/SolicitacoesRH"));
const SolicitacaoRH = rh("SolicitacaoRH", () => import("./paginas/rh/SolicitacaoRH"));
const Importacoes = rh("Importacoes", () => import("./paginas/rh/Importacoes"));
const NovaImportacao = rh("NovaImportacao", () => import("./paginas/rh/NovaImportacao"));
const ImportacaoDetalhe = rh("ImportacaoDetalhe", () => import("./paginas/rh/ImportacaoDetalhe"));
const Colaboradores = rh("Colaboradores", () => import("./paginas/rh/Colaboradores"));
const ColaboradorDetalhe = rh("ColaboradorDetalhe", () => import("./paginas/rh/ColaboradorDetalhe"));
const Usuarios = rh("Usuarios", () => import("./paginas/admin/Usuarios"));
const Auditoria = rh("Auditoria", () => import("./paginas/admin/Auditoria"));
const Configuracoes = rh("Configuracoes", () => import("./paginas/admin/Configuracoes"));

function NaoEncontrada() {
  return (
    <LayoutPublico>
      <h1 className="text-xl font-bold text-marca-700">Página não encontrada</h1>
      <p className="mt-2 text-suave">O endereço pode estar incorreto ou a página não existe mais.</p>
      <Link to="/" className="mt-5 inline-flex min-h-12 items-center font-semibold text-marca-700">Voltar ao início</Link>
    </LayoutPublico>
  );
}

const protegida = (el: React.ReactNode, permissao?: string) => <RotaProtegida permissao={permissao}>{el}</RotaProtegida>;

/** Cada tela nova abre no topo (o roteador não restaura a rolagem sozinho). */
function RolarAoTopo() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export function Rotas() {
  return (
    <Suspense fallback={<Carregando />}>
      <RolarAoTopo />
      <Routes>
        <Route path="/entrar" element={<Entrar />} />
        <Route path="/primeiro-acesso" element={<PrimeiroAcesso />} />
        <Route path="/recuperar" element={<Recuperar />} />

        <Route element={protegida(<LayoutColaborador />)}>
          <Route index element={<Inicio />} />
          <Route path="contracheques" element={<Contracheques />} />
          <Route path="solicitacoes" element={<Solicitacoes />} />
          <Route path="solicitacoes/nova" element={<NovaSolicitacao />} />
          <Route path="solicitacoes/:id" element={<SolicitacaoDetalhe />} />
          <Route path="notificacoes" element={<Notificacoes />} />
          <Route path="meus-dados" element={<MeusDados />} />
        </Route>

        <Route element={protegida(<LayoutRH />, "painel_rh")}>
          <Route path="rh" element={<Painel />} />
          <Route path="rh/solicitacoes" element={protegida(<SolicitacoesRH />, "solicitacoes.ler")} />
          <Route path="rh/solicitacoes/:id" element={protegida(<SolicitacaoRH />, "solicitacoes.ler")} />
          <Route path="rh/importacoes" element={protegida(<Importacoes />, "importacoes.gerenciar")} />
          <Route path="rh/importacoes/nova" element={protegida(<NovaImportacao />, "importacoes.gerenciar")} />
          <Route path="rh/importacoes/:id" element={protegida(<ImportacaoDetalhe />, "importacoes.gerenciar")} />
          <Route path="rh/colaboradores" element={protegida(<Colaboradores />, "colaboradores.ler")} />
          <Route path="rh/colaboradores/:id" element={protegida(<ColaboradorDetalhe />, "colaboradores.ler")} />
          <Route path="admin/usuarios" element={protegida(<Usuarios />, "usuarios.gerenciar")} />
          <Route path="admin/auditoria" element={protegida(<Auditoria />, "auditoria.ler")} />
          <Route path="admin/configuracoes" element={protegida(<Configuracoes />, "configuracoes.gerenciar")} />
          <Route path="admin" element={<Navigate to="/admin/usuarios" replace />} />
        </Route>

        <Route path="*" element={<NaoEncontrada />} />
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || undefined}>
      <Rotas />
    </BrowserRouter>
  );
}
