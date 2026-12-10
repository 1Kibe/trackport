import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Health, Library, LibrarySong, LibraryStats } from "../types";
import { takeLibraryTab } from "./libraryFilter";
import { HELP_URL, openPalette, openSideItem, Sidebar } from "./Sidebar";
import source from "./Sidebar.tsx?raw";

const fake = vi.hoisted(() => ({ lib: {} as Record<string, unknown>, waiting: 0 }));
vi.mock("../library", () => ({ FAVORITES: "__favoritas__", useLibrary: () => fake.lib }));
const device = vi.hoisted(() => ({ android: false }));
vi.mock("../android", async (original) => ({
  ...(await original<object>()),
  get ANDROID() {
    return device.android;
  },
}));
vi.mock("../review/context", () => ({ useReview: () => ({ total: fake.waiting }) }));

const song = (id: string): LibrarySong => ({ id, file: `${id}.mp3`, title: id, artist: "", album: "", duration: 100, size: 1024 * 1024, added: 0, has_cover: true });
const SONGS = ["aaaa1", "bbbb2", "cccc3", "dddd4", "eeee5"].map(song);

function library(data: Partial<Library> | null, stats: LibraryStats | null = null) {
  fake.lib = {
    data: data && { root: "", all_songs_dir: "", songs: SONGS, playlists: [], favorites: [], ...data },
    byId: new Map(SONGS.map((s) => [s.id, s])),
    stats,
    open: null,
    setOpen: () => {},
    reloadStats: async () => {},
  };
}

const playlist = (name: string, songs: string[]) => ({ name, songs, source: null, failed: [] }) as unknown as Library["playlists"][number];

beforeEach(() => library({ playlists: [playlist("Noites de Galeria", SONGS.map((s) => s.id))], favorites: ["aaaa1"] }));
afterEach(() => {
  device.android = false;
  fake.waiting = 0;
  takeLibraryTab();
  vi.unstubAllGlobals();
});

const OK: Health = { status: "ok", version: "1", local: true, dependencies: { ffmpeg: true, js_runtime: "deno" } };
const NO_FFMPEG: Health = { ...OK, dependencies: { ffmpeg: false, js_runtime: "deno" } };

const props = {
  view: "inicio" as const,
  onNavigate: () => {},
  activeCount: 0,
  download: null,
  narrow: false,
  health: OK,
  theme: "dark" as const,
  onToggleTheme: () => {},
  mode: "full" as const,
  onToggleCompact: () => {},
  onHide: () => {},
  toggleRef: { current: null },
};
const render = (over: Partial<React.ComponentProps<typeof Sidebar>> = {}) => renderToStaticMarkup(<Sidebar {...props} {...over} />);

/** O primeiro trecho do HTML que casa com o padrão. */
const piece = (html: string, pattern: RegExp): string | undefined => html.match(pattern)?.[0];
const nav = (html: string) => piece(html, /<nav[^]*?<\/nav>/)!;
const foot = (html: string) => html.slice(html.indexOf('class="sidebar-foot"'));
const warning = (html: string) => piece(html, /<a [^>]*class="side-warn"[^]*?<\/a>/);

describe("barra lateral: busca, navegação e rodapé", () => {
  it("a busca mostra o Ctrl K; no Android não há teclado", () => {
    expect(render()).toContain("Ctrl K");
    device.android = true;
    expect(render()).not.toContain("Ctrl K");
  });

  it("botão de busca com o atalho escrito", () => {
    expect(render()).toMatch(/<button [^>]*class="side-search"[^]*?Buscar[^]*?<kbd class="kbd">Ctrl K<\/kbd><\/button>/);
  });

  it("a busca só avisa que é para abrir a paleta", () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const seen: string[] = [];
    target.addEventListener("tp:open-palette", (e) => seen.push(e.type));
    openPalette();
    expect(seen).toEqual(["tp:open-palette"]);
  });

  it("Ajuda e o tema no rodapé, e Ajuda fora da navegação", () => {
    const html = render();
    expect(nav(html)).not.toContain("Ajuda");
    expect(foot(html)).toContain("Ajuda");
    expect(foot(html)).toContain("theme-toggle");
    expect(foot(html)).toContain(`href="${HELP_URL}"`);
  });

  it("durante um download, o anel e quantas já foram", () => {
    const html = nav(render({ activeCount: 1, download: { done: 12, total: 40 } }));
    expect(html).toContain("<b>12/40</b>");
    expect(html).toContain("--p:30%");
    expect(html).toContain("12 de 40 baixadas");
    expect(html).not.toContain('class="badge num"');
  });

  it("lendo a lista (sem total ainda), fica o número de downloads ativos", () => {
    const html = nav(render({ activeCount: 1 }));
    expect(html).toContain('class="badge num"');
    expect(html).not.toContain("nav-ring");
  });

  it("o selo de quem espera escolha continua durante o download", () => {
    fake.waiting = 3;
    const html = nav(render({ activeCount: 1, download: { done: 1, total: 2 } }));
    expect(html).toContain("badge-wait");
    expect(html).toContain("<b>1/2</b>");
  });

  it("sem ffmpeg, o aviso leva à ajuda de instalação", () => {
    const warn = warning(render({ health: NO_FFMPEG }));
    expect(warn).toContain(`href="${HELP_URL}"`);
    expect(warn).toContain("ffmpeg não encontrado");
    expect(warn).toContain("Ver como instalar");
    expect(warning(render())).toBeUndefined();
  });

  it("compacta: busca, navegação, Ajuda e tema com título e nome", () => {
    const html = render({ mode: "compact", health: NO_FFMPEG, activeCount: 1, download: { done: 12, total: 40 } });
    expect(html).toMatch(/<button [^>]*class="side-search" aria-label="Buscar" title="Buscar"/);
    expect(html).toContain('title="Início"');
    expect(html).toContain('aria-label="Downloads, 12 de 40 baixadas"');
    expect(html).toContain('title="Ajuda"');
    expect(html).toContain('aria-label="Ajuda (abre em outra aba)"');
    expect(html).toContain('aria-label="Mudar para o tema claro" title="Mudar para o tema claro"');
    expect(html).toContain('aria-label="Expandir o menu"');
  });

  it("compacta: o aviso de dependência fica como ícone, com a mensagem no título e no nome", () => {
    const warn = warning(render({ mode: "compact", health: NO_FFMPEG }));
    expect(warn).toContain(`href="${HELP_URL}"`);
    expect(warn).toContain('aria-label="ffmpeg não encontrado. Ver como instalar"');
    expect(warn).toContain('title="ffmpeg não encontrado. Ver como instalar"');
    expect(warn).toContain("<svg");
    expect(warn).not.toContain("<span");
    const noJs: Health = { ...OK, dependencies: { ffmpeg: true, js_runtime: null } };
    expect(warning(render({ mode: "compact", narrow: true, health: noJs }))).toContain('aria-label="Instale Deno ou Node.js 20+. Ver como instalar"');
    expect(warning(render({ mode: "compact" }))).toBeUndefined();
  });

  it("na janela larga tem os botões de recolher e esconder; na estreita, não", () => {
    expect(render()).toContain('aria-label="Recolher o menu para só ícones"');
    expect(render()).toContain('aria-label="Esconder o menu"');
    const narrow = render({ mode: "compact", narrow: true });
    expect(narrow).not.toContain("Recolher o menu");
    expect(narrow).not.toContain("Expandir o menu");
    expect(narrow).not.toContain("Esconder o menu");
  });
});

