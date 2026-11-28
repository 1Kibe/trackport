import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { clock } from "../format";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { COVERS } from "./TrackList";
import { Icon } from "./Icon";
import { NowPlaying } from "./NowPlaying";

function Cover({ id, hasCover }: { id: string; hasCover: boolean }) {
  const [broken, setBroken] = useState(false);
  if (hasCover && !broken) return <img className="player-cover" src={coverUrl(id)} alt="" onError={() => setBroken(true)} />;
  const [a, b] = COVERS[parseInt(id.slice(0, 4), 16) % COVERS.length];
  return <span className="player-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

/**
 * Barra de progresso. Com o botão (ou o dedo) apertado, só mostra a posição escolhida; o salto
 * acontece ao soltar em qualquer lugar da tela (ouvindo a janela, não a barra: no arraste o
 * ponteiro costuma sair dela). Pelo teclado, salta na hora. O "change" que o navegador dispara
 * depois de soltar é ignorado: nessa hora a barra já voltou ao tempo de antes do salto, e o React
 * o entregaria como um novo arraste, deixando a barra presa num valor velho.
 */
export function Progress() {
  const { seek } = usePlayer();
  const { time, duration } = usePlayerTime();
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const pending = useRef<number | null>(null);
  const shown = drag ?? time;
  const max = duration || 1;

  const startDrag = () => {
    dragging.current = true;
    const release = () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      dragging.current = false;
      if (pending.current !== null) seek(pending.current);
      pending.current = null;
      setDrag(null);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  };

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
        onPointerDown={startDrag}
        onChange={(e) => {
          if (e.nativeEvent.type === "change") return; // ver o comentário acima
          const v = Number(e.target.value);
          if (dragging.current) {
            pending.current = v;
            setDrag(v);
          } else {
            seek(v); // teclado
          }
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
  const [expanded, setExpanded] = useState(false);
  const muted = p.volume === 0;

  return (
    <>
    <NowPlaying open={expanded} onClose={() => setExpanded(false)} />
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
          <button type="button" className="player-open" onClick={() => setExpanded(true)} aria-label="Abrir Tocando agora" title="Tocando agora">
            <Cover id={song.id} hasCover={song.has_cover} />
          </button>
          <div className="player-main">
            <div className="player-top">
              <button type="button" className="player-info player-open" onClick={() => setExpanded(true)} title="Tocando agora">
                <span className="player-title">{song.title}</span>
                <span className="player-artist muted small">
                  {p.error ? <span className="tone-danger">{p.error}</span> : song.artist || "Artista desconhecido"}
                </span>
              </button>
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
            <Progress key={song.id} />
          </div>
        </motion.section>
      )}
    </AnimatePresence>
    </>
  );
}
