import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { clock } from "../format";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { COVERS } from "./TrackList";
import { Icon } from "./Icon";

function Cover({ id, hasCover }: { id: string; hasCover: boolean }) {
  const [broken, setBroken] = useState(false);
  if (hasCover && !broken) return <img className="player-cover" src={coverUrl(id)} alt="" onError={() => setBroken(true)} />;
  const [a, b] = COVERS[parseInt(id.slice(0, 4), 16) % COVERS.length];
  return <span className="player-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

function Progress() {
  const { seek } = usePlayer();
  const { time, duration } = usePlayerTime();
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? time;
  const max = duration || 1;
  return (
    <div className="player-progress">
      <span className="mono faint small">{clock(shown)}</span>
      <input
        type="range"
        className="player-range"
        min={0}
        max={max}
        step={0.5}
        value={Math.min(shown, max)}
        style={{ "--fill": `${(Math.min(shown, max) / max) * 100}%` } as React.CSSProperties}
        aria-label="Posição na música"
        aria-valuetext={`${clock(shown)} de ${clock(duration)}`}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => {
          if (drag !== null) seek(drag);
          setDrag(null);
        }}
        onKeyUp={() => {
          if (drag !== null) seek(drag);
          setDrag(null);
        }}
      />
      <span className="mono faint small">{duration ? clock(duration) : "–"}</span>
    </div>
  );
}

/** Barra do player no rodapé: aparece quando algo toca e some ao fechar. */
export function PlayerBar() {
  const p = usePlayer();
  const song = p.current;
  const [lastVolume, setLastVolume] = useState(p.volume || 0.9);
  const muted = p.volume === 0;

  return (
    <AnimatePresence>
      {song && (
        <motion.section
          key="player"
          className="player-bar glass"
          aria-label="Player"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        >
          <Cover id={song.id} hasCover={song.has_cover} />
          <div className="player-main">
            <div className="player-top">
              <div className="player-info">
                <span className="player-title">{song.title}</span>
                <span className="player-artist muted small">
                  {p.error ? <span className="tone-danger">{p.error}</span> : song.artist || "Artista desconhecido"}
                </span>
              </div>
              <div className="player-controls">
                <motion.button
                  type="button"
                  className="player-btn"
                  aria-label="Anterior"
                  title="Anterior"
                  onClick={p.prev}
                  whileTap={{ scale: 0.9 }}
                >
                  <Icon name="skipBack" size={16} />
                </motion.button>
                <motion.button
                  type="button"
                  className="player-btn play-btn"
                  aria-label={p.playing ? "Pausar" : "Tocar"}
                  title={p.playing ? "Pausar (espaço)" : "Tocar (espaço)"}
                  onClick={p.toggle}
                  whileTap={{ scale: 0.92 }}
                >
                  <Icon name={p.playing ? "pause" : "play"} size={18} />
                </motion.button>
                <motion.button
                  type="button"
                  className="player-btn"
                  aria-label="Próxima"
                  title="Próxima"
                  onClick={p.next}
                  disabled={p.index >= p.queue.length - 1}
                  whileTap={{ scale: 0.9 }}
                >
                  <Icon name="skipForward" size={16} />
                </motion.button>
              </div>
              <div className="player-volume">
                <button
                  type="button"
                  className="player-btn"
                  aria-label={muted ? "Ativar som" : "Silenciar"}
                  title={muted ? "Ativar som" : "Silenciar"}
                  onClick={() => {
                    if (muted) p.setVolume(lastVolume || 0.9);
                    else {
                      setLastVolume(p.volume);
                      p.setVolume(0);
                    }
                  }}
                >
                  <Icon name={muted ? "volumeOff" : "volume"} size={17} />
                </button>
                <input
                  type="range"
                  className="player-range volume"
                  min={0}
                  max={1}
                  step={0.02}
                  value={p.volume}
                  style={{ "--fill": `${p.volume * 100}%` } as React.CSSProperties}
                  aria-label="Volume"
                  onChange={(e) => p.setVolume(Number(e.target.value))}
                />
              </div>
              <button type="button" className="player-btn" aria-label="Fechar o player" title="Fechar" onClick={p.close}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <Progress />
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
