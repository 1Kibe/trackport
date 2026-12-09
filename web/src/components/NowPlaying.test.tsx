import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibrarySong } from "../types";
import source from "./NowPlaying.tsx?raw";
import { renderPhone } from "./phoneTest";

// Fechar o player (o X da barra) chama p.close(), que zera a música atual. A tela Tocando agora ainda
// fica na tela durante a animação de saída, e o Info dela lia p.current!.title: com current nulo,
// dava TypeError e, sem ErrorBoundary, a tela inteira ficava em branco.

const state = vi.hoisted(() => {
  const noop = () => undefined;
  return {
    current: null as unknown,
    queue: [] as unknown[],
    index: -1,
    playing: false,
    shuffle: false,
    repeat: "off",
    error: null as string | null,
    toggleShuffle: noop,
    prev: noop,
    toggle: noop,
    next: noop,
    cycleRepeat: noop,
  };
});

vi.mock("../player", () => ({
  usePlayer: () => state,
  usePlayerTime: () => ({ time: 0, duration: 0 }),
  coverUrl: (id: string) => `/api/library/cover/${id}`,
}));
// o que o Info desenha por dentro não importa aqui (e puxaria a janela e o armazenamento do navegador)
vi.mock("./PlayerBar", () => ({ Progress: () => null }));
vi.mock("./LyricsView", () => ({
  LyricsView: () => null,
  useLyrics: () => ({ status: "none", message: "" }),
  activeLine: () => -1,
}));
vi.mock("./QueuePanel", () => ({ QueuePanel: () => null, SleepMenu: () => null }));
vi.mock("../library", () => ({ useLibrary: () => ({ favorites: new Set<string>() }) }));
vi.mock("../review/context", () => ({ useReview: () => ({}) }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));

const { Info, NowPlayingBody } = await import("./NowPlaying");

const song = {
  id: "96f323dd4b58f522",
  file: "Artista Exemplo - Faixa Exemplo Um.mp3",
  title: "Faixa Exemplo Um",
  artist: "Artista Exemplo",
  album: "Playlist Exemplo",
  has_cover: false,
  duration: 199,
  size: 6_094_375,
} as unknown as LibrarySong;

describe("Info (Tocando agora)", () => {
  it("com a música tocando, mostra título, artista e álbum", () => {
    state.current = song;
    state.queue = [song];
    state.index = 0;
    const html = renderToStaticMarkup(<Info song={song} lyrics={false} />);
    expect(html).toContain("Faixa Exemplo Um");
    expect(html).toContain("Artista Exemplo");
    expect(html).toContain("Playlist Exemplo");
  });

  it("depois de fechar o player pela barra (current nulo), ainda desenha a música que saiu, sem erro", () => {
    state.current = null;
    state.queue = [];
    state.index = -1;
    let html = "";
    expect(() => {
      html = renderToStaticMarkup(<Info song={song} lyrics={false} />);
    }).not.toThrow();
    expect(html).toContain("Faixa Exemplo Um");
    expect(html).toContain("Artista Exemplo");
  });

  it("sem artista, mostra Artista desconhecido", () => {
    state.current = null;
    const html = renderToStaticMarkup(<Info song={{ ...song, artist: "" }} lyrics={false} />);
    expect(html).toContain("Artista desconhecido");
  });
});

// Ler pixels de um canvas que mora na GPU faz a página esperar a GPU, ocupada com a seda e o CD: na
// troca de faixa isso levava 245 a 514 ms. A capa é reduzida a 12×12 antes e lida de um canvas na memória.
describe("cor da capa sem esperar a GPU", () => {
  it("reduz a capa com createImageBitmap e lê de um canvas na memória", () => {
    expect(source).toContain("createImageBitmap(img, { resizeWidth: 12, resizeHeight: 12");
    expect(source).toContain('getContext("2d", { willReadFrequently: true })');
    expect(source).toContain("drawImage(bmp, 0, 0, 12, 12)");
  });
});

describe("NowPlayingBody no celular", () => {
  it("celular: sem volume, sem pane, com selo e 'Tocando de'", () => {
    const html = renderPhone(<NowPlayingBody song={song} context="Noites de Galeria" short={false} />);
    expect(html).not.toMatch(/\bpane\b/);
    expect(html).not.toContain("np-volume");
    expect(html).toContain("Tocando de");
    expect(html).toContain("Noites de Galeria");
    expect(html).toContain("MP3 · 245 kbps");
  });
  it("tela baixa: sem cartão da letra, com ícone de letra na linha de baixo", () => {
    const html = renderPhone(<NowPlayingBody song={song} context="Todas as músicas" short={true} />);
    expect(html).not.toContain("np-lyrics-card");
    expect(html).toMatch(/class="np-bottom"[^]*aria-label="Letra"/);
  });
  it("tela alta: cartão da letra (soft-card) e a linha de baixo sem o ícone de letra", () => {
    const html = renderPhone(<NowPlayingBody song={song} context="Todas as músicas" short={false} />);
    expect(html).toContain("np-lyrics-card");
    expect(html).toContain("soft-card");
    expect(html).not.toMatch(/class="np-bottom"[^]*aria-label="Letra"/);
  });
  it("linha de baixo: fila, timer, detalhes e mais, e o topo com seta e mais", () => {
    const html = renderPhone(<NowPlayingBody song={song} context="" short={false} />);
    const bottom = html.slice(html.indexOf('class="np-bottom"'));
    for (const label of ["Fila", "Timer para dormir", "Detalhes da música", "Mais opções"]) expect(bottom).toContain(`aria-label="${label}"`);
    expect(html).toContain('aria-label="Fechar Tocando agora"');
  });
  it("desktop: continua com o cartão, sem a estrutura do celular", () => {
    const html = renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />);
    expect(html).toContain("np-card");
    expect(html).not.toContain("Tocando de");
    expect(html).not.toContain("np-bottom");
  });
});

describe("Tocando agora: Esc e redesenho", () => {
  it("o Esc decide pela folha aberta", () => {
    expect(source).toContain("npEscape(topSheet())");
  });
  it("o tempo só é lido no cartão da letra: o corpo não redesenha a cada tique", () => {
    const end = "\n}\n";
    const part = (name: string) => {
      const at = source.indexOf(name);
      expect(at).toBeGreaterThan(-1);
      return source.slice(at, source.indexOf(end, at));
    };
    expect(part("function NpLyricsCard")).toContain("usePlayerTime");
    for (const body of ["export function NowPlayingBody", "function PhoneBody", "function DesktopBody", "function NowPlayingView"]) {
      expect(part(body)).not.toContain("usePlayerTime");
    }
  });
});
