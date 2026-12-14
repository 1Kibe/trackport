import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibrarySong } from "../types";
import { deskPlayerView } from "./deskMode";
import { renderPhone } from "./phoneTest";

// O player do desktop: inteiro no painel da direita ou, sem painel, o mini na base da área principal.

const fake = vi.hoisted(() => ({
  player: {} as Record<string, unknown>,
  time: { time: 18, duration: 199 },
  favorites: new Set<string>(),
  lyrics: { status: "none", message: "" } as unknown,
  /** a linha que `activeLine` aponta (-1: antes da primeira) */
  at: 0,
  /** as letras pedidas por `useLyrics` */
  asked: [] as string[],
}));

vi.mock("../player", () => ({
  usePlayer: () => fake.player,
  usePlayerTime: () => fake.time,
  usePlayerVolume: () => fake.player.volume,
  coverUrl: (id: string) => `/api/library/cover/${id}`,
}));
vi.mock("../library", () => ({ useLibrary: () => ({ favorites: fake.favorites, toggleFavorite: async () => {} }) }));
vi.mock("./NowPlaying", () => ({ NowPlaying: () => null, colorsOf: () => ["#111111", "#222222"], useCoverColor: () => "#111111" }));
vi.mock("./LyricsView", () => ({
  useLyrics: (id: string) => {
    fake.asked.push(id);
    return fake.lyrics;
  },
  activeLine: () => fake.at,
}));
vi.mock("./QueuePanel", () => ({ QueuePanel: () => null, SleepMenu: () => null, popoverMotion: {} }));
vi.mock("./MiniPlayer", () => ({ useMiniPlayer: () => ({ supported: true, active: false, element: null, open: async () => {}, close: async () => {} }) }));
vi.mock("./MiniRow", () => ({ MiniRow: () => null }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));

const { NowSide } = await import("./NowSide");
const { DeskMini } = await import("./DeskMini");
const { PlayerBar, Progress } = await import("./PlayerBar");

const song = (id: string, title: string, over: Partial<LibrarySong> = {}) =>
  ({ id, file: `${id}.mp3`, title, artist: `Artista de ${title}`, album: "", duration: 199, size: 6_094_375, added: 0, has_cover: false, ...over }) as LibrarySong;

const QUEUE = [song("aaaa1111", "Atual"), song("bbbb2222", "Segunda"), song("cccc3333", "Terceira"), song("dddd4444", "Quarta")];

function player(over: Record<string, unknown> = {}) {
  const noop = () => {};
  fake.player = {
    current: QUEUE[0],
    queue: QUEUE,
    index: 0,
    playing: true,
    volume: 0.7,
    error: "",
    shuffle: false,
    repeat: "off",
    sleep: null,
    context: "Todas as músicas",
    toggle: noop,
    prev: noop,
    next: noop,
    seek: noop,
    jumpTo: noop,
    setVolume: noop,
    toggleMute: noop,
    toggleShuffle: noop,
    cycleRepeat: noop,
    close: noop,
    ...over,
  };
}

beforeEach(() => {
  player();
  fake.time = { time: 18, duration: 199 };
  fake.favorites = new Set();
  fake.lyrics = { status: "none", message: "" };
  fake.at = 0;
  fake.asked = [];
});
afterEach(() => vi.unstubAllGlobals());

const label = (name: string) => `aria-label="${name}"`;
const count = (html: string, piece: string) => html.split(piece).length - 1;

