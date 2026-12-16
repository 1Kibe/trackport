import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    volume: 0.7,
    sleep: null as unknown,
    setVolume: noop,
    toggleMute: noop,
    toggleShuffle: noop,
    prev: noop,
    toggle: noop,
    next: noop,
    cycleRepeat: noop,
  };
});

/** a letra que `useLyrics` devolve e a linha que `activeLine` aponta (-1: antes da primeira) */
const letra = vi.hoisted(() => ({ state: { status: "none", message: "" } as unknown, at: -1 }));

vi.mock("../player", () => ({
  usePlayer: () => state,
  usePlayerTime: () => ({ time: 0, duration: 0 }),
  usePlayerVolume: () => state.volume,
  coverUrl: (id: string) => `/api/library/cover/${id}`,
}));
// o que o Info desenha por dentro não importa aqui (e puxaria a janela e o armazenamento do navegador)
vi.mock("./PlayerBar", () => ({ Progress: ({ remaining }: { remaining?: boolean }) => <i data-progress={remaining ? "restante" : "total"} /> }));
vi.mock("./LyricsView", () => ({
  LyricsView: () => <i data-letra-inteira="" />,
  useLyrics: () => letra.state,
  activeLine: () => letra.at,
}));
vi.mock("./QueuePanel", () => ({ QueuePanel: () => null, SleepMenu: () => null, popoverMotion: {} }));
vi.mock("../library", () => ({ useLibrary: () => ({ favorites: new Set<string>() }) }));
vi.mock("../review/context", () => ({ useReview: () => ({}) }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));
/** Ajustes > Geral > Modo economia */
const saving = vi.hoisted(() => ({ on: false }));
vi.mock("../economy", () => ({ useEconomy: () => [saving.on, () => {}] }));
/** Ajustes > Personalização > Player */
const chosen = vi.hoisted(() => ({ look: { player: "cd", cd: "loose", tape: "auto", drawing: "detailed" } as { player: string; cd: string; tape: string; drawing: string } }));
vi.mock("../look/look", async (orig) => ({ ...(await orig<typeof import("../look/look")>()), useLook: () => chosen.look }));
/** Há GPU para desenhar o CD (sem ela, o CD de CSS, como no ambiente de teste) */
const gpu = vi.hoisted(() => ({ on: false }));
vi.mock("../nowplaying/disc", async (orig) => ({ ...(await orig<typeof import("../nowplaying/disc")>()), canDrawDisc: () => gpu.on }));

const { Art, Info, NowPlayingBody, NpFechar, NpMoreMenu } = await import("./NowPlaying");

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

const noop = () => undefined;
const info = (over: Partial<LibrarySong> = {}) =>
  renderToStaticMarkup(<Info song={{ ...song, ...over }} context="Noites de Galeria" lyrics={false} focusLyrics={false} onLyrics={noop} onQueue={noop} />);

beforeEach(() => {
  saving.on = false;
  gpu.on = false;
  chosen.look = { player: "cd", cd: "loose", tape: "auto", drawing: "detailed" };
  Object.assign(state, { current: song, queue: [song], index: 0, playing: false, volume: 0.7, sleep: null });
  letra.state = { status: "none", message: "Letra não encontrada." };
  letra.at = -1;
});

describe("Info (Tocando agora)", () => {
  it("com a música tocando, mostra de onde ela toca, título, artista e selo", () => {
    const html = info();
    expect(html).toContain("Tocando de Noites de Galeria");
    expect(html).toContain("Faixa Exemplo Um");
    expect(html).toContain("Artista Exemplo");
    expect(html).toContain("MP3 · 245 kbps");
  });

  it("depois de fechar o player pela barra (current nulo), ainda desenha a música que saiu, sem erro", () => {
    Object.assign(state, { current: null, queue: [], index: -1 });
    let html = "";
    expect(() => {
      html = info();
    }).not.toThrow();
    expect(html).toContain("Faixa Exemplo Um");
    expect(html).toContain("Artista Exemplo");
  });

  it("sem artista, mostra Artista desconhecido", () => {
    state.current = null;
    expect(info({ artist: "" })).toContain("Artista desconhecido");
  });
});

