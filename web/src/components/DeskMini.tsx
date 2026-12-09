import { motion } from "motion/react";
import { useState } from "react";
import { useLibrary } from "../library";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import type { LibrarySong } from "../types";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { colorsOf, useCoverColor } from "./NowPlaying";

function Cover({ song }: { song: LibrarySong }) {
  const [broken, setBroken] = useState("");
  if (song.has_cover && broken !== song.id) {
    return <img className="desk-mini-cover" src={coverUrl(song.id)} alt="" onError={() => setBroken(song.id)} />;
  }
  const [a, b] = colorsOf(song.id);
  return <span className="desk-mini-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

/** O fio de progresso: lê o tempo aqui, para que só ele redesenhe a cada tique. */
function Thread() {
  const { time, duration } = usePlayerTime();
  return (
    <span className="desk-mini-progress" aria-hidden="true">
      <span style={{ transform: `scaleX(${duration ? Math.min(time / duration, 1) : 0})` }} />
    </span>
  );
}

/**
 * Mini player do desktop, na base da área principal, quando o painel da direita está fechado ou não cabe.
 * Na janela estreita não há painel para mostrar, e o botão dele sai.
 */
export function DeskMini({ narrow, onOpen, onShowPanel }: { narrow: boolean; onOpen: () => void; onShowPanel: () => void }) {
  const p = usePlayer();
  const lib = useLibrary();
  // fechar o player zera a música, mas o mini ainda aparece durante a saída: ele guarda a última
  const [last, setLast] = useState(p.current);
  if (p.current && p.current !== last) setLast(p.current);
  const song = p.current ?? last;
  const glow = useCoverColor(song);
  if (!song) return null;
  const fav = lib.favorites.has(song.id);

  return (
    <motion.section
      className="desk-mini"
      aria-label="Player"
      style={{ "--glow": glow } as React.CSSProperties}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: EASE_OUT } }}
      exit={{ opacity: 0, y: 16, transition: { duration: 0.18, ease: EASE_IN } }}
    >
      <button type="button" className="desk-mini-open player-open" onClick={onOpen} title="Tocando agora">
        <Cover song={song} />
        <span className="desk-mini-text">
          <span className="desk-mini-title">{song.title}</span>
          <span className="desk-mini-artist" title={p.error || undefined}>
            {p.error ? <span className="tone-danger">{p.error}</span> : song.artist || "Artista desconhecido"}
          </span>
        </span>
      </button>
      <div className="desk-mini-controls">
        <button
          type="button"
          className={`player-btn desk-mini-soft ${fav ? "is-on" : ""}`}
          aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
          aria-pressed={fav}
          onClick={() => void lib.toggleFavorite(song.id)}
        >
          <IconSwap off="heart" on="heartFill" active={fav} size={20} />
        </button>
        <button type="button" className="player-btn desk-mini-skip" aria-label="Anterior" title="Anterior (Shift+←)" onClick={p.prev}>
          <Icon name="skipBack" size={20} />
        </button>
        <button
          type="button"
          className="player-btn play-btn"
          aria-label={p.playing ? "Pausar" : "Tocar"}
          title={p.playing ? "Pausar (espaço)" : "Tocar (espaço)"}
          onClick={p.toggle}
        >
          <IconSwap off="play" on="pause" active={p.playing} size={20} />
        </button>
        <button
          type="button"
          className="player-btn desk-mini-skip"
          aria-label="Próxima"
          title="Próxima (Shift+→)"
          onClick={p.next}
          disabled={p.index >= p.queue.length - 1 && p.repeat !== "all"}
        >
          <Icon name="skipForward" size={20} />
        </button>
        {!narrow && (
          <button type="button" className="player-btn desk-mini-soft" aria-label="Mostrar o painel" title="Mostrar o painel" onClick={onShowPanel}>
            <Icon name="panel" size={19} />
          </button>
        )}
        <button type="button" className="player-btn desk-mini-soft" aria-label="Abrir Tocando agora" title="Tocando agora" onClick={onOpen}>
          <Icon name="expand" size={19} />
        </button>
      </div>
      <Thread />
    </motion.section>
  );
}
