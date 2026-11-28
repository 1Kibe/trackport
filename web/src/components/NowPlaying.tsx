import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import type { CdKey, CdPlayer, CdTrack } from "../nowplaying/cdPlayer";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import type { LibrarySong } from "../types";
import { useLibrary } from "../library";
import { Icon } from "./Icon";
import { LyricsView } from "./LyricsView";
import { Progress } from "./PlayerBar";
import { QueuePanel } from "./QueuePanel";
import { COVERS } from "./TrackList";

type Mode = "3d" | "simples";
const MODE_KEY = "trackport:cd-mode";

export function savedMode(): Mode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === "3d" || m === "simples") return m;
  } catch {
    /* sem armazenamento */
  }
  // sem WebGL 2 não há 3D
  try {
    return document.createElement("canvas").getContext("webgl2") ? "3d" : "simples";
  } catch {
    return "simples";
  }
}

export const colorsOf = (id: string): [string, string] => COVERS[parseInt(id.slice(0, 4), 16) % COVERS.length] as [string, string];

function toTrack(song: LibrarySong): CdTrack {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    cover: song.has_cover ? coverUrl(song.id) : null,
    colors: colorsOf(song.id),
  };
}

/** Ações das teclas do toca-CDs (as mesmas no 3D e no simples). */
function useKeys(onEject: () => void) {
  const p = usePlayer();
  return (key: CdKey) => {
    if (key === "prev") p.prev();
    else if (key === "next") p.next();
    else if (key === "play") p.toggle();
    else if (key === "stop") {
      if (p.playing) p.toggle();
      p.seek(0);
    } else onEject();
  };
}

const KEY_LABEL: Record<CdKey, string> = {
  prev: "Anterior",
  play: "Tocar ou pausar",
  next: "Próxima",
  stop: "Parar",
  eject: "Ejetar (fechar)",
};
const KEY_ICON: Record<CdKey, Parameters<typeof Icon>[0]["name"]> = {
  prev: "skipBack",
  play: "play",
  next: "skipForward",
  stop: "stop",
  eject: "eject",
};

