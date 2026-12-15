import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID, setImmersive } from "../android";
import { decodeCover } from "../background/cover";
import { drawClient } from "../draw/client";
import { useEconomy } from "../economy";
import { useLibrary } from "../library";
import { fadeChrome } from "../motion/chromeFade";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { type Stage, stageKey, stageOf, useLook } from "../look/look";
import { canDrawDisc, type HoloDisc, mountDisc } from "../nowplaying/disc";
import type { DiscSignal } from "../nowplaying/discLoop";
import { silkBackdrop } from "../players/backdrop";
import { frameCss, frameOf } from "../players/frames";
import { readCoverSamples } from "../nowplaying/coverSamples";
import { discLabel, discSwipe, dragOffset, formatBadge, npCloseRule, npEscape, pressKey } from "../nowplaying/npLogic";
import { useNpShort } from "../nowplaying/useNpShort";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { useReview } from "../review/context";
import { CLOSE_FULLSCREEN, keyAction, keyPress } from "../shortcuts";
import type { LibrarySong } from "../types";
import { ErrorBoundary } from "./ErrorBoundary";
import { releaseDecision } from "./gesture";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { LyricRoll } from "./LyricRoll";
import { activeLine, LyricsView, useLyrics } from "./LyricsView";
import { usePhone } from "./phone";
import { Progress } from "./PlayerBar";
import { popoverMotion, QueuePanel, SleepMenu } from "./QueuePanel";
import { Sheet } from "./Sheet";
import { topSheet } from "./sheetStore";
import { useSongMenu } from "./SongMenu";
import { coverColors } from "./covers";
import { startsAtTop } from "./drag";
import { useDrag } from "./useDrag";
import { usePopover } from "./usePopover";
import { useMedia } from "../useMedia";
import { useSlideSwap } from "./useSlideSwap";
import { useBackLayer } from "./useBackLayer";
import { VolumeControl } from "./VolumeControl";
import { whenVisible } from "../whenVisible";

export const colorsOf = coverColors;

/** Entrada da tela (s): a interface por trás some de vez quando ela termina. */
const ENTER = 0.3;
/** No celular a tela sobe de baixo (translateY) em 420 ms, com a curva da folha. */
const PHONE_ENTER = 0.42;
const SHEET_EASE = [0.32, 0.72, 0, 1] as const;
/** O arraste para baixo não começa em botões, links, campos, sliders nem no CD (que tem o gesto dele). */
const NP_DRAG_IGNORE = "button, a, input, select, textarea, [role=slider]";
/** px de CSS: cobre a barra de status (24–34 dp) com folga, só no APK, onde o Tocando agora fica em tela cheia. */
export const NP_TOP_EDGE = 40;
/**
 * Troca por gesto: quanto o CD espera, no máximo, escondido fora da tela, a capa da música nova antes de voltar,
 * em ms. Ele volta assim que ela está no disco (em geral bem antes); o disco usa o mesmo prazo para trocar a capa
 * seca, sem a volta de 360°, porque até ali ninguém o vê.
 */
const COVER_HOLD_MS = 300;
const glowCache = new Map<string, string>();

/** Cor média da capa (para o brilho atrás dela). Sem capa, a primeira cor do gradiente. */
export function useCoverColor(song: LibrarySong | null): string {
  const fallback = song ? colorsOf(song.id)[0] : "#3a3f8f";
  const [color, setColor] = useState(() => (song && glowCache.get(song.id)) || fallback);
  useEffect(() => {
    if (!song) return;
    const hit = glowCache.get(song.id);
    if (hit) return setColor(hit);
    setColor(colorsOf(song.id)[0]);
    if (!song.has_cover) return;
    let alive = true;
    // Ler pixels de um canvas na GPU faz a página esperar a GPU, ocupada com a seda e o CD (na troca de
    // faixa, de 245 a 514 ms): a capa é reduzida a 12×12 antes e lida de um canvas na memória. Ela é
    // decodificada fora da thread principal (decodeCover), não a partir de um <img>
    void (async () => {
      try {
        const full = await decodeCover(coverUrl(song.id));
        const bmp = await createImageBitmap(full, { resizeWidth: 12, resizeHeight: 12, resizeQuality: "medium" });
        full.close();
        const c = document.createElement("canvas");
        c.width = c.height = 12;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(bmp, 0, 0, 12, 12); // escala explícita: vale também onde o resize de createImageBitmap não existe
        bmp.close();
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0;
        let gr = 0;
        let b = 0;
        for (let i = 0; i < d.length; i += 4) {
          r += d[i];
          gr += d[i + 1];
          b += d[i + 2];
        }
        const n = d.length / 4;
        const rgb = `rgb(${Math.round(r / n)}, ${Math.round(gr / n)}, ${Math.round(b / n)})`;
        glowCache.set(song.id, rgb);
        if (alive) setColor(rgb);
      } catch {
        /* sem acesso aos pixels: fica o gradiente */
      }
    })();
    return () => {
      alive = false;
    };
  }, [song]);
  return color;
}

