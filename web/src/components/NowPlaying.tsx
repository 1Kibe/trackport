import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../library";
import { fadeChrome } from "../motion/chromeFade";
import { EASE_IN, EASE_OUT, reducedMotion } from "../motion/tokens";
import { canDrawDisc, type HoloDisc, mountDisc } from "../nowplaying/disc";
import { discSwipe, dragOffset, formatBadge, npCloseRule, npEscape } from "../nowplaying/npLogic";
import { useNpShort } from "../nowplaying/useNpShort";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { useReview } from "../review/context";
import type { LibrarySong } from "../types";
import { ErrorBoundary } from "./ErrorBoundary";
import { releaseDecision } from "./gesture";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { activeLine, LyricsView, useLyrics } from "./LyricsView";
import { usePhone } from "./phone";
import { Progress } from "./PlayerBar";
import { QueuePanel, SleepMenu } from "./QueuePanel";
import { Sheet } from "./Sheet";
import { topSheet } from "./sheetStore";
import { useSongMenu } from "./SongMenu";
import { coverColors } from "./covers";
import { startsAtTop } from "./drag";
import { useDrag } from "./useDrag";
import { useMedia } from "../useMedia";
import { MINI_SLIDE_MS } from "./miniLogic";
import { useBackLayer } from "./useBackLayer";

export const colorsOf = coverColors;

/** Entrada da tela (s): a interface por trás some de vez quando ela termina. */
const ENTER = 0.3;
/** No celular a tela sobe de baixo (translateY) em 420 ms, com a curva da folha. */
const PHONE_ENTER = 0.42;
const SHEET_EASE = [0.32, 0.72, 0, 1] as const;
/** O arraste para baixo não começa em botões, links, campos, sliders nem no CD (que tem o gesto dele). */
const NP_DRAG_IGNORE = "button, a, input, select, textarea, [role=slider], .holo-disc";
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
    const img = new Image();
    // Ler pixels de um canvas na GPU faz a página esperar a GPU, ocupada com a seda e o CD (na troca de
    // faixa, de 245 a 514 ms): a capa é reduzida a 12×12 antes e lida de um canvas na memória.
    img.onload = async () => {
      try {
        const bmp = await createImageBitmap(img, { resizeWidth: 12, resizeHeight: 12, resizeQuality: "medium" });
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
    };
    img.src = coverUrl(song.id);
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

/** CD holográfico (WebGL2 no toque, WebGPU no resto): inclina com o ponteiro, vira com um clique, gira tocando. */
function HoloDiscView({ song, playing, onFail }: { song: LibrarySong; playing: boolean; onFail: () => void }) {
  const host = useRef<HTMLSpanElement>(null);
  const ctl = useRef<HoloDisc | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  // muda a cada CD criado: a capa, o play e o progresso vão para o CD novo
  const [made, setMade] = useState(0);
  const { time, duration } = usePlayerTime();
  const reduced = useReducedMotion() ?? false;
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const label = `CD de ${song.title}. Clique para virar o disco.`;
  const labelRef = useRef(label);
  labelRef.current = label;

  useEffect(() => {
    let alive = true;
    const el = host.current;
    if (!el) return;
    // o canvas nasce aqui, e não no JSX: no worker ele é transferido e não serve para uma segunda vez
    // (efeito repetido do StrictMode, movimento reduzido trocado, volta para a thread principal)
    const mine: HTMLCanvasElement[] = [];
    const make = () => {
      const c = el.ownerDocument.createElement("canvas");
      c.className = "holo-disc";
      c.title = "Clique para virar o disco";
      c.setAttribute("aria-label", labelRef.current);
      mine.push(c);
      if (alive) {
        el.replaceChildren(c);
        canvas.current = c;
      }
      return c;
    };
    mountDisc(make, { reducedMotion: reduced })
      .then((disc) => {
        if (!alive) return disc.dispose();
        ctl.current = disc;
        canvas.current?.classList.add("is-ready");
        setMade((n) => n + 1);
      })
      .catch(() => alive && failRef.current());
    return () => {
      alive = false;
      ctl.current?.dispose();
      ctl.current = null;
      canvas.current = null;
      for (const c of mine) c.remove();
    };
  }, [reduced]);

  useEffect(() => {
    canvas.current?.setAttribute("aria-label", label);
  }, [label]);
  useEffect(() => {
    ctl.current?.setCover(song.has_cover ? coverUrl(song.id) : null, colorsOf(song.id));
  }, [made, song]);
  useEffect(() => ctl.current?.setPlaying(playing), [made, playing]);
  useEffect(() => ctl.current?.setProgress(duration ? time / duration : 0), [made, time, duration]);

  // Celular: o CD segue o dedo para o lado; ao soltar com decisão, sai, troca a música e volta do lado oposto.
  // O clique que viraria o disco depois do arraste é engolido pelo `useDrag` (captura), e a inclinação
  // para enquanto `data-dragging` está no host (ver `bindPointer`).
  const phone = usePhone();
  const { next, prev } = usePlayer();
  const songId = useRef(song.id);
  songId.current = song.id;
  const slide = useRef<{ timers: number[]; finish: () => void; cancel: () => void } | null>(null);
  const settle = () => {
    slide.current?.finish();
    slide.current = null;
  };
  // desmontou no meio da troca: solta os temporizadores e os estilos, sem trocar de música
  useEffect(
    () => () => {
      slide.current?.cancel();
      slide.current = null;
    },
    [],
  );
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
      const go = act === "next" ? next : act === "prev" ? prev : null;
      if (!go) {
        el.style.transform = "";
        return;
      }
      if (reducedMotion()) {
        el.style.transform = "";
        return go();
      }
      // sai para o lado do gesto; troca a música; volta do lado oposto
      const sign = act === "next" ? -1 : 1;
      let fired = false;
      const shownId = song.id;
      const fire = () => {
        if (fired) return;
        fired = true;
        // a música já mudou por fora (acabou, outro controle): não pula mais uma
        if (songId.current === shownId) go();
      };
      const clear = () => {
        el.style.transition = "";
        el.style.transform = "";
        el.style.opacity = "";
      };
      const timers: number[] = [];
      el.style.transform = `translateX(${sign * 120}%)`;
      el.style.opacity = "0";
      timers.push(
        window.setTimeout(() => {
          fire();
          el.style.transition = "none";
          el.style.transform = `translateX(${-sign * 120}%)`;
          void el.offsetWidth; // fixa o ponto de partida antes de religar a transição
          el.style.transition = "";
          el.style.transform = "";
          el.style.opacity = "";
          timers.push(window.setTimeout(() => (slide.current = null), MINI_SLIDE_MS));
        }, MINI_SLIDE_MS),
      );
      slide.current = {
        timers,
        finish: () => {
          timers.forEach(window.clearTimeout);
          fire();
          clear();
        },
        cancel: () => {
          timers.forEach(window.clearTimeout);
          clear();
        },
      };
    },
  });

  return <span ref={host} className="holo-disc-host" />;
}

