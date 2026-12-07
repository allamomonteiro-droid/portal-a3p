// Controle de acesso no frontend (defesa em profundidade: a autorização real é o RLS no banco).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ sessao: null as unknown, perfil: null as unknown }));

vi.mock("../lib/supabase", () => {
  // Cliente falso: qualquer encadeamento resolve com lista vazia.
  const resultado = { data: [], error: null, count: 0 };
  const cadeia: unknown = new Proxy(function () {}, {
    get: (_a, prop) => (prop === "then" ? (ok: (v: unknown) => void) => ok(resultado) : prop === "maybeSingle" || prop === "single" ? () => Promise.resolve({ data: null, error: null }) : cadeia),
    apply: () => cadeia,
  });
  return {
    supabase: { from: () => cadeia, rpc: () => cadeia, storage: { from: () => cadeia }, auth: { getSession: async () => ({ data: { session: null } }) } },
    supabaseConfigurado: true, lembrarAparelho: () => false, definirLembrarAparelho: () => {}, SUPABASE_URL: "http://x", SUPABASE_CHAVE_PUBLICA: "x",
  };
});
vi.mock("../lib/sessao", () => ({
  useSessao: () => ({
    carregando: false, sessao: estado.sessao, perfil: estado.perfil, avisoSaida: null,
    entrar: vi.fn(), sair: vi.fn(), recarregarPerfil: vi.fn(),
    tem: (p: string) => !!(estado.perfil as { permissoes?: string[] } | null)?.permissoes?.includes(p),
  }),
}));

import { Rotas } from "../App";

const RH = ["painel_rh", "colaboradores.ler", "colaboradores.gerenciar", "importacoes.gerenciar", "contracheques.publicar", "solicitacoes.ler", "solicitacoes.responder", "acessos.emitir_codigo", "relatorios.ler"];
function como(permissoes: string[] | null) {
  estado.sessao = permissoes ? { user: { id: "u1" }, access_token: "t" } : null;
  estado.perfil = permissoes ? {
    usuarioId: "u1", perfil: "x", permissoes, telefoneValidado: false,
    colaborador: { id: "c1", nome: "ANA TESTE", matricula: "1", cargo: null, unidade: null, situacao: "ativo", cpfMascarado: "***.000.000-**" },
  } : null;
}
function abrir(caminho: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[caminho]}><Rotas /></MemoryRouter></QueryClientProvider>);
}

describe("rotas protegidas", () => {
  beforeEach(() => como(null));

  it("visitante é levado ao login", async () => {
    abrir("/contracheques");
    expect(await screen.findByLabelText(/CPF/i)).toBeTruthy();
  });

  it("colaborador não entra na área do RH", async () => {
    como([]);
    abrir("/rh/importacoes");
    expect(await screen.findByRole("navigation", { name: "Navegação principal" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Menu do RH" })).toBeNull();
  });

  it("RH vê o menu sem os itens exclusivos do administrador", async () => {
    como(RH);
    abrir("/rh");
    const menu = await screen.findByRole("navigation", { name: "Menu do RH" });
    expect(menu.textContent).toContain("Importações");
    expect(menu.textContent).not.toContain("Auditoria");
    expect(menu.textContent).not.toContain("Usuários e perfis");
    expect(menu.textContent).not.toContain("Configurações");
  });

  it("RH não abre a auditoria pela URL", async () => {
    como(RH);
    abrir("/admin/auditoria");
    expect(await screen.findByRole("navigation", { name: "Navegação principal" })).toBeTruthy();
    expect(screen.queryByText("Registros imutáveis", { exact: false })).toBeNull();
  });

  it("administrador abre a auditoria", async () => {
    como([...RH, "usuarios.gerenciar", "auditoria.ler", "configuracoes.gerenciar"]);
    abrir("/admin/auditoria");
    expect(await screen.findByText("Registros imutáveis", { exact: false })).toBeTruthy();
  });

  it("RH não vê nem abre as configurações", async () => {
    como(RH);
    abrir("/admin/configuracoes");
    const nav = await screen.findByRole("navigation", { name: "Navegação principal" });
    expect(nav).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Leitura do PDF/ })).toBeNull();
  });

  it("administrador abre as configurações pelo menu e vê os envios de arquivo", async () => {
    como([...RH, "usuarios.gerenciar", "auditoria.ler", "configuracoes.gerenciar"]);
    abrir("/admin/configuracoes");
    const menu = await screen.findByRole("navigation", { name: "Menu do RH" });
    expect(menu.textContent).toContain("Configurações");
    expect(await screen.findByRole("tab", { name: /Leitura do PDF/ })).toBeTruthy();
    expect(screen.getByText("Planilha de colaboradores")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Enviar arquivo/ }).map((a) => a.getAttribute("href")))
      .toEqual(["/rh/importacoes/nova?tipo=cadastro", "/rh/importacoes/nova"]);
  });

  it("equipe vê o atalho para o painel no topo da área do colaborador; colaborador não", async () => {
    como([...RH, "configuracoes.gerenciar"]);
    abrir("/");
    expect((await screen.findByRole("link", { name: "Painel do RH" })).getAttribute("href")).toBe("/rh");
  });

  it("colaborador não vê o atalho do painel", async () => {
    como([]);
    abrir("/");
    await screen.findByRole("navigation", { name: "Navegação principal" });
    expect(screen.queryByRole("link", { name: /Painel do RH|Administração/ })).toBeNull();
  });

  it("menu separa a seção Administração para o administrador", async () => {
    como([...RH, "usuarios.gerenciar", "auditoria.ler", "configuracoes.gerenciar"]);
    abrir("/rh");
    const menu = await screen.findByRole("navigation", { name: "Menu do RH" });
    const textos = menu.textContent ?? "";
    expect(textos.indexOf("Administração")).toBeGreaterThan(textos.indexOf("Colaboradores"));
    expect(textos.indexOf("Configurações")).toBeGreaterThan(textos.indexOf("Administração"));
  });

  it("equipe já logada que abre o login vai para o painel", async () => {
    como(RH);
    abrir("/entrar");
    expect(await screen.findByRole("navigation", { name: "Menu do RH" })).toBeTruthy();
  });

  it("importação: competência em listas de mês/ano e recusa de arquivo que não é PDF", async () => {
    como(RH);
    const { container } = abrir("/rh/importacoes/nova");
    expect(await screen.findByLabelText("Mês")).toBeTruthy();
    expect(screen.getByLabelText("Ano")).toBeTruthy();
    const entrada = container.querySelector('input[type="file"]') as HTMLInputElement;
    const foto = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], "folha.pdf", { type: "" });
    fireEvent.change(entrada, { target: { files: [foto] } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar e processar/ }));
    expect(await screen.findByText(/Este arquivo não é um PDF/)).toBeTruthy();
  });

  it("rota inexistente mostra página amigável", async () => {
    abrir("/nao-existe");
    expect(await screen.findByText("Página não encontrada")).toBeTruthy();
  });
});