/** CD em CSS, para navegadores sem WebGPU: a capa no rótulo girando e um brilho de arco-íris. */
function CssDisc({ song, playing }: { song: LibrarySong; playing: boolean }) {
  const [a, b] = colorsOf(song.id);
  const bg = song.has_cover ? `url(${coverUrl(song.id)})` : `linear-gradient(135deg, ${a}, ${b})`;
  return (
    <div className={`css-disc ${playing ? "is-playing" : ""}`} aria-hidden="true">
      <div className="css-disc-label" style={{ backgroundImage: bg }} />
    </div>
  );
}

/** Um CD que se perde antes disso conta como perda seguida; com LOST_GIVE_UP seguidas, vale o CD simples. */
const LOST_QUICK_MS = 15_000;
const LOST_GIVE_UP = 3;

/**
 * CD holográfico (WebGL2 no toque, WebGPU no resto): inclina com o ponteiro, vira com um clique, gira tocando.
 * Com `stage`, o player escolhido em Ajustes > Personalização (players/), no mesmo lugar e com o mesmo controle.
 */
function HoloDiscView({ song, playing, onFail, stage }: { song: LibrarySong; playing: boolean; onFail: () => void; stage?: Stage }) {
  const host = useRef<HTMLSpanElement>(null);
  const ctl = useRef<HoloDisc | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  // muda a cada CD criado: a capa, o play e o progresso vão para o CD novo
  const [made, setMade] = useState(0);
  // muda quando o CD parou de desenhar (GPU perdida, worker caído): o efeito abaixo cria outro
  const [round, setRound] = useState(0);
  const quickLosses = useRef(0);
  const { time, duration } = usePlayerTime();
  const reduced = useReducedMotion() ?? false;
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const label = discLabel(song.title, stage);
  const labelRef = useRef(label);
  labelRef.current = label;
  // as teclas do CD player fazem o mesmo que os botões da tela; o visor mostra a posição na fila
  const player = usePlayer();
  const trackRef = useRef(1);
  trackRef.current = player.index >= 0 ? player.index + 1 : 1;
  const signalRef = useRef<(s: DiscSignal) => void>(() => {});
  signalRef.current = (s) => {
    if ("key" in s) pressKey(s.key, player);
  };

  useEffect(() => {
    let alive = true;
    let stopWaiting = () => {};
    const el = host.current;
    if (!el) return;
    // o canvas nasce aqui, e não no JSX: no worker ele é transferido e não serve para uma segunda vez
    // (efeito repetido do StrictMode, movimento reduzido trocado, volta para a thread principal)
    const mine: HTMLCanvasElement[] = [];
    const frame = stage && frameOf(stage);
    // o canvas de um player passa da caixa (a sombra, a tampa aberta): o ponteiro conta só na caixa, nesta camada
    // por cima dele, e os botões em volta continuam clicáveis
    const hit = frame ? el.ownerDocument.createElement("span") : undefined;
    if (hit) {
      hit.className = "holo-disc-hit";
      hit.setAttribute("aria-hidden", "true");
    }
    const make = () => {
      const c = el.ownerDocument.createElement("canvas");
      c.className = "holo-disc";
      // o player novo pode passar da caixa do CD (a sombra faz parte dele)
      if (frame) {
        c.classList.add("is-player");
        Object.assign(c.style, frameCss(frame));
      }
      c.setAttribute("aria-label", labelRef.current);
      mine.push(c);
      if (alive) {
        if (hit) el.replaceChildren(c, hit);
        else el.replaceChildren(c);
        canvas.current = c;
      }
      return c;
    };
    mountDisc(make, { reducedMotion: reduced, stage, backdrop: stage && silkBackdrop(), hitArea: hit, onSignal: (s) => signalRef.current(s) })
      .then((disc) => {
        if (!alive) return disc.dispose();
        ctl.current = disc;
        canvas.current?.classList.add("is-ready");
        setMade((n) => n + 1);
        const madeAt = Date.now();
        void disc.lost?.then(() => {
          if (!alive) return;
          // perdas seguidas logo depois de criar: a GPU não está aguentando, fica o CD simples
          quickLosses.current = Date.now() - madeAt < LOST_QUICK_MS ? quickLosses.current + 1 : 1;
          if (quickLosses.current >= LOST_GIVE_UP) return failRef.current();
          // com o app no fundo, o Android tiraria a GPU do CD novo também: ele nasce quando a tela volta
          stopWaiting = whenVisible(() => setRound((n) => n + 1), el.ownerDocument);
        });
      })
      .catch(() => alive && failRef.current());
    return () => {
      alive = false;
      stopWaiting();
      ctl.current?.dispose();
      ctl.current = null;
      canvas.current = null;
      for (const c of mine) c.remove();
      hit?.remove();
    };
  }, [reduced, round]);

  useEffect(() => {
    canvas.current?.setAttribute("aria-label", label);
  }, [label]);
  // a capa ainda não está no disco: a troca por gesto espera isto, com o CD fora da tela, antes de trazê-lo
  const coverShown = useRef<Promise<void> | undefined>(undefined);
  const coverAsk = useRef(0);
  // O clique que viraria o disco depois do arraste é engolido pelo `useDrag` (captura), e a inclinação
  // para enquanto `data-dragging` está no host (ver `bindPointer`).
  // `useArtSwipe` troca a música dentro de um `flushSync`: o efeito de layout roda ali mesmo, e a capa nova é pedida
  // ainda com o CD fora da tela (`phase` = "hidden"), para entrar seca, sem a volta
  const { phase } = useArtSwipe(host, song.id, () => coverShown.current);
  useLayoutEffect(() => {
    const disc = ctl.current;
    if (!disc) return;
    const how = {
      instantMs: phase.current === "hidden" ? COVER_HOLD_MS : undefined,
      label: { title: song.title, artist: song.artist, track: trackRef.current, duration: song.duration, format: formatBadge(song.size, song.duration) },
      backdrop: stage ? silkBackdrop() : undefined,
    };
    const url = song.has_cover ? coverUrl(song.id) : null;
    const ask = ++coverAsk.current;
    // um player novo tira as cores das amostras lidas aqui na página (nowplaying/coverSamples.ts); se a música mudar
    // enquanto elas são lidas, este pedido sai: o da música nova é quem vale
    const shown =
      stage && url
        ? readCoverSamples(url).then(
            (samples) => (ask === coverAsk.current && ctl.current === disc ? disc.setCover(url, colorsOf(song.id), { ...how, samples }) : undefined),
            () => (ask === coverAsk.current && ctl.current === disc ? disc.setCover(url, colorsOf(song.id), how) : undefined),
          )
        : disc.setCover(url, colorsOf(song.id), how);
    coverShown.current = shown;
    void shown.then(() => {
      if (coverShown.current === shown) coverShown.current = undefined;
    });
  }, [made, song, phase]);
  useEffect(() => ctl.current?.setPlaying(playing), [made, playing]);
  useEffect(() => ctl.current?.setProgress(duration ? time / duration : 0), [made, time, duration]);

  return <span ref={host} className="holo-disc-host" />;
}