// Ler pixels de um canvas que mora na GPU faz a página esperar a GPU, ocupada com a seda e o CD: na
// troca de faixa isso levava 245 a 514 ms. A capa é reduzida a 12×12 antes e lida de um canvas na memória.
describe("cor da capa sem esperar a GPU", () => {
  it("reduz a capa com createImageBitmap e lê de um canvas na memória", () => {
    // decodificada fora da thread principal (por Blob), não de um <img> desenhado na hora
    expect(source).toContain("await decodeCover(coverUrl(song.id))");
    expect(source).not.toContain("new Image()");
    expect(source).toContain("createImageBitmap(full, { resizeWidth: 12, resizeHeight: 12");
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
  it("desktop: as medidas do player com qualquer player na tela, com GPU ou sem ela", () => {
    gpu.on = true;
    expect(renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />)).toContain('class="np-cols has-player"');
    gpu.on = false;
    const html = renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />);
    expect(html).toContain("flat-player-host");
    expect(html).toContain('class="np-cols has-player"');
    saving.on = true;
    expect(renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />)).toContain('class="np-cols has-player"');
  });
  it("desktop: tela cheia em duas colunas, sem a estrutura do celular", () => {
    const html = renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />);
    expect(html).toContain("np-full");
    expect(html).toContain("np-cols");
    expect(html).not.toContain("np-phone");
    expect(html).not.toContain("np-handle");
    expect(html).not.toContain("np-bottom");
  });
});

