import { AnimatePresence, motion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import { useLibrary } from "../library";
import { collapseMotion } from "../motion/collapseMotion";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { formatBadge } from "../nowplaying/npLogic";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { activeLine, useLyrics } from "./LyricsView";
import { colorsOf } from "./NowPlaying";
import { Progress } from "./PlayerBar";
import { SleepMenu, popoverMotion } from "./QueuePanel";
import { usePopover } from "./usePopover";

/**
 * Cartão da letra: a linha que está tocando e a próxima (ou o começo, sem sincronia ou antes dela). A caixa tem altura
 * fixa de duas linhas e elas trocam com crossfade. Na troca de música, enquanto a letra nova carrega, a
 * caixa fica onde está (sem sumir e voltar); só some, encolhendo, se a música nova não tiver letra, e só
 * aparece quando a letra chega.
 */
function LyricsCard({ id, onOpen }: { id: string; onOpen: () => void }) {
  const state = useLyrics(id);
  const { time } = usePlayerTime();
  const lines = useMemo(() => (state.status === "ok" ? state.lyrics.lines.filter((l) => l.text.trim()) : []), [state]);
  const synced = state.status === "ok" && state.lyrics.synced;
  const at = useMemo(() => (synced ? activeLine(lines, time) : -1), [synced, lines, time]);
  const has = state.status === "ok" && !state.lyrics.instrumental && lines.length > 0;
  const [visible, setVisible] = useState(has);
  if (state.status !== "loading" && visible !== has) setVisible(has);
  const start = Math.max(0, at);
  const first = has ? lines[start]?.text ?? "" : "";
  const second = has ? lines[start + 1]?.text ?? "" : "";
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.button
          key="lyrics"
          type="button"
          className="ns-lyrics"
          onClick={onOpen}
          title="Abrir a letra inteira"
          {...collapseMotion({ margin: 14, padY: 12, enter: 0.24, exit: 0.16 })}
        >
          <span className="ns-lyrics-title">
            <span>Letra</span>
            <Icon name="chevronRight" size={14} />
          </span>
          <span className="ns-lyrics-lines">
            <AnimatePresence initial={false}>
              <motion.span
                key={`${first}\n${second}`}
                className="ns-lyrics-set"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE_OUT } }}
                exit={{ opacity: 0, y: -8, transition: { duration: 0.14, ease: EASE_IN } }}
              >
                {/* sem sincronia, ou antes da primeira linha, nenhuma é a atual */}
                {at >= 0 ? <b className="ns-lyrics-now">{first}</b> : <span className="ns-lyrics-after">{first}</span>}
                {second && <span className="ns-lyrics-after">{second}</span>}
              </motion.span>
            </AnimatePresence>
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

interface Props {
  /** abre a tela cheia (com `true`, já na letra) */
  onOpen: (lyrics?: boolean) => void;
  /** fecha só o painel; a música segue no mini */
  onClose: () => void;
  onQueue: () => void;
  /** ausente onde não há janela flutuante */
  onMini?: () => void;
}

/**
 * O player inteiro no painel da direita (janela larga): de onde a música toca, a capa, o progresso, os
 * controles, o volume, a letra e o que vem a seguir.
 */