/** Palco 3D (three.js, carregado só aqui). */
export function CdStage({ onEject }: { onEject: () => void }) {
  const p = usePlayer();
  const { time, duration } = usePlayerTime();
  const reduced = useReducedMotion() ?? false;
  const canvas = useRef<HTMLCanvasElement>(null);
  const ctl = useRef<CdPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const keys = useKeys(onEject);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const volRef = useRef(p.setVolume);
  volRef.current = p.setVolume;
  const analyserRef = useRef(p.analyser);
  analyserRef.current = p.analyser;

  useEffect(() => {
    let alive = true;
    import("../nowplaying/cdPlayer")
      .then(({ createCdPlayer }) => {
        if (!alive || !canvas.current) return;
        ctl.current = createCdPlayer(canvas.current, {
          reducedMotion: reduced,
          onKey: (k) => keysRef.current(k),
          onVolume: (v) => volRef.current(v),
          level: (() => {
            let bins: Uint8Array<ArrayBuffer> | null = null;
            return () => {
              const a = analyserRef.current();
              if (!a) return 0.45; // sem Web Audio: brilho fixo
              if (!bins || bins.length !== a.frequencyBinCount) bins = new Uint8Array(a.frequencyBinCount);
              a.getByteFrequencyData(bins);
              let sum = 0;
              for (let i = 1; i < 24; i++) sum += bins[i];
              return Math.min(1, (sum / (23 * 255)) * 1.4);
            };
          })(),
        });
        setReady(true);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      ctl.current?.dispose();
      ctl.current = null;
    };
  }, [reduced]);

  useEffect(() => ctl.current?.setPlaying(p.playing), [ready, p.playing]);
  useEffect(() => ctl.current?.setVolume(p.volume), [ready, p.volume]);
  useEffect(() => ctl.current?.setTime(time, duration), [ready, time, duration]);
  useEffect(() => {
    if (p.current) ctl.current?.setTrack(toTrack(p.current));
  }, [ready, p.current]);

  // ações vindas de fora (barra, teclado, teclas de mídia) também afundam a tecla certa
  const lastIndex = useRef(p.index);
  useEffect(() => {
    if (p.index > lastIndex.current) ctl.current?.press("next");
    else if (p.index < lastIndex.current) ctl.current?.press("prev");
    lastIndex.current = p.index;
  }, [p.index]);
  const lastPlaying = useRef(p.playing);
  useEffect(() => {
    if (lastPlaying.current !== p.playing) ctl.current?.press("play");
    lastPlaying.current = p.playing;
  }, [p.playing]);

  if (failed) return <p className="muted small np-fallback">Não consegui carregar o 3D. Use a versão simples.</p>;
  return (
    <div className="np-stage">
      <canvas ref={canvas} aria-label="Toca-CDs em 3D: as teclas laranja controlam a música e o botão gira o volume" />
      {!ready && <Icon name="loader" size={22} className="spin faint np-loading" />}
    </div>
  );
}

function Info({ lyrics }: { lyrics: boolean }) {
  const p = usePlayer();
  const song = p.current!;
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
        <motion.button type="button" className="player-btn" aria-label="Anterior" onClick={p.prev} whileTap={{ scale: 0.9 }}>
          <Icon name="skipBack" size={18} />
        </motion.button>
        <motion.button
          type="button"
          className="player-btn play-btn np-play"
          aria-label={p.playing ? "Pausar" : "Tocar"}
          onClick={p.toggle}
          whileTap={{ scale: 0.92 }}
        >
          <Icon name={p.playing ? "pause" : "play"} size={22} />
        </motion.button>
        <motion.button
          type="button"
          className="player-btn"
          aria-label="Próxima"
          onClick={p.next}
          disabled={p.index >= p.queue.length - 1}
          whileTap={{ scale: 0.9 }}
        >
          <Icon name="skipForward" size={18} />
        </motion.button>
      </div>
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

/** Versão simplificada: o próprio cartão vira o toca-CDs (CSS, sem 3D). */
function SimpleCd({ onEject }: { onEject: () => void }) {
  const p = usePlayer();
  const { time, duration } = usePlayerTime();
  const keys = useKeys(onEject);
  const song = p.current!;
  const [a, b] = colorsOf(song.id);
  const knob = useRef<{ y: number; v: number } | null>(null);
  return (
    <div className={`cd-shell ${p.playing ? "is-playing" : "is-paused"}`}>
      <div className="cd-keys" role="group" aria-label="Teclas do toca-CDs">
        {(["prev", "play", "next", "stop", "eject"] as CdKey[]).map((k) => (
          <motion.button
            key={k}
            type="button"
            className={`cd-key ${k === "play" && p.playing ? "is-down" : ""}`}
            aria-label={KEY_LABEL[k]}
            title={KEY_LABEL[k]}
            onClick={() => keys(k)}
            whileTap={{ y: 4 }}
          >
            <Icon name={k === "play" ? (p.playing ? "pause" : "play") : KEY_ICON[k]} size={14} />
          </motion.button>
        ))}
        <div
          className="cd-knob"
          role="slider"
          tabIndex={0}
          aria-label="Volume"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(p.volume * 100)}
          style={{ "--turn": `${p.volume * 270 - 135}deg` } as React.CSSProperties}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            knob.current = { y: e.clientY, v: p.volume };
          }}
          onPointerMove={(e) => knob.current && p.setVolume(knob.current.v + (knob.current.y - e.clientY) / 200)}
          onPointerUp={() => (knob.current = null)}
          onWheel={(e) => p.setVolume(p.volume - Math.sign(e.deltaY) * 0.05)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowRight") p.setVolume(p.volume + 0.05);
            if (e.key === "ArrowDown" || e.key === "ArrowLeft") p.setVolume(p.volume - 0.05);
          }}
        />
      </div>
      <div className="cd-face">
        <div className="cd-lcd mono" aria-hidden="true">
          <span className="cd-lcd-time">{clock(time)}</span>
          <span className="cd-lcd-total">{duration ? `/ ${clock(duration)}` : ""}</span>
          <span className="cd-lcd-title">
            <span>
              {song.title}
              {song.artist ? `  ·  ${song.artist}` : ""}
            </span>
          </span>
        </div>
        <div className="cd-well">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={song.id}
              className="cd-disc"
              initial={{ y: "110%", rotate: -30, opacity: 0 }}
              animate={{ y: 0, rotate: 0, opacity: 1 }}
              exit={{ y: "-110%", rotate: 30, opacity: 0 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            >
              <div
                className="cd-disc-label"
                style={{
                  backgroundImage: song.has_cover ? `url(${coverUrl(song.id)})` : `linear-gradient(135deg, ${a}, ${b})`,
                }}
              />
            </motion.div>
          </AnimatePresence>
          <div className="cd-lid" aria-hidden="true" />
        </div>
      </div>
      <div className="cd-meta">
        <span className="eyebrow">Tocando agora</span>
        <strong className="np-title">{song.title}</strong>
        <span className="muted small">{song.artist || "Artista desconhecido"}</span>
        <Progress key={song.id} />
      </div>
    </div>
  );
}