/**
 * Celular: o CD (ou a capa, no modo economia) segue o dedo para o lado; ao soltar com decisão, sai, troca a
 * música fora da tela e volta do lado oposto já com a capa nova. `ready` é a capa nova ainda a caminho: o CD
 * espera, escondido, até ela chegar (no máximo `COVER_HOLD_MS`).
 */
function useArtSwipe(host: React.RefObject<HTMLElement | null>, songId: string, ready: () => PromiseLike<unknown> | undefined) {
  const phone = usePhone();
  const { next, prev } = usePlayer();
  const { settle, swap, phase } = useSlideSwap(host, { out: 120, inFrom: 120, unit: "%", songId, hold: COVER_HOLD_MS, ready });
  useDrag(host, {
    enabled: phone,
    axes: "x",
    onStart: settle,
    onMove: (dx) => {
      if (host.current) host.current.style.transform = `translateX(${dx}px)`;
    },
    onEnd: (r) => {
      const el = host.current;
      if (!el) return;
      const act = discSwipe(r, el.clientWidth);
      if (act !== "next" && act !== "prev") {
        el.style.transform = "";
        return;
      }
      el.style.transform = ""; // com movimento reduzido a troca é no lugar; senão a saída parte daqui
      swap(act, act === "next" ? next : prev);
    },
  });
  return { phase };
}

/** Modo economia: a capa quadrada e parada no lugar do CD, sem GPU nem animação (desliza com o dedo no celular). */
function StillCover({ song }: { song: LibrarySong }) {
  const host = useRef<HTMLSpanElement>(null);
  const img = useRef<HTMLImageElement>(null);
  // a capa nova decodificada antes de a capa voltar para a tela (sem capa, volta na hora)
  useArtSwipe(host, song.id, () => img.current?.decode());
  const [a, b] = colorsOf(song.id);
  return (
    <span ref={host} className="still-cover-host">
      <span className="still-cover" style={song.has_cover ? undefined : { background: `linear-gradient(135deg, ${a}, ${b})` }}>
        {song.has_cover && <img ref={img} src={coverUrl(song.id)} alt={`Capa de ${song.title}`} draggable={false} decoding="async" />}
      </span>
    </span>
  );
}

/**
 * O CD da música atual: holográfico com GPU (WebGL2 ou WebGPU), em CSS sem; no modo economia, a capa parada.
 * `onPlayer` diz se o player escolhido está mesmo desenhado (com a GPU falhando fica o CD de CSS).
 */
export function Art({ song, playing, compact = false, onPlayer }: { song: LibrarySong; playing: boolean; compact?: boolean; onPlayer?: (drawn: boolean) => void }) {
  const [gpu, setGpu] = useState(canDrawDisc);
  const [saving] = useEconomy();
  // o player escolhido vale na tela Tocando agora; o mini player continua com o CD de hoje
  const look = useLook();
  // a fita fica deitada no computador e em pé no celular
  const phone = usePhone();
  const stage = compact ? undefined : stageOf(look, phone);
  const drawn = !saving && gpu;
  const hasPlayer = drawn && !!stage;
  const onPlayerRef = useRef(onPlayer);
  onPlayerRef.current = onPlayer;
  useEffect(() => onPlayerRef.current?.(hasPlayer), [hasPlayer]);
  return (
    <div className={`np-art ${compact ? "is-compact" : ""} ${hasPlayer ? "has-player" : ""}`}>
      {saving ? (
        <StillCover song={song} />
      ) : gpu ? (
        <HoloDiscView key={stage ? stageKey(stage) : "classic"} song={song} playing={playing} onFail={() => setGpu(false)} stage={stage} />
      ) : (
        <CssDisc song={song} playing={playing} />
      )}
    </div>
  );
}