/** O CD da música atual: holográfico com GPU (WebGL2 ou WebGPU), em CSS sem. */
export function Art({ song, playing, compact = false }: { song: LibrarySong; playing: boolean; compact?: boolean }) {
  const [gpu, setGpu] = useState(canDrawDisc);
  return (
    <div className={`np-art ${compact ? "is-compact" : ""}`}>
      {gpu ? <HoloDiscView song={song} playing={playing} onFail={() => setGpu(false)} /> : <CssDisc song={song} playing={playing} />}
    </div>
  );
}

/** Embaralhar, anterior, tocar/pausar, próxima e repetir: os mesmos botões no desktop e no celular. */
function NpControls() {
  const p = usePlayer();
  return (
    <div className="np-controls">
      <button type="button" className={`player-btn ${p.shuffle ? "is-on" : ""}`} aria-label="Aleatório" aria-pressed={p.shuffle} onClick={p.toggleShuffle}>
        <Icon name="shuffle" size={17} />
      </button>
      <button type="button" className="player-btn" aria-label="Anterior" onClick={p.prev}>
        <Icon name="skipBack" size={18} />
      </button>
      <button type="button" className="player-btn play-btn np-play" aria-label={p.playing ? "Pausar" : "Tocar"} onClick={p.toggle}>
        <IconSwap off="play" on="pause" active={p.playing} size={22} />
      </button>
      <button
        type="button"
        className="player-btn"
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
    </div>
  );
}

/**
 * A música vem de fora, e não de p.current: fechar o player (o X da barra) zera a música atual, e a tela
 * ainda fica visível durante a animação de saída. Lendo p.current aqui, dava erro nesse instante.
 */