/** Tela "Tocando agora": o toca-CDs (3D ou simples) e a música atual. */
export function NowPlaying({ open, onClose, onMini }: { open: boolean; onClose: () => void; onMini?: () => void }) {
  const p = usePlayer();
  const lib = useLibrary();
  const [mode, setMode] = useState<Mode>(savedMode);
  const [lyrics, setLyrics] = useState(false);
  const [queue, setQueue] = useState(false);
  const show = open && !!p.current;
  const fav = p.current ? lib.favorites.has(p.current.id) : false;

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* sem armazenamento */
    }
  }, [mode]);

  // esconde o resto da interface (e tira os painéis dela do vidro do fundo)
  useEffect(() => {
    if (!show) return;
    const root = document.documentElement;
    root.dataset.nowplaying = "on";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      delete root.dataset.nowplaying;
      window.removeEventListener("keydown", onKey);
    };
  }, [show, onClose]);

  return createPortal(
    <AnimatePresence>
      {show && (
        <motion.div
          className="np-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Tocando agora"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          <div className="np-toolbar">
            <div className="job-tabs" role="tablist" aria-label="Visual do toca-CDs">
              {(["3d", "simples"] as Mode[]).map((m) => (
                <button key={m} type="button" role="tab" className="job-tab" aria-selected={mode === m} onClick={() => setMode(m)}>
                  {m === "3d" ? "3D" : "Simples"}
                </button>
              ))}
            </div>
            <div className="np-actions">
              <button
                type="button"
                className={`player-btn ${fav ? "is-on" : ""}`}
                aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
                aria-pressed={fav}
                title={fav ? "Favorita" : "Favoritar"}
                onClick={() => p.current && void lib.toggleFavorite(p.current.id)}
              >
                <Icon name={fav ? "heartFill" : "heart"} size={18} />
              </button>
              <button
                type="button"
                className={`player-btn ${lyrics ? "is-on" : ""}`}
                aria-label="Letra"
                aria-pressed={lyrics}
                title="Letra"
                onClick={() => setLyrics((v) => !v)}
              >
                <Icon name="lyrics" size={18} />
              </button>
              <button type="button" className="player-btn" aria-label="Fila" title="Fila" onClick={() => setQueue(true)}>
                <Icon name="queue" size={18} />
              </button>
              {onMini && (
                <button type="button" className="player-btn" aria-label="Mini player" title="Mini player (fica por cima das outras janelas)" onClick={onMini}>
                  <Icon name="pip" size={18} />
                </button>
              )}
              <button type="button" className="player-btn np-close" aria-label="Fechar Tocando agora" title="Fechar (Esc)" onClick={onClose}>
                <Icon name="close" size={18} />
              </button>
            </div>
          </div>
          <QueuePanel open={queue} onClose={() => setQueue(false)} />
          <motion.section
            key={mode}
            // no simples o cartão é o próprio aparelho (alumínio, sem o vidro do fundo)
            className={mode === "simples" ? "np-card np-card-cd" : "np-card glass pane"}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          >
            {mode === "3d" ? (
              <>
                <CdStage onEject={onClose} />
                <Info lyrics={lyrics} />
              </>
            ) : (
              <SimpleCd onEject={onClose} />
            )}
          </motion.section>
          {mode === "simples" && lyrics && (
            <section className="np-lyrics-panel glass">
              <LyricsView compact />
            </section>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