describe("onde o player aparece no desktop", () => {
  const base = { phone: false, narrow: false, side: true, song: true };

  it("sem música, em lugar nenhum", () => {
    expect(deskPlayerView({ ...base, song: false })).toBe("none");
  });
  it("no celular, em lugar nenhum (lá é a barra de baixo)", () => {
    expect(deskPlayerView({ ...base, phone: true })).toBe("none");
    expect(deskPlayerView({ ...base, phone: true, side: false })).toBe("none");
  });
  it("janela larga: no painel quando ele está aberto, no mini quando está fechado", () => {
    expect(deskPlayerView(base)).toBe("panel");
    expect(deskPlayerView({ ...base, side: false })).toBe("mini");
  });
  it("janela estreita: no mini, mesmo com o painel aberto na preferência", () => {
    expect(deskPlayerView({ ...base, narrow: true })).toBe("mini");
  });
  it("a PlayerBar segue a regra: o painel sai ao estreitar e volta ao alargar, sem mexer na escolha guardada", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem });
    expect(renderToStaticMarkup(<PlayerBar narrow={false} />)).toContain("now-side");
    expect(renderToStaticMarkup(<PlayerBar narrow />)).not.toContain("now-side");
    expect(renderToStaticMarkup(<PlayerBar narrow={false} />)).toContain("now-side");
    expect(setItem).not.toHaveBeenCalled();
  });
  it("com o painel fechado pela pessoa, a janela larga não o mostra", () => {
    vi.stubGlobal("localStorage", { getItem: () => "0", setItem: () => {} });
    expect(renderToStaticMarkup(<PlayerBar narrow={false} />)).not.toContain("now-side");
  });
});

describe("letra no celular", () => {
  it("sem painel, a letra da música atual continua sendo buscada: o Tocando agora abre com ela pronta", () => {
    const html = renderPhone(<PlayerBar />);
    expect(fake.asked).toEqual(["aaaa1111"]);
    expect(html).not.toContain("now-side");
  });
  it("sem música, não busca nada", () => {
    player({ current: null, queue: [], index: -1 });
    renderPhone(<PlayerBar />);
    expect(fake.asked).toEqual([]);
  });
});

describe("barra de progresso", () => {
  it("por padrão mostra a duração; com `remaining`, o tempo que falta", () => {
    expect(renderToStaticMarkup(<Progress />)).toContain(">3:19<");
    const html = renderToStaticMarkup(<Progress remaining />);
    expect(html).toContain(">0:18<");
    expect(html).toContain(">−3:01<");
    expect(html).not.toContain(">3:19<");
  });
  it("sem duração ainda, um traço nos dois jeitos", () => {
    fake.time = { time: 0, duration: 0 };
    expect(renderToStaticMarkup(<Progress remaining />)).toContain(">–<");
  });
});

