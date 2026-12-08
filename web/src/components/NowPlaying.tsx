import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../library";
import { fadeChrome } from "../motion/chromeFade";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { canDrawDisc, type HoloDisc, mountDisc } from "../nowplaying/disc";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { useReview } from "../review/context";
import type { LibrarySong } from "../types";
import { ErrorBoundary } from "./ErrorBoundary";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { LyricsView } from "./LyricsView";
import { NpExtras } from "./NpExtras";
import { Progress } from "./PlayerBar";
import { QueuePanel } from "./QueuePanel";
import { COVERS } from "./TrackList";

export const colorsOf = (id: string): [string, string] => COVERS[parseInt(id.slice(0, 4), 16) % COVERS.length] as [string, string];

/** Entrada da tela (s): a interface por trás some de vez quando ela termina. */
const ENTER = 0.3;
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
      <NpExtras />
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

function NowPlayingView({ open, onClose, onMini, lyricsFirst = false }: NowPlayingProps) {
  const p = usePlayer();
  const lib = useLibrary();
  const review = useReview();
  const [lyrics, setLyrics] = useState(false);
  const [queue, setQueue] = useState(false);
  const song = p.current;
  const show = open && !!song;
  const fav = song ? lib.favorites.has(song.id) : false;
  const glow = useCoverColor(song);
  // aberta pela prévia da letra (cartão lateral): já mostra a letra
  useEffect(() => {
    if (open) setLyrics(lyricsFirst);
  }, [open, lyricsFirst]);

  // o resto da interface esmaece enquanto a tela entra e só some de vez (fora do vidro do fundo) quando
  // ela termina de entrar; ao fechar, volta junto com a saída da tela
  useEffect(() => {
    if (!show) return;
    const root = document.documentElement;
    fadeChrome(0);
    const hide = window.setTimeout(() => (root.dataset.nowplaying = "on"), ENTER * 1000);
    return () => {
      window.clearTimeout(hide);
      delete root.dataset.nowplaying;
      fadeChrome(1);
    };
  }, [show]);
  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, onClose]);

  return createPortal(
    <AnimatePresence>
      {show && song && (
        <motion.div
          className="np-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Tocando agora"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: ENTER, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.22, ease: EASE_IN } }}
        >
          <div className="np-toolbar">
            <div className="np-actions">
              <button
                type="button"
                className={`player-btn ${fav ? "is-on" : ""}`}
                aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
                aria-pressed={fav}
                title={fav ? "Favorita" : "Favoritar"}
                onClick={() => void lib.toggleFavorite(song.id)}
              >
                <IconSwap off="heart" on="heartFill" active={fav} size={18} />
              </button>
              <button type="button" className={`player-btn ${lyrics ? "is-on" : ""}`} aria-label="Letra" aria-pressed={lyrics} title="Letra" onClick={() => setLyrics((v) => !v)}>
                <Icon name="lyrics" size={18} />
              </button>
              <button
                type="button"
                className="player-btn"
                aria-label="Detalhes da música"
                title="Detalhes da música"
                onClick={(e) => review.openDetails(song.id, e.currentTarget)}
              >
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
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