/** Embaralhar, anterior, tocar/pausar, próxima e repetir: os mesmos botões no desktop e no celular. `children` segue na mesma linha (tela cheia). */
function NpControls({ children }: { children?: React.ReactNode }) {
  const p = usePlayer();
  return (
    <div className="np-controls">
      <button type="button" className={`player-btn ${p.shuffle ? "is-on" : ""}`} aria-label="Aleatório" aria-pressed={p.shuffle} onClick={p.toggleShuffle}>
        <Icon name="shuffle" size={17} />
      </button>
      <button type="button" className="player-btn np-skip" aria-label="Anterior" onClick={p.prev}>
        <Icon name="skipBack" size={18} />
      </button>
      <button type="button" className="player-btn play-btn np-play" aria-label={p.playing ? "Pausar" : "Tocar"} onClick={p.toggle}>
        <IconSwap off="play" on="pause" active={p.playing} size={22} />
      </button>
      <button
        type="button"
        className="player-btn np-skip"
        aria-label="Próxima"
        onClick={p.next}
        disabled={p.index >= p.queue.length - 1 && p.repeat !== "all"}
      >
        <Icon name="skipForward" size={18} />
      </button>
      <button
        type="button"
        className={`player-btn ${p.repeat !== "off" ? "is-on" : ""}`}
        aria-label={p.repeat === "off" ? "Repetir: desligado" : p.repeat === "all" ? "Repetir: a fila" : "Repetir: esta música"}
        onClick={p.cycleRepeat}
      >
        <IconSwap off="repeat" on="repeatOne" active={p.repeat === "one"} size={17} />
      </button>
      {children}
    </div>
  );
}

/** Fechar a tela cheia, com o Esc à vista (sem estado, para o teste). */
export function NpFechar({ onClose }: { onClose?: () => void }) {
  return (
    <button type="button" className="player-btn np-close" aria-label="Fechar Tocando agora" aria-keyshortcuts="Escape" title={ANDROID ? "Fechar" : "Fechar (Esc)"} onClick={onClose}>
      <Icon name="chevronDown" size={22} />
      <span>Fechar</span>
      {!ANDROID && <kbd>Esc</kbd>}
    </button>
  );
}

interface MenuProps {
  onDetails: (byKey: boolean) => void;
  onLyrics: (byKey: boolean) => void;
  onMini?: (byKey: boolean) => void;
}

/** Os itens do "⋯" da tela cheia (sem estado, para o teste). Cada um diz se foi escolhido pelo teclado. */
export function NpMoreMenu({ onDetails, onLyrics, onMini }: MenuProps) {
  return (
    <motion.div
      className="np-more-menu glass"
      role="menu"
      aria-label="Mais opções"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.18, ease: EASE_OUT } }}
      exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_IN } }}
    >
      <button type="button" role="menuitem" className="song-menu-item" autoFocus onClick={(e) => onDetails(e.detail === 0)}>
        <Icon name="info" size={16} /> Detalhes
      </button>
      <button type="button" role="menuitem" className="song-menu-item" onClick={(e) => onLyrics(e.detail === 0)}>
        <Icon name="lyrics" size={16} /> Letra inteira
      </button>
      {onMini && (
        <button type="button" role="menuitem" className="song-menu-item" title="Fica por cima das outras janelas" onClick={(e) => onMini(e.detail === 0)}>
          <Icon name="pip" size={16} /> Mini player
        </button>
      )}
    </motion.div>
  );
}

interface TopProps {
  onClose?: () => void;
  /** `opener` é o botão que recebe o foco quando os Detalhes fecharem; com o ponteiro, nenhum */
  onDetails: (opener: HTMLElement | null) => void;
  onLyrics: (byKey: boolean) => void;
  onMini?: () => void;
}

/**
 * O alto da tela cheia: Fechar num canto e o "⋯" no outro. O menu fecha com um clique fora e com Esc (que fecha só ele).
 * O foco só volta ao ⋯ pelo teclado: depois de um clique, o próximo espaço reabriria o menu em vez de tocar ou pausar.
 */