export function NowSide({ onOpen, onClose, onQueue, onMini }: Props) {
  const p = usePlayer();
  const lib = useLibrary();
  // fechar o player zera a música, mas o painel ainda aparece durante a saída: ele guarda a última
  const [last, setLast] = useState(p.current);
  if (p.current && p.current !== last) setLast(p.current);
  const song = p.current ?? last;
  const [broken, setBroken] = useState("");
  const [sleepOpen, setSleepOpen] = useState(false);
  const sleepAnchor = useRef<HTMLDivElement>(null);
  const sleepButton = useRef<HTMLButtonElement>(null);
  const closeSleep = usePopover(sleepOpen, setSleepOpen, sleepAnchor, sleepButton);
  if (!song) return null;
  const fav = lib.favorites.has(song.id);
  const [a, b] = colorsOf(song.id);
  const next = p.queue.slice(p.index + 1, p.index + 3);
  const muted = p.volume === 0;
  const repeatLabel = p.repeat === "off" ? "Repetir: desligado" : p.repeat === "all" ? "Repetir: a fila" : "Repetir: esta música";
  const context = p.context || "Biblioteca";

  return (
    <motion.aside
      className="now-side glass pane"
      aria-label="Tocando agora"
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE_OUT } }}
      exit={{ opacity: 0, x: 24, transition: { duration: 0.2, ease: EASE_IN } }}
    >
      <header className="ns-head">
        <div className="ns-from">
          <small>Tocando de</small>
          <strong className="ns-context" title={context}>
            {context}
          </strong>
        </div>
        <button type="button" className="player-btn" aria-label="Tela cheia" title="Tela cheia" onClick={() => onOpen()}>
          <Icon name="expand" size={19} />
        </button>
        <button type="button" className="player-btn" aria-label="Fechar o painel" title="Fechar o painel" onClick={onClose}>
          <Icon name="close" size={19} />
        </button>
      </header>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.button
          key={song.id}
          type="button"
          className="ns-cover"
          onClick={() => onOpen()}
          aria-label="Abrir Tocando agora"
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
          <span className="ns-title" title={song.title}>
            {song.title}
          </span>
          <span className="ns-artist" title={p.error || song.artist || undefined}>
            {p.error ? <span className="tone-danger">{p.error}</span> : song.artist || "Artista desconhecido"}
          </span>
          <span className="ns-badge num">{formatBadge(song.size, song.duration)}</span>
        </div>
        <button
          type="button"
          className={`player-btn ${fav ? "is-on" : ""}`}
          aria-label={fav ? "Tirar das favoritas" : "Adicionar às favoritas"}
          aria-pressed={fav}
          onClick={() => void lib.toggleFavorite(song.id)}
        >
          <IconSwap off="heart" on="heartFill" active={fav} size={22} />
        </button>
      </div>
      <div className="ns-progress">
        <Progress key={song.id} remaining />
      </div>
      <div className="ns-controls">
        <button
          type="button"
          className={`player-btn ns-soft ${p.shuffle ? "is-on" : ""}`}
          aria-label="Aleatório"
          aria-pressed={p.shuffle}
          title={p.shuffle ? "Aleatório: ligado" : "Aleatório: desligado"}
          onClick={p.toggleShuffle}
        >
          <Icon name="shuffle" size={20} />
        </button>
        <button type="button" className="player-btn ns-skip" aria-label="Anterior" title="Anterior (Shift+←)" onClick={p.prev}>
          <Icon name="skipBack" size={26} />
        </button>
        <button
          type="button"
          className="player-btn play-btn"
          aria-label={p.playing ? "Pausar" : "Tocar"}
          title={p.playing ? "Pausar (espaço)" : "Tocar (espaço)"}
          onClick={p.toggle}
        >
          <IconSwap off="play" on="pause" active={p.playing} size={26} />
        </button>
        <button
          type="button"
          className="player-btn ns-skip"
          aria-label="Próxima"
          title="Próxima (Shift+→)"
          onClick={p.next}
          disabled={p.index >= p.queue.length - 1 && p.repeat !== "all"}
        >
          <Icon name="skipForward" size={26} />
        </button>
        <button type="button" className={`player-btn ns-soft ${p.repeat !== "off" ? "is-on" : ""}`} aria-label={repeatLabel} title={repeatLabel} onClick={p.cycleRepeat}>
          <IconSwap off="repeat" on="repeatOne" active={p.repeat === "one"} size={20} />
        </button>
      </div>
      <div className="ns-volume">
        <button type="button" className="player-btn" aria-label={muted ? "Ativar som" : "Silenciar"} title={muted ? "Ativar som (M)" : "Silenciar (M)"} onClick={p.toggleMute}>
          <Icon name={muted ? "volumeOff" : "volume"} size={19} />
        </button>
        <input
          type="range"
          className="player-range"
          min={0}
          max={1}
          step={0.02}
          value={p.volume}
          style={{ "--fill": `${p.volume * 100}%` } as React.CSSProperties}
          aria-label="Volume"
          onChange={(e) => p.setVolume(Number(e.target.value))}
        />
        <div className="ns-tools">
          <button type="button" className="player-btn" aria-label="Fila" title="Fila" onClick={onQueue}>
            <Icon name="queue" size={19} />
          </button>
          <div className="menu-anchor" ref={sleepAnchor}>
            <button
              ref={sleepButton}
              type="button"
              className={`player-btn ${p.sleep ? "is-on" : ""}`}
              aria-label="Timer para dormir"
              aria-expanded={sleepOpen}
              title="Timer para dormir"
              onClick={() => setSleepOpen((o) => !o)}
            >
              <Icon name="timer" size={19} />
            </button>
            <AnimatePresence>
              {sleepOpen && (
                <motion.div className="menu-wrap" {...popoverMotion}>
                  <SleepMenu onDone={closeSleep} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {onMini && (
            <button type="button" className="player-btn" aria-label="Mini player" title="Mini player (fica por cima das outras janelas)" onClick={onMini}>
              <Icon name="pip" size={19} />
            </button>
          )}
          {/* o X é só do painel: parar a música tem desenho próprio, para um não ser clicado pelo outro */}
          <button type="button" className="player-btn" aria-label="Fechar o player" title="Fechar o player" onClick={p.close}>
            <Icon name="eject" size={19} />
          </button>
        </div>
      </div>
      <LyricsCard id={song.id} onOpen={() => onOpen(true)} />
      {next.length > 0 && (
        <div className="ns-next">
          <span className="ns-next-title">A seguir</span>
          {next.map((s, k) => (
            <button key={`${p.index + 1 + k}-${s.id}`} type="button" className="ns-next-row" onClick={() => p.jumpTo(p.index + 1 + k)} title="Tocar agora">
              {s.has_cover ? (
                <img src={coverUrl(s.id)} alt="" loading="lazy" />
              ) : (
                <span style={{ background: `linear-gradient(135deg, ${colorsOf(s.id)[0]}, ${colorsOf(s.id)[1]})` }} />
              )}
              <span className="ns-next-text">
                <span>{s.title}</span>
                <span>{s.artist}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </motion.aside>
  );
}