describe("player inteiro no painel", () => {
  const render = (onMini: (() => void) | undefined = () => {}) =>
    renderToStaticMarkup(<NowSide onOpen={() => {}} onClose={() => {}} onQueue={() => {}} onMini={onMini} />);

  it("cabeçalho: de onde toca, tela cheia e fechar o painel", () => {
    const html = render();
    expect(html).toContain("Tocando de");
    expect(html).toContain("Todas as músicas");
    expect(html).toContain(label("Tela cheia"));
    expect(html).toContain(label("Fechar o painel"));
  });

  it("título, artista, selo do formato, favorita e o tempo que falta", () => {
    const html = render();
    expect(html).toContain("Atual");
    expect(html).toContain("Artista de Atual");
    expect(html).toContain("MP3 · 245 kbps");
    expect(html).toContain(label("Adicionar às favoritas"));
    expect(html).toContain("−3:01");
    fake.favorites = new Set(["aaaa1111"]);
    expect(render()).toContain(label("Tirar das favoritas"));
  });

  it("controles, volume, fila, timer, mini player e fechar o player", () => {
    const html = render();
    for (const name of ["Aleatório", "Anterior", "Pausar", "Próxima", "Repetir: desligado", "Silenciar", "Volume", "Fila", "Timer para dormir", "Mini player", "Fechar o player"]) {
      expect(html).toContain(label(name));
    }
    player({ playing: false, volume: 0 });
    const paused = render();
    expect(paused).toContain(label("Tocar"));
    expect(paused).toContain(label("Ativar som"));
  });

  it("sem janela flutuante, não há o botão do mini player", () => {
    expect(renderToStaticMarkup(<NowSide onOpen={() => {}} onClose={() => {}} onQueue={() => {}} />)).not.toContain(label("Mini player"));
  });

  it("fechar o painel e fechar o player (que para a música) não têm o mesmo desenho", () => {
    const html = render();
    const drawing = (name: string) => html.match(new RegExp(`aria-label="${name}"[^]*?<path [^>]*d="([^"]+)"`))?.[1];
    expect(drawing("Fechar o painel")).toBeTruthy();
    expect(drawing("Fechar o player")).toBeTruthy();
    expect(drawing("Fechar o player")).not.toBe(drawing("Fechar o painel"));
  });

  it("erro do player no lugar do artista", () => {
    player({ error: "Não foi possível tocar este arquivo." });
    const html = render();
    expect(html).toContain("Não foi possível tocar este arquivo.");
    expect(html).not.toContain(">Artista de Atual<");
  });

  it("A seguir com no máximo duas músicas", () => {
    const html = render();
    expect(html).toContain("A seguir");
    expect(count(html, 'class="ns-next-row"')).toBe(2);
    expect(html).toContain("Segunda");
    expect(html).toContain("Terceira");
    expect(html).not.toContain("Quarta");
    player({ queue: [QUEUE[0]], index: 0 });
    expect(render()).not.toContain("A seguir");
  });

  it("cartão da letra: a linha atual e a próxima; sem letra, some", () => {
    expect(render()).not.toContain("ns-lyrics");
    fake.lyrics = { status: "ok", lyrics: { synced: true, instrumental: false, lines: [{ time: 0, text: "Linha de agora" }, { time: 30, text: "Linha seguinte" }, { time: 60, text: "Linha distante" }] } };
    const html = render();
    expect(html).toMatch(/class="lyric-row is-now"[^>]*>Linha de agora</);
    expect(html).toMatch(/class="lyric-row"[^>]*>Linha seguinte</);
    // a de depois fica pronta, transparente e fora do leitor de tela, para entrar rolando
    expect(html).toMatch(/class="lyric-row is-off" aria-hidden="true"[^>]*>Linha distante</);
    expect(html).toContain(">Letra<");
  });

  it("sem sincronia, ou antes da primeira linha, nenhuma linha aparece como a atual", () => {
    const lines = [{ time: 10, text: "Primeira linha" }, { time: 30, text: "Segunda linha" }];
    for (const synced of [false, true]) {
      fake.lyrics = { status: "ok", lyrics: { synced, instrumental: false, lines } };
      fake.at = -1;
      const html = render();
      expect(html).toContain("Primeira linha");
      expect(html).toContain("Segunda linha");
      expect(html).not.toContain("is-now");
    }
  });
});

describe("mini player na base da área principal", () => {
  const render = (narrow: boolean) => renderToStaticMarkup(<DeskMini narrow={narrow} onOpen={() => {}} onShowPanel={() => {}} />);

  it("tem coração, anterior, tocar, próxima, abrir o Tocando agora e o fio de progresso", () => {
    const html = render(false);
    for (const name of ["Adicionar às favoritas", "Anterior", "Pausar", "Próxima", "Abrir Tocando agora"]) expect(html).toContain(label(name));
    expect(html).toContain("Atual");
    expect(html).toContain("Artista de Atual");
    expect(html).toContain("desk-mini-progress");
  });

  it("anterior e próxima levam a classe que as faz afundar mais no clique", () => {
    expect(count(render(false), "desk-mini-skip")).toBe(2);
  });

  it("\"Mostrar o painel\" só na janela larga", () => {
    expect(render(false)).toContain(label("Mostrar o painel"));
    expect(render(true)).not.toContain(label("Mostrar o painel"));
  });

  it("erro do player no lugar do artista", () => {
    player({ error: "Não foi possível tocar este arquivo." });
    const html = render(false);
    expect(html).toContain("Não foi possível tocar este arquivo.");
    expect(html).not.toContain(">Artista de Atual<");
  });

  it("não é um vidro: fica dentro da área principal", () => {
    for (const narrow of [true, false]) expect(render(narrow)).not.toMatch(/class="[^"]*(?<![\w-])pane(?![\w-])/);
  });
});