export function NpTop({ onClose, onDetails, onLyrics, onMini }: TopProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = usePopover(open, setOpen, anchor, button, false);
  // fechar com o ponteiro: o item que está saindo (ou o próprio ⋯) também não pode ficar com o foco
  const letGo = () => {
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  // o item escolhido sai junto com o menu: pelo teclado, o foco volta ao ⋯ antes
  const pick = (byKey: boolean, run: (opener: HTMLElement | null) => void) => {
    if (byKey) close();
    else letGo();
    run(byKey ? button.current : null);
  };
  return (
    <div className="np-toolbar">
      <NpFechar onClose={onClose} />
      <div className="menu-anchor" ref={anchor}>
        <button ref={button} type="button" className="player-btn" aria-label="Mais opções" aria-haspopup="menu" aria-expanded={open} title="Mais opções" onClick={(e) => (open && e.detail !== 0 ? letGo() : setOpen((o) => !o))}>
          <Icon name="more" size={22} />
        </button>
        <AnimatePresence>
          {open && (
            <NpMoreMenu
              onDetails={(byKey) => pick(byKey, onDetails)}
              onLyrics={(byKey) => pick(byKey, () => onLyrics(byKey))}
              onMini={onMini && ((byKey) => pick(byKey, onMini))}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/**
 * O cartão da letra da tela cheia: a linha anterior, a atual e a próxima (antes da primeira, ou sem sincronia, o
 * começo, sem nenhuma atual); um clique abre a letra inteira. Sem letra, o aviso ocupa as mesmas três linhas, para
 * a coluna não pular na troca de música. As linhas rolam de uma para a outra (LyricRoll). Lê o tempo, como o
 * cartão do celular: só ele redesenha a cada tique.
 */
function NpLetra({ id, focus, onOpen }: { id: string; focus: boolean; onOpen: (byKey: boolean) => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const text = state.status === "ok" && !state.lyrics.instrumental ? state.lyrics : null;
  const lines = text ? text.lines.filter((l) => l.text.trim()) : [];
  const at = text?.synced ? activeLine(lines, time) : -1;
  let note: string | undefined;
  if (state.status === "loading") note = "Buscando a letra…";
  else if (state.status === "none") note = state.message;
  else if (state.lyrics.instrumental) note = "Instrumental.";
  return (
    <button type="button" className="np-letra soft-card" title="Abrir a letra inteira" autoFocus={focus} onClick={(e) => onOpen(e.detail === 0)}>
      <span className="np-letra-head">
        <span>Letra</span>
        <Icon name="chevronRight" size={14} />
      </span>
      <LyricRoll className="np-letra-lines" of={state} lines={lines.map((l) => l.text)} at={at} rows={3} before={1} note={note} />
    </button>
  );
}

interface InfoProps {
  song: LibrarySong;
  /** de onde a fila veio */
  context: string;
  /** a letra inteira no lugar do cartão */
  lyrics: boolean;
  /** a troca entre os dois veio do teclado: o foco vai para o botão que a desfaz */
  focusLyrics: boolean;
  onLyrics: (open: boolean, byKey: boolean) => void;
  onQueue: () => void;
}

/**
 * A coluna da direita da tela cheia: de onde a música toca, título, artista, selo, progresso, controles, volume e a
 * letra. A música vem de fora, e não de p.current: fechar o player (o X da barra) zera a música atual, e a tela
 * ainda fica visível durante a animação de saída. Lendo p.current aqui, dava erro nesse instante.
 */
export function Info({ song, context, lyrics, focusLyrics, onLyrics, onQueue }: InfoProps) {
  const p = usePlayer();
  const lib = useLibrary();
  const [sleepOpen, setSleepOpen] = useState(false);
  const sleepAnchor = useRef<HTMLDivElement>(null);
  const sleepButton = useRef<HTMLButtonElement>(null);
  const closeSleep = usePopover(sleepOpen, setSleepOpen, sleepAnchor, sleepButton);
  const fav = lib.favorites.has(song.id);
  const from = `Tocando de ${context || "Biblioteca"}`;
  const artist = song.artist || "Artista desconhecido";
  return (
    <div className="np-info">
      <span className="eyebrow" title={from}>
        {from}
      </span>
      <h2 className="np-title" title={song.title}>
        {song.title}
      </h2>
      <p className="np-artist muted" title={artist}>
        {artist}
      </p>
      <span className="np-badge num">{formatBadge(song.size, song.duration)}</span>
      {p.error && <p className="tone-danger small">{p.error}</p>}
      <div className="np-progress">
        <Progress key={song.id} remaining />
      </div>
      <NpControls>
        <div className="np-extra">
          <button
            type="button"
            className={`player-btn ${fav ? "is-on" : ""}`}
            aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
            aria-pressed={fav}
            title={fav ? "Favorita" : "Favoritar"}
            onClick={() => void lib.toggleFavorite(song.id)}
          >
            <IconSwap off="heart" on="heartFill" active={fav} size={22} />
          </button>
          <button type="button" className="player-btn" aria-label="Fila" title="Fila" onClick={onQueue}>
            <Icon name="queue" size={22} />
          </button>
          {/* na janela estreita o mini não tem timer: é aqui que ele aparece ligado e se desliga */}
          <div className="menu-anchor" ref={sleepAnchor}>
            <button
              ref={sleepButton}
              type="button"
              className={`player-btn ${p.sleep ? "is-on" : ""}`}
              aria-label="Timer para dormir"
              aria-expanded={sleepOpen}
              title={p.sleep ? "Timer para dormir: ligado" : "Timer para dormir"}
              onClick={() => setSleepOpen((o) => !o)}
            >
              <Icon name="timer" size={22} />
            </button>
            <AnimatePresence>
              {sleepOpen && (
                <motion.div className="menu-wrap" {...popoverMotion}>
                  <SleepMenu onDone={closeSleep} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </NpControls>
      <div className="np-volume">
        <VolumeControl />
      </div>
      {lyrics ? (
        <div className="np-lyrics soft-card">
          <div className="np-letra-head">
            <span>Letra</span>
            <button type="button" className="np-voltar" autoFocus={focusLyrics} onClick={(e) => onLyrics(false, e.detail === 0)}>
              <Icon name="chevronLeft" size={14} />
              Voltar
            </button>
          </div>
          <LyricsView />
        </div>
      ) : (
        <NpLetra id={song.id} focus={focusLyrics} onOpen={(byKey) => onLyrics(true, byKey)} />
      )}
    </div>
  );
}

interface NowPlayingProps {
  open: boolean;
  onClose: () => void;
  onMini?: () => void;
  lyricsFirst?: boolean;
}

/** No lugar da Tocando agora, se ela quebrar: a música continua tocando, e o botão fecha a tela. */
function NowPlayingError({ onClose }: { onClose: () => void }) {
  return (
    <div className="np-overlay np-error-overlay" role="alert">
      <div className="panel glass pane np-error">
        <h2>Não deu para mostrar a tela Tocando agora</h2>
        <p className="muted">A música continua tocando. Feche esta tela; ao abrir de novo, ela tenta outra vez.</p>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Fechar
        </button>
      </div>
    </div>
  );
}

/**
 * Tela "Tocando agora": capa com o CD, a música atual, letra e fila. Se algo dela quebrar, aparece um
 * aviso com o botão Fechar, em vez de a interface inteira ficar em branco. Fechada, a tela não mostra
 * nada (nem o aviso); aberta de novo, tenta outra vez.
 */
export function NowPlaying(props: NowPlayingProps) {
  const show = props.open && !!usePlayer().current;
  useEffect(() => {
    if (!show) return;
    setImmersive(true);
    return () => setImmersive(false);
  }, [show]);
  return (
    <ErrorBoundary resetKey={show} fallback={show ? <NowPlayingError onClose={props.onClose} /> : null}>
      <NowPlayingView {...props} />
    </ErrorBoundary>
  );
}

/**
 * O cartão da letra do celular: a linha da vez (letra sincronizada) e a seguinte, que rolam como no computador
 * (LyricRoll); um toque abre a letra inteira. É o único lugar do Tocando agora que lê o tempo (`usePlayerTime`): o contexto do tempo muda
 * várias vezes por segundo e só este componente é redesenhado por ele, não o corpo da tela.
 */
function NpLyricsCard({ id, onOpen }: { id: string; onOpen: () => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const synced = state.status === "ok" && state.lyrics.synced && !state.lyrics.instrumental;
  const lines = state.status === "ok" ? state.lyrics.lines : [];
  const at = synced ? activeLine(lines, time) : -1;
  let note: string | undefined;
  if (state.status === "loading") note = "Buscando a letra…";
  else if (state.status === "none") note = state.message;
  else if (state.lyrics.instrumental) note = "Instrumental.";
  else if (!synced) note = "Toque para ler a letra";
  // a introdução, antes da primeira linha, também é uma "linha": ♪
  const rows = ["♪", ...lines.map((l) => l.text.trim() || "♪")];
  return (
    <button type="button" className="np-lyrics-card soft-card" aria-label="Abrir a letra" onClick={onOpen}>
      <span className="np-lyrics-head">
        <span>Letra</span>
        <Icon name="chevronRight" size={14} />
      </span>
      <LyricRoll className="np-lyrics-lines" of={state} lines={rows} at={at + 1} rows={2} note={note} />
    </button>
  );
}

interface BodyProps {
  song: LibrarySong;
  /** de onde a fila veio ("Todas as músicas", o nome da playlist) */
  context: string;
  /** tela baixa (`npShort`): o cartão da letra sai e o ícone "Letra" vai para a linha de baixo */
  short: boolean;
  onClose?: () => void;
  onMini?: () => void;
  /** aberta pela prévia da letra: já mostra a letra */
  lyricsFirst?: boolean;
}

/**
 * O miolo da tela Tocando agora, sem o portal e sem a animação (exportado para teste). No celular é a
 * tela nova (topo, CD, título, barra, controles, cartão da letra e a linha de baixo, cada botão dela abre
 * uma folha); no desktop, a tela cheia com o CD ao lado da coluna da música. Não lê o tempo: ver
 * `NpLyricsCard` e `NpLetra`.
 */
export function NowPlayingBody(props: BodyProps) {
  return usePhone() ? <PhoneBody {...props} /> : <DesktopBody {...props} />;
}

function PhoneBody({ song, context, short, onClose, lyricsFirst = false }: BodyProps) {
  const p = usePlayer();
  const lib = useLibrary();
  const review = useReview();
  const [lyrics, setLyrics] = useState(lyricsFirst);
  const [queue, setQueue] = useState(false);
  const [sleep, setSleep] = useState(false);
  const menu = useSongMenu();
  const fav = lib.favorites.has(song.id);
  const glow = useCoverColor(song);
  const toggleFav = () => void lib.toggleFavorite(song.id);
  const openDetails = (e: React.MouseEvent<HTMLButtonElement>) => review.openDetails(song.id, e.currentTarget);

  return (
    <div className="np-phone" style={{ "--glow": glow } as React.CSSProperties}>
      <div className="np-handle" aria-hidden="true" />
      <div className="np-top">
        <button type="button" className="player-btn np-close" aria-label="Fechar Tocando agora" onClick={onClose}>
          <Icon name="chevronDown" size={26} />
        </button>
        <div className="np-from">
          <small>Tocando de</small>
          <b>{context || "Biblioteca"}</b>
        </div>
        <button type="button" className="player-btn" aria-label="Mais opções da música" onClick={() => menu.openAt(song, 0, 0)}>
          <Icon name="more" size={24} />
        </button>
      </div>
      <div className="np-stage">
        <Art song={song} playing={p.playing} />
      </div>
      <div className="np-head">
        <div className="np-head-text">
          <h2 className="np-title">{song.title}</h2>
          <p className="np-artist muted">{song.artist || "Artista desconhecido"}</p>
          <span className="np-badge num">{formatBadge(song.size, song.duration)}</span>
          {p.error && <p className="tone-danger small">{p.error}</p>}
        </div>
        <button
          type="button"
          className={`player-btn np-heart ${fav ? "is-on" : ""}`}
          aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
          aria-pressed={fav}
          onClick={toggleFav}
        >
          <IconSwap off="heart" on="heartFill" active={fav} size={24} />
        </button>
      </div>
      <Progress key={song.id} />
      <NpControls />
      {!short && <NpLyricsCard id={song.id} onOpen={() => setLyrics(true)} />}
      <div className="np-bottom">
        {short && (
          <button type="button" className="player-btn" aria-label="Letra" onClick={() => setLyrics(true)}>
            <Icon name="lyrics" size={22} />
          </button>
        )}
        <button type="button" className="player-btn" aria-label="Fila" onClick={() => setQueue(true)}>
          <Icon name="queue" size={22} />
        </button>
        <button type="button" className={`player-btn ${p.sleep ? "is-on" : ""}`} aria-label="Timer para dormir" onClick={() => setSleep(true)}>
          <Icon name="timer" size={22} />
        </button>
        <button type="button" className="player-btn" aria-label="Detalhes da música" onClick={openDetails}>
          <Icon name="info" size={22} />
        </button>
        <button type="button" className="player-btn" aria-label="Mais opções" onClick={() => menu.openAt(song, 0, 0)}>
          <Icon name="more" size={22} />
        </button>
      </div>
      <QueuePanel open={queue} onClose={() => setQueue(false)} />
      <Sheet id="lyrics" open={lyrics} tall title="Letra" sub={song.title} onClose={() => setLyrics(false)}>
        <div className="np-lyrics-sheet">
          <LyricsView />
        </div>
      </Sheet>
      <Sheet id="sleep" open={sleep} title="Timer para dormir" onClose={() => setSleep(false)}>
        <SleepMenu inSheet onDone={() => setSleep(false)} />
      </Sheet>
      {menu.element}
    </div>
  );
}

function DesktopBody({ song, context, onClose, onMini, lyricsFirst = false }: BodyProps) {
  const p = usePlayer();
  const review = useReview();
  const [lyrics, setLyrics] = useState(lyricsFirst);
  // com o mouse o foco não é movido (o espaço continua pausando); pelo teclado ele não pode se perder
  const [byKey, setByKey] = useState(false);
  const [queue, setQueue] = useState(false);
  const glow = useCoverColor(song);
  // com um player desenhado (fora do modo economia e com a GPU de pé), a arte ganha as medidas dos mockups (desk.css)
  const [saving] = useEconomy();
  const [drawn, setDrawn] = useState(canDrawDisc);
  const showLyrics = (open: boolean, key: boolean) => {
    setByKey(key);
    setLyrics(open);
  };

  return (
    <div className={`np-full ${lyrics ? "has-lyrics" : ""}`}>
      <NpTop onClose={onClose} onDetails={(opener) => review.openDetails(song.id, opener)} onLyrics={(key) => showLyrics(true, key)} onMini={onMini} />
      <QueuePanel open={queue} onClose={() => setQueue(false)} />
      <motion.section
        className={`np-cols ${!saving && drawn ? "has-player" : ""}`}
        style={{ "--glow": glow } as React.CSSProperties}
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="np-stage">
          <Art song={song} playing={p.playing} onPlayer={setDrawn} />
        </div>
        <Info song={song} context={context} lyrics={lyrics} focusLyrics={byKey} onLyrics={showLyrics} onQueue={() => setQueue(true)} />
      </motion.section>
    </div>
  );
}

/** Quanto o app espera parado, depois de abrir ou de fechar o Tocando agora, para adiantar as peças do player. */
export const PREPARE_AFTER_MS = 4000;

/**
 * Com o Tocando agora fechado e o app parado, o worker de desenho monta na CPU as peças do player escolhido
 * (players/load.ts, `preparePlayer`): a primeira abertura fica igual às seguintes (no celular, a fita
 * ia de ~2,8 s para ~1,4 s). Só a CPU do worker, sem placa: a tela não engasga. No modo economia não
 * há player; o CD solto e o vinil não têm peças guardadas.
 */
function usePreparePlayer(show: boolean) {
  const look = useLook();
  const phone = usePhone();
  const [economy] = useEconomy();
  const stage = stageOf(look, phone);
  const key = stageKey(stage);
  const skip = show || economy || stage.kind === "cd" || stage.kind === "vinyl";
  const latest = useRef(stage);
  latest.current = stage;
  useEffect(() => {
    if (skip) return;
    let idle = 0;
    const timer = setTimeout(() => {
      const go = () => drawClient.prepare(latest.current);
      if (typeof requestIdleCallback === "function") idle = requestIdleCallback(go, { timeout: PREPARE_AFTER_MS });
      else go();
    }, PREPARE_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (idle) cancelIdleCallback(idle);
    };
  }, [key, skip]);
}

function NowPlayingView({ open, onClose, onMini, lyricsFirst = false }: NowPlayingProps) {
  const p = usePlayer();
  const phone = usePhone();
  // deitado o overlay é `pan-y` (a tela rola): o navegador tomaria o gesto e mandaria `pointercancel`, então sem arraste
  const landscape = useMedia("(max-height: 500px)");
  const reduced = useReducedMotion() ?? false;
  const song = p.current;
  const show = open && !!song;
  const short = useNpShort(show);
  useBackLayer("nowplaying", show, onClose);
  usePreparePlayer(show);
  // celular: sobe de baixo (translateY, no compositor) em 420 ms com a curva da folha; com movimento
  // reduzido, só a troca de opacidade
  const slide = phone && !reduced;
  const enter = slide ? PHONE_ENTER : ENTER;
  const motionProps = slide
    ? {
        initial: { y: "100%" },
        animate: { y: 0, transition: { duration: PHONE_ENTER, ease: SHEET_EASE } },
        exit: { y: "100%", transition: { duration: PHONE_ENTER, ease: SHEET_EASE } },
      }
    : {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: ENTER, ease: EASE_OUT } },
        exit: { opacity: 0, transition: { duration: 0.22, ease: EASE_IN } },
      };

  // Arraste para baixo (celular): a tela segue o dedo por `y` (valor de movimento, sem estado do React).
  const overlay = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);
  // Sem a subida pelo `initial` (movimento reduzido), um resto de arraste não pode ficar para a próxima abertura.
  useLayoutEffect(() => {
    if (show && !slide) y.set(0);
  }, [show, slide, y]);
  // Entrando (y em "%"), não se pega a tela; `base` é onde ela estava quando o dedo a agarrou (mola em voo).
  const entering = useRef(true);
  const closing = useRef(false);
  const base = useRef(0);
  closing.current = !show;
  useLayoutEffect(() => {
    if (show) entering.current = true;
  }, [show]);
  useDrag(overlay, {
    enabled: phone && show && !landscape,
    axes: "y",
    top: ANDROID ? NP_TOP_EDGE : undefined,
    ignore: NP_DRAG_IGNORE,
    canStart: (_dx, dy, target) => !entering.current && dy > 0 && !topSheet() && !!overlay.current && target instanceof Element && startsAtTop(target, overlay.current),
    onStart: () => {
      y.stop();
      const v = y.get();
      base.current = typeof v === "number" ? v : 0;
    },
    onMove: (_dx, dy) => y.set(dragOffset(base.current, dy)),
    onEnd: (r) => {
      if (closing.current) return; // fechou no meio do arraste: a saída manda em `y`
      const el = overlay.current;
      if (el && releaseDecision(r, npCloseRule(el.clientHeight)) === "commit") {
        // `y` fica onde o dedo largou: a saída parte dali.
        onClose();
      } else {
        animate(y, 0, reduced ? { duration: 0.15, ease: "easeOut" } : { type: "spring", duration: 0.5, bounce: 0.2, velocity: r.vy * 1000 });
      }
    },
  });

  // o resto da interface esmaece enquanto a tela entra e só some de vez (fora do vidro do fundo) quando
  // ela termina de entrar; ao fechar, volta junto com a saída da tela
  useEffect(() => {
    if (!show) return;
    const root = document.documentElement;
    fadeChrome(0);
    const hide = window.setTimeout(() => (root.dataset.nowplaying = "on"), enter * 1000);
    return () => {
      window.clearTimeout(hide);
      delete root.dataset.nowplaying;
      fadeChrome(1);
    };
  }, [show, enter]);
  // Esc: com uma folha aberta ela cuida do Esc (o useDialog dela ouve na captura e o consome); sem folha, fecha a tela.
  // Quem navega por cima da tela a fecha pelo evento CLOSE_FULLSCREEN.
  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => keyAction(keyPress(e)) === "close" && npEscape(topSheet()) === "close" && onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener(CLOSE_FULLSCREEN, onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(CLOSE_FULLSCREEN, onClose);
    };
  }, [show, onClose]);

  return createPortal(
    <AnimatePresence>
      {show && song && (
        <motion.div ref={overlay} onAnimationComplete={() => (entering.current = false)} style={phone ? { y } : undefined} className={`np-overlay${phone ? " is-phone" : ""}`} role="dialog" aria-modal="true" aria-label="Tocando agora" {...motionProps}>
          <NowPlayingBody song={song} context={p.context} short={short} onClose={onClose} onMini={onMini} lyricsFirst={lyricsFirst} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
