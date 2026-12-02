import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { useLibrary } from "../library";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { Icon } from "./Icon";
import { activeLine, useLyrics } from "./LyricsView";
import { colorsOf, useCoverColor } from "./NowPlaying";

/** Prévia da letra: a linha que está tocando e a próxima (ou o começo, sem sincronia). */
function LyricsPreview({ id, onOpen }: { id: string; onOpen: () => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const lines = state.status === "ok" ? state.lyrics.lines.filter((l) => l.text.trim()) : [];
  const synced = state.status === "ok" && state.lyrics.synced;
  const at = useMemo(() => (synced ? activeLine(lines, time) : -1), [synced, lines, time]);
  if (state.status !== "ok" || state.lyrics.instrumental || lines.length === 0) return null;
  const shown = synced ? lines.slice(Math.max(0, at), Math.max(0, at) + 3) : lines.slice(0, 3);
  return (
    <button type="button" className="ns-lyrics" onClick={onOpen} title="Abrir a letra inteira">
      <span className="ns-lyrics-title">Prévia da letra</span>
      <span className="ns-lyrics-lines">
        {shown.map((l, i) => (
          <span key={`${at}-${i}`} className={i === 0 && synced && at >= 0 ? "is-now" : ""}>
            {l.text}
          </span>
        ))}
      </span>
    </button>
  );
}

/**
 * Cartão "Tocando agora" na lateral direita (telas largas): de onde a música está tocando, a capa,
 * título e artista com a favorita, a prévia da letra na cor da capa e a próxima da fila.
 */
export function NowSide({ onOpen, onClose }: { onOpen: (lyrics?: boolean) => void; onClose: () => void }) {
  const p = usePlayer();
  const lib = useLibrary();
  // "Parar e fechar o player" zera a música, mas o cartão ainda aparece durante a saída: ele guarda a última
  const [last, setLast] = useState(p.current);
  if (p.current && p.current !== last) setLast(p.current);
  const song = p.current ?? last;
  const glow = useCoverColor(song);
  const [broken, setBroken] = useState("");
  if (!song) return null;
  const fav = lib.favorites.has(song.id);
  const [a, b] = colorsOf(song.id);
  const next = p.queue[p.index + 1];

  return (
    <motion.aside
      className="now-side glass pane"
      aria-label="Tocando agora"
      style={{ "--glow": glow } as React.CSSProperties}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE_OUT } }}
      exit={{ opacity: 0, x: 24, transition: { duration: 0.2, ease: EASE_IN } }}
    >
      <header className="ns-head">
        <strong className="ns-context" title={p.context || "Tocando agora"}>
          {p.context || "Tocando agora"}
        </strong>
        <button type="button" className="player-btn" aria-label="Esconder o cartão" title="Esconder" onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      </header>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.button
          key={song.id}
          type="button"
          className="ns-cover"
          onClick={() => onOpen()}
          title="Abrir Tocando agora"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        >
          {song.has_cover && broken !== song.id ? (
            <img src={coverUrl(song.id)} alt="" onError={() => setBroken(song.id)} />
          ) : (
            <span style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} />
          )}
        </motion.button>
      </AnimatePresence>
      <div className="ns-track">
        <div className="ns-track-text">
          <span className="ns-title">{song.title}</span>
          <span className="small muted">{song.artist || "Artista desconhecido"}</span>
        </div>
        <button
          type="button"
          className={`player-btn ${fav ? "is-on" : ""}`}
          aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
          aria-pressed={fav}
          onClick={() => void lib.toggleFavorite(song.id)}
        >
          <Icon name={fav ? "heartFill" : "heart"} size={18} />
        </button>
      </div>
      <LyricsPreview id={song.id} onOpen={() => onOpen(true)} />
      {next && (
        <div className="ns-next">
          <span className="small faint">A seguir</span>
          <button type="button" className="ns-next-row" onClick={p.next} title="Tocar agora">
            {next.has_cover ? (
              <img src={coverUrl(next.id)} alt="" loading="lazy" />
            ) : (
              <span style={{ background: `linear-gradient(135deg, ${colorsOf(next.id)[0]}, ${colorsOf(next.id)[1]})` }} />
            )}
            <span className="ns-next-text">
              <span>{next.title}</span>
              <span className="small muted">{next.artist}</span>
            </span>
          </button>
        </div>
      )}
    </motion.aside>
  );
}