export function Info({ song, lyrics }: { song: LibrarySong; lyrics: boolean }) {
  const p = usePlayer();
  const next = p.queue[p.index + 1];
  return (
    <div className="np-info">
      <span className="eyebrow">Tocando agora</span>
      <h2 className="np-title">{song.title}</h2>
      <p className="np-artist muted">{song.artist || "Artista desconhecido"}</p>
      {song.album && <p className="faint small">{song.album}</p>}
      {p.error && <p className="tone-danger small">{p.error}</p>}
      <Progress key={song.id} />
      <NpControls />
      {lyrics ? (
        <div className="np-lyrics">
          <LyricsView />
        </div>
      ) : (
        next && (
          <p className="small faint np-next">
            A seguir: <span className="muted">{next.title}</span>
            {next.artist ? ` · ${next.artist}` : ""}
          </p>
        )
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
  return (
    <ErrorBoundary resetKey={show} fallback={show ? <NowPlayingError onClose={props.onClose} /> : null}>
      <NowPlayingView {...props} />
    </ErrorBoundary>
  );
}

/**
 * O cartão da letra do celular: a linha da vez (letra sincronizada) e a seguinte; um toque abre a letra
 * inteira. É o único lugar do Tocando agora que lê o tempo (`usePlayerTime`): o contexto do tempo muda
 * várias vezes por segundo e só este componente é redesenhado por ele, não o corpo da tela.
 */
function NpLyricsCard({ id, onOpen }: { id: string; onOpen: () => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const synced = state.status === "ok" && state.lyrics.synced && !state.lyrics.instrumental;
  const lines = state.status === "ok" ? state.lyrics.lines : [];
  const at = synced ? activeLine(lines, time) : -1;
  let now = "";
  let after = "";
  if (state.status === "loading") now = "Buscando a letra…";
  else if (state.status === "none") now = state.message;
  else if (state.lyrics.instrumental) now = "Instrumental.";
  else if (!synced) now = "Toque para ler a letra";
  else {
    now = at >= 0 ? lines[at].text || "♪" : "♪";
    after = lines[at + 1]?.text ?? "";
  }
  return (
    <button type="button" className="np-lyrics-card soft-card" aria-label="Abrir a letra" onClick={onOpen}>
      <span className="np-lyrics-head">
        <span>Letra</span>
        <Icon name="chevronRight" size={14} />
      </span>
      <b className="np-lyrics-now">{now}</b>
      {after && <span className="np-lyrics-next">{after}</span>}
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
 * uma folha); no desktop, a barra de ferramentas e o cartão de sempre. Não lê o tempo: ver `NpLyricsCard`.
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

function DesktopBody({ song, onClose, onMini, lyricsFirst = false }: BodyProps) {
  const p = usePlayer();
  const lib = useLibrary();
  const review = useReview();
  const [lyrics, setLyrics] = useState(lyricsFirst);
  const [queue, setQueue] = useState(false);
  const fav = lib.favorites.has(song.id);
  const glow = useCoverColor(song);
  const toggleFav = () => void lib.toggleFavorite(song.id);
  const openDetails = (e: React.MouseEvent<HTMLButtonElement>) => review.openDetails(song.id, e.currentTarget);

  return (
    <>
      <div className="np-toolbar">
        <div className="np-actions">
          <button
            type="button"
            className={`player-btn ${fav ? "is-on" : ""}`}
            aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
            aria-pressed={fav}
            title={fav ? "Favorita" : "Favoritar"}
            onClick={toggleFav}
          >
            <IconSwap off="heart" on="heartFill" active={fav} size={18} />
          </button>
          <button type="button" className={`player-btn ${lyrics ? "is-on" : ""}`} aria-label="Letra" aria-pressed={lyrics} title="Letra" onClick={() => setLyrics((v) => !v)}>
            <Icon name="lyrics" size={18} />
          </button>
          <button type="button" className="player-btn" aria-label="Detalhes da música" title="Detalhes da música" onClick={openDetails}>
            <Icon name="info" size={18} />
          </button>
          <button type="button" className="player-btn" aria-label="Fila" title="Fila" onClick={() => setQueue(true)}>
            <Icon name="queue" size={18} />
          </button>
          {onMini && (
            <button type="button" className="player-btn" aria-label="Mini player" title="Mini player (fica por cima das outras janelas)" onClick={onMini}>
              <Icon name="pip" size={18} />
            </button>
          )}
        </div>
        <button type="button" className="player-btn np-close" aria-label="Fechar Tocando agora" title="Fechar (Esc)" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <QueuePanel open={queue} onClose={() => setQueue(false)} />
      <motion.section
        className={`np-card ${lyrics ? "has-lyrics" : ""}`}
        style={{ "--glow": glow } as React.CSSProperties}
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="np-stage">
          <Art song={song} playing={p.playing} />
        </div>
        <Info song={song} lyrics={lyrics} />
      </motion.section>
    </>
  );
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
  // Esc: com uma folha aberta ela cuida do Esc (o useDialog dela ouve na captura e o consome); sem folha, fecha a tela
  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && npEscape(topSheet()) === "close" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