describe("barra lateral: playlists", () => {
  const list = (html: string) => piece(html, /<section class="side-playlists"[^]*?<\/section>/)!;

  it("o + (baixar uma playlist) fica na seção Playlists", () => {
    expect(list(render())).toMatch(/<button [^>]*aria-label="Baixar uma playlist"/);
  });

  it("Favoritas com coração e a playlist com mosaico de 4 capas, quantidade e tamanho", () => {
    const html = list(render());
    expect(html).toContain("side-art-fav");
    expect(html.match(/shelf-cover-tile/g)).toHaveLength(4);
    expect(html).toContain("1 música · 1 MB");
    expect(html).toContain("5 músicas · 5 MB");
    expect(html).toContain('title="Noites de Galeria"');
  });

  it("sem favoritas nem playlists, mostra só Favoritas com 0 músicas", () => {
    library({});
    const html = list(render());
    expect(html).toContain("Favoritas");
    expect(html).toContain("0 músicas");
    expect(html.match(/class="side-playlist"/g)).toHaveLength(1);
    expect(html).not.toContain("shelf-cover-tile");
  });

  it("playlist vazia ganha um quadrinho, não um mosaico vazio", () => {
    library({ playlists: [playlist("Vazia", [])] });
    const html = list(render());
    expect(html).toContain("side-art side-art-one");
    expect(html.match(/shelf-cover-tile/g)).toHaveLength(1);
  });

  it("antes de ler a biblioteca não quebra, e o + já está lá", () => {
    library(null);
    expect(render()).toContain('aria-label="Baixar uma playlist"');
  });

  it("Recentes e Mais tocadas só quando há dados de músicas que existem", () => {
    expect(list(render())).not.toContain("Recentes");
    library({}, { recent: ["sumiu"], top: [{ id: "sumiu", count: 2 }] });
    expect(list(render())).not.toContain("Tocadas há pouco");
    library({}, { recent: ["aaaa1"], top: [{ id: "bbbb2", count: 2 }] });
    const html = list(render());
    expect(html).toContain("Tocadas há pouco");
    expect(html).toContain("Mais ouvidas");
  });

  it("as estatísticas são pedidas quando a lateral nasce", () => {
    expect(source).toMatch(/useEffect\(\(\) => \{\s*void reloadStats\(\);\s*\}, \[reloadStats\]\)/);
  });

  it("playlist e Favoritas abrem a playlist na Biblioteca", () => {
    const setOpen = vi.fn();
    const go = vi.fn();
    openSideItem({ open: "Noites de Galeria" }, setOpen, go);
    expect(setOpen).toHaveBeenCalledWith("Noites de Galeria");
    expect(go).toHaveBeenCalledWith("biblioteca");
    expect(takeLibraryTab()).toBeNull();
  });

  it("Recentes e Mais tocadas fecham a playlist e pedem o filtro", () => {
    const setOpen = vi.fn();
    const go = vi.fn();
    openSideItem({ tab: "recentes" }, setOpen, go);
    expect(setOpen).toHaveBeenCalledWith(null);
    expect(go).toHaveBeenCalledWith("biblioteca");
    expect(takeLibraryTab()).toBe("recentes");
  });
});
