import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibrarySong } from "../types";
import source from "./NowPlaying.tsx?raw";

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
vi.mock("./LyricsView", () => ({ LyricsView: () => null }));
vi.mock("./QueuePanel", () => ({ QueuePanel: () => null }));
vi.mock("./NpExtras", () => ({ NpExtras: () => null }));
vi.mock("../library", () => ({ useLibrary: () => ({ favorites: new Set<string>() }) }));
vi.mock("../review/context", () => ({ useReview: () => ({}) }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));

const { Info } = await import("./NowPlaying");

const song = {
  id: "96f323dd4b58f522",
  file: "Artista Exemplo - Faixa Exemplo Um.mp3",
  title: "Faixa Exemplo Um",
  artist: "Artista Exemplo",
  album: "Playlist Exemplo",
  has_cover: false,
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
