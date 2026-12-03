import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { useLibrary } from "../library";
import { collapseMotion } from "../motion/collapseMotion";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { activeLine, useLyrics } from "./LyricsView";
import { colorsOf, useCoverColor } from "./NowPlaying";

/**
 * Prévia da letra: a linha que está tocando e as próximas (ou o começo, sem sincronia). A caixa tem
 * altura fixa de três linhas e as linhas trocam com crossfade. Na troca de música, enquanto a letra
 * nova carrega, a caixa fica onde está (sem sumir e voltar); só some, encolhendo, se a música nova
 * não tiver letra, e só aparece quando a letra chega.
 */
function LyricsPreview({ id, onOpen }: { id: string; onOpen: () => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const lines = useMemo(() => (state.status === "ok" ? state.lyrics.lines.filter((l) => l.text.trim()) : []), [state]);
  const synced = state.status === "ok" && state.lyrics.synced;
  const at = useMemo(() => (synced ? activeLine(lines, time) : -1), [synced, lines, time]);
  const has = state.status === "ok" && !state.lyrics.instrumental && lines.length > 0;
  const [visible, setVisible] = useState(has);
  if (state.status !== "loading" && visible !== has) setVisible(has);
  const shown = !has ? [] : synced ? lines.slice(Math.max(0, at), Math.max(0, at) + 3) : lines.slice(0, 3);
  // o conjunto de linhas troca (com crossfade) quando o texto à vista muda
  const set = shown.map((l) => l.text).join("\n");
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.button
          key="lyrics"
          type="button"
          className="ns-lyrics"
          onClick={onOpen}
          title="Abrir a letra inteira"
          {...collapseMotion({ gap: 14, padY: 16, enter: 0.24, exit: 0.16 })}
        >
          <span className="ns-lyrics-title">Prévia da letra</span>
          <span className="ns-lyrics-lines">
            <AnimatePresence initial={false}>
              <motion.span
                key={set}
                className="ns-lyrics-set"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE_OUT } }}
                exit={{ opacity: 0, y: -8, transition: { duration: 0.14, ease: EASE_IN } }}
              >
                {shown.map((l, i) => (
                  <span key={i} className={i === 0 && synced && at >= 0 ? "is-now" : undefined}>
                    {l.text}
                  </span>
                ))}
              </motion.span>
            </AnimatePresence>
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/**
 * Cartão "Tocando agora" na lateral direita (telas largas): de onde a música está tocando, a capa,
 * título e artista com a favorita, a prévia da letra na cor da capa e a próxima da fila.
 */
export function NowSide({ onOpen, onClose }: { onOpen: (lyrics?: boolean) => void; onClose: () => void }) {
  const p = usePlayer();
  const lib = useLibrary();
  // fechar o player (o X da barra) zera a música, mas o cartão ainda aparece durante a saída: ele guarda a última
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
          <IconSwap off="heart" on="heartFill" active={fav} size={18} />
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