describe("tela cheia no desktop", () => {
  type Props = Parameters<typeof NowPlayingBody>[0];
  const desk = (over: Partial<Props> = {}) => renderToStaticMarkup(<NowPlayingBody song={song} context="Noites de Galeria" short={false} {...over} />);
  const label = (name: string) => `aria-label="${name}"`;
  const LINES = ["Um", "Dois", "Três", "Quatro"].map((text, i) => ({ time: i * 2, text }));
  const withLyrics = (synced: boolean, at: number) => {
    letra.state = { status: "ok", lyrics: { synced, instrumental: false, lines: [LINES[0], { time: 1, text: " " }, ...LINES.slice(1)] } };
    letra.at = at;
    return desk();
  };
  /** as linhas à vista, uma por lugar ("*" na que está tocando), ou o aviso no lugar delas */
  const lines = (html: string) => {
    const box = /class="lyric-roll np-letra-lines">(.*?)<\/button>/.exec(html)?.[1] ?? "";
    const note = /class="lyric-note">([^<]*)</.exec(box)?.[1];
    if (note !== undefined) return note;
    const places = ["", "", ""];
    for (const [, name, slot, text] of box.matchAll(/class="lyric-row([^"]*)"[^>]*style="--slot:(-?\d+)">([^<]*)</g)) {
      if (!name.includes("is-off")) places[Number(slot)] = `${name.includes("is-now") ? "*" : ""}${text}`;
    }
    return places;
  };

  it("Fechar com o Esc à vista, e o botão chama onClose", () => {
    expect(desk()).toMatch(/<span>Fechar<\/span><kbd>Esc<\/kbd>/);
    const onClose = vi.fn();
    NpFechar({ onClose }).props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("o ⋯ abre um menu, fechado de saída", () => {
    const html = desk();
    expect(html).toMatch(/aria-label="Mais opções" aria-haspopup="menu" aria-expanded="false"/);
    expect(html).not.toContain('role="menu"');
  });
  it("menu do ⋯: Detalhes e Letra inteira; Mini player só quando houver", () => {
    const menu = (onMini?: () => void) => renderToStaticMarkup(<NpMoreMenu onDetails={noop} onLyrics={noop} onMini={onMini} />);
    expect(menu()).toContain('role="menu"');
    expect(menu()).toContain("Detalhes");
    expect(menu()).toContain("Letra inteira");
    expect(menu()).not.toContain("Mini player");
    expect(menu(noop)).toContain("Mini player");
  });
  it("os itens do menu fazem o que dizem; a letra sabe se foi pelo teclado", () => {
    const [onDetails, onLyrics, onMini] = [vi.fn(), vi.fn(), vi.fn()];
    const items = NpMoreMenu({ onDetails, onLyrics, onMini }).props.children as { props: { onClick: (e: { detail: number }) => void } }[];
    for (const item of items) item.props.onClick({ detail: 0 });
    expect(onDetails).toHaveBeenCalledOnce();
    expect(onLyrics).toHaveBeenCalledWith(true);
    expect(onMini).toHaveBeenCalledOnce();
    items[1].props.onClick({ detail: 1 });
    expect(onLyrics).toHaveBeenLastCalledWith(false);
  });
  it("sem playlist de origem, toca da Biblioteca", () => {
    expect(desk({ context: "" })).toContain("Tocando de Biblioteca");
  });
  it("controles na ordem do mockup, com favorita, fila, timer, mudo e volume", () => {
    const html = desk();
    const names = ["Aleatório", "Anterior", "Tocar", "Próxima", "Repetir: desligado", "Adicionar às favoritas", "Fila", "Timer para dormir", "Silenciar", "Volume"];
    const at = names.map((n) => html.indexOf(label(n)));
    expect(at.every((i) => i > -1)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html).toContain('data-progress="restante"');
  });
  it("mudo: o botão passa a ativar o som", () => {
    state.volume = 0;
    expect(desk()).toContain(label("Ativar som"));
  });
  it("timer ligado fica destacado no botão", () => {
    expect(desk()).toMatch(/class="player-btn " aria-label="Timer para dormir"/);
    state.sleep = { kind: "track" };
    expect(desk()).toMatch(/class="player-btn is-on" aria-label="Timer para dormir"/);
  });
  it("cartão da letra: linha anterior, atual e próxima, sem contar as linhas em branco", () => {
    expect(lines(withLyrics(true, 1))).toEqual(["Um", "*Dois", "Três"]);
    expect(lines(withLyrics(true, 0))).toEqual(["", "*Um", "Dois"]);
  });
  it("antes da primeira linha, ou sem sincronia: o começo, sem nenhuma atual", () => {
    expect(lines(withLyrics(true, -1))).toEqual(["Um", "Dois", "Três"]);
    expect(lines(withLyrics(false, 2))).toEqual(["Um", "Dois", "Três"]);
  });
  it("sem letra, instrumental ou buscando: o aviso na mesma caixa", () => {
    expect(lines(desk())).toBe("Letra não encontrada.");
    letra.state = { status: "ok", lyrics: { synced: false, instrumental: true, lines: [] } };
    expect(lines(desk())).toBe("Instrumental.");
    letra.state = { status: "loading" };
    expect(lines(desk())).toBe("Buscando a letra…");
  });
  it("aberta na letra: a letra inteira no lugar do cartão, com Voltar", () => {
    const html = desk({ lyricsFirst: true });
    expect(html).toContain("np-full has-lyrics");
    expect(html).toContain("data-letra-inteira");
    expect(html).toContain("Voltar");
    expect(html).not.toContain("np-letra-lines");
    expect(desk()).not.toContain("data-letra-inteira");
  });
});

describe("Tocando agora: Esc e redesenho", () => {
  it("o Esc decide pela folha aberta", () => {
    expect(source).toContain("npEscape(topSheet())");
  });
  it("o tempo só é lido nos cartões da letra: o corpo não redesenha a cada tique", () => {
    const end = "\n}\n";
    const part = (name: string) => {
      const at = source.indexOf(name);
      expect(at).toBeGreaterThan(-1);
      return source.slice(at, source.indexOf(end, at));
    };
    expect(part("function NpLyricsCard")).toContain("usePlayerTime");
    expect(part("function NpLetra")).toContain("usePlayerTime");
    for (const body of ["export function NowPlayingBody", "function PhoneBody", "function DesktopBody", "export function Info", "function NowPlayingView"]) {
      expect(part(body)).not.toContain("usePlayerTime");
    }
  });
});

describe("trocar de player com a música tocando", () => {
  const holo = source.slice(source.indexOf("function HoloDiscView"));
  const body = holo.slice(0, holo.indexOf("\n}\n"));

  it("cada player tem a sua chave: trocar desmonta o desenho velho e monta o novo", () => {
    expect(source).toContain('<HoloDiscView key={stage ? stageKey(stage) : "classic"}');
  });

  it("ao desmontar, o desenho velho é solto inteiro (GPU, canvas e área do ponteiro), mesmo se ainda estiver nascendo", () => {
    expect(body).toContain("if (!alive) return disc.dispose();");
    expect(body).toMatch(/return \(\) => \{\s*alive = false;\s*stopWaiting\(\);\s*ctl\.current\?\.dispose\(\);/);
    expect(body).toContain("for (const c of mine) c.remove();");
    expect(body).toContain("hit?.remove();");
  });

  it("o novo já nasce sabendo se toca e onde está a música", () => {
    expect(body).toContain("useEffect(() => ctl.current?.setPlaying(playing), [made, playing]);");
    expect(body).toContain("useEffect(() => ctl.current?.setProgress(duration ? time / duration : 0), [made, time, duration]);");
  });

  it("as teclas do aparelho mandam no player da página", () => {
    expect(body).toContain('if ("key" in s) pressKey(s.key, player);');
    expect(body).toContain("onSignal: (s) => signalRef.current(s)");
  });
});

describe("modo economia e desenho: o player chapado", () => {
  const withCover = { ...song, has_cover: true } as LibrarySong;
  const both = (el: React.ReactElement) => [renderToStaticMarkup(el), renderPhone(el)];

  it("com o modo economia, desktop e celular: o player chapado, sem capa parada, sem canvas nem CD de CSS", () => {
    saving.on = true;
    for (const html of both(<NowPlayingBody song={withCover} context="x" short={false} />)) {
      expect(html).toContain("flat-player-host");
      expect(html).not.toContain("still-cover");
      expect(html).not.toContain("holo-disc");
      expect(html).not.toContain("css-disc");
    }
  });

  it("sem capa, o player chapado também (o degradê vira a capa)", () => {
    saving.on = true;
    const html = renderToStaticMarkup(<NowPlayingBody song={song} context="x" short={false} />);
    expect(html).toContain("flat-player-host");
    expect(html).not.toContain("still-cover");
  });

  it("com qualquer player escolhido (a fita, o vinil, o CD player), o chapado e com a classe has-player", () => {
    saving.on = true;
    for (const look of [
      { player: "tape", cd: "loose", tape: "neon", drawing: "detailed" },
      { player: "vinyl", cd: "loose", tape: "auto", drawing: "detailed" },
      { player: "cd", cd: "player", tape: "auto", drawing: "detailed" },
    ]) {
      chosen.look = look;
      for (const html of both(<NowPlayingBody song={withCover} context="x" short={false} />)) {
        expect(html).toContain("flat-player-host");
        expect(html).not.toContain("still-cover");
        expect(html).not.toContain("holo-disc");
        expect(html).toContain("has-player");
      }
    }
  });

  it("Simples, sem economia e com GPU: o chapado, e não o holográfico", () => {
    gpu.on = true;
    chosen.look = { ...chosen.look, drawing: "simple" };
    const html = renderToStaticMarkup(<NowPlayingBody song={withCover} context="x" short={false} />);
    expect(html).toContain("flat-player-host");
    expect(html).not.toContain("holo-disc");
  });

  it("Detalhado com GPU: o holográfico de sempre", () => {
    gpu.on = true;
    const html = renderToStaticMarkup(<NowPlayingBody song={withCover} context="x" short={false} />);
    expect(html).toContain("holo-disc-host");
    expect(html).not.toContain("flat-player-host");
  });

  it("Detalhado sem GPU vira Simples: o chapado, e não o CD de CSS", () => {
    gpu.on = false;
    const html = renderToStaticMarkup(<NowPlayingBody song={withCover} context="x" short={false} />);
    expect(html).toContain("flat-player-host");
    expect(html).not.toContain("css-disc");
  });

  it("o mini player (compact) com Simples sai chapado; com Detalhado e GPU, o CD de hoje", () => {
    gpu.on = true;
    chosen.look = { ...chosen.look, drawing: "simple" };
    expect(renderToStaticMarkup(<Art song={withCover} playing={false} compact />)).toContain("flat-player-host");
    chosen.look = { ...chosen.look, drawing: "detailed" };
    const html = renderToStaticMarkup(<Art song={withCover} playing={false} compact />);
    expect(html).toContain("holo-disc-host");
    expect(html).not.toContain("has-player");
  });

  it("a capa parada só vem do desenho que falhou (StillCover), não do modo economia", () => {
    expect(source).toContain("<StillCover song={song} />");
    expect(source).toContain("setFlatFailed(true)");
  });

  it("o CD para sem foco na janela principal; no mini player (outra janela) segue girando", () => {
    const at = source.indexOf("function useWatched");
    const body = source.slice(at, source.indexOf("\n}\n", at));
    expect(body).toContain("if (!view || view !== window) return;");
    expect(body).toContain("setWatched(document.hasFocus() && !document.hidden)");
    expect(source).toContain("useEffect(() => ctl.current?.setWatched(watched), [made, watched]);");
  });

  it("só o Detalhado prepara as peças no worker (usePreparePlayer)", () => {
    expect(source).toContain('drawingOf(look, economy) !== "detailed"');
  });

  it("a fita fica deitada no computador e em pé no celular; o rótulo leva o formato da música", () => {
    expect(source).toMatch(/const phone = usePhone\(\);\s*const stage = compact \? undefined : stageOf\(look, phone\);/);
    expect(source).toContain("format: formatBadge(song.size, song.duration)");
  });

  it("troca por gesto: o CD só volta com a capa nova, pedida com ele fora da tela (sem a volta de 360°)", () => {
    const holo = source.slice(source.indexOf("function HoloDiscView"));
    const body = holo.slice(0, holo.indexOf("\n}\n"));
    // efeito de layout: roda dentro do flushSync da troca, enquanto o CD ainda está escondido
    expect(body).toMatch(/useLayoutEffect\(\(\) => \{\s*const disc = ctl\.current;/);
    expect(body).toContain('instantMs: phase.current === "hidden" ? COVER_HOLD_MS : undefined');
    expect(body).toContain("useArtSwipe(host, song.id, () => coverShown.current)");
  });

  it("a capa desliza com o dedo como o CD: o mesmo gesto nos dois", () => {
    const at = source.indexOf("function StillCover");
    expect(source.slice(at, source.indexOf("\n}\n", at))).toContain("useArtSwipe(host, song.id, ");
    const holo = source.indexOf("function HoloDiscView");
    expect(source.slice(holo, source.indexOf("\n}\n", holo))).toContain("useArtSwipe(host, song.id, ");
  });
});
