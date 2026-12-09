import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { useLibrary } from "../library";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { dockMotion, useDock } from "./Dock";
import { COVERS } from "./TrackList";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { MiniRow } from "./MiniRow";
import { useMiniPlayer } from "./MiniPlayer";
import { usePhone } from "./phone";
import { NowPlaying } from "./NowPlaying";
import { NowSide } from "./NowSide";

const SIDE_KEY = "trackport:side-card";

/** Fim da saída do cartão lateral: o espaço dele já voltou para a coluna. */
function sideExited() {
  const root = document.documentElement;
  if (root.dataset.side === "leaving") delete root.dataset.side;
}
import { QueuePanel, SleepMenu, popoverMotion } from "./QueuePanel";
import { usePopover } from "./usePopover";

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
      <span className="num faint small">{clock(shown)}</span>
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
      <span className="num faint small">{duration ? clock(duration) : "–"}</span>
    </div>
  );
}

/** O mini player do celular: lê o tempo aqui, para que só esta linha redesenhe a cada tique. */
function MiniDock({ onOpen }: { onOpen: () => void }) {
  const p = usePlayer();
  const lib = useLibrary();
  const { time, duration } = usePlayerTime();
  const song = p.current;
  if (!song) return null;
  return (
    <MiniRow
      song={song}
      playing={p.playing}
      favorite={lib.favorites.has(song.id)}
      progress={duration ? Math.min(time / duration, 1) : 0}
      onOpen={onOpen}
      onNext={p.next}
      onPrev={p.prev}
      onToggle={p.toggle}
      onFavorite={() => void lib.toggleFavorite(song.id)}
    />
  );
}

/**
 * Barra do player no fim da coluna principal (no fluxo da página, com o vidro dos cards): aparece
 * quando algo toca e some ao fechar. `hideBar` a esconde enquanto a barra do download ocupa o lugar. `hideSide` tira o cartão
 * lateral da tela atual (em Downloads ele só ocupa espaço) sem mudar a escolha guardada.
 */
export function PlayerBar({ hideSide = false, hideBar = false }: { hideSide?: boolean; hideBar?: boolean }) {
  const dock = useDock();
  const phone = usePhone();
  const p = usePlayer();
  const song = p.current;
  const [expanded, setExpanded] = useState(false);
  const [lyricsFirst, setLyricsFirst] = useState(false);
  const [side, setSide] = useState(() => {
    try {
      return localStorage.getItem(SIDE_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const showSide = (on: boolean) => {
    setSide(on);
    try {
      localStorage.setItem(SIDE_KEY, on ? "1" : "0");
    } catch {
      /* sem armazenamento */
    }
  };
  const open = (lyrics = false) => {
    setLyricsFirst(lyrics);
    setExpanded(true);
  };
  const sideOn = !!song && side && !hideSide;
  // o resto da tela abre espaço para o cartão lateral (styles.css). Ao esconder, o atributo vira
  // "leaving": a coluna devolve o espaço junto com a saída do cartão, que continua à vista até o fim
  // dela (sideExited tira o atributo)
  useEffect(() => {
    const root = document.documentElement;
    if (sideOn) root.dataset.side = "on";
    else if (root.dataset.side) root.dataset.side = "leaving";
  }, [sideOn]);
  useEffect(() => () => void delete document.documentElement.dataset.side, []);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const sleepAnchor = useRef<HTMLDivElement>(null);
  const sleepButton = useRef<HTMLButtonElement>(null);
  const closeSleep = usePopover(sleepOpen, setSleepOpen, sleepAnchor, sleepButton);
  const mini = useMiniPlayer();
  const muted = p.volume === 0;
  const openMini = () => {
    setExpanded(false);
    void mini.open();
  };
  useEffect(() => {
    if (!song && mini.active) mini.close();
  }, [song, mini]);
  const repeatLabel = p.repeat === "off" ? "Repetir: desligado" : p.repeat === "all" ? "Repetir: a fila" : "Repetir: esta música";

  return (
    <>
      <NowPlaying open={expanded} lyricsFirst={lyricsFirst} onClose={() => setExpanded(false)} onMini={mini.supported ? openMini : undefined} />
      <AnimatePresence onExitComplete={sideExited}>{sideOn && <NowSide key="side" onOpen={open} onClose={() => showSide(false)} />}</AnimatePresence>
      {mini.element}
      <QueuePanel open={queueOpen} onClose={() => setQueueOpen(false)} />
      {dock &&
        createPortal(
      <AnimatePresence>
        {song && !hideBar && phone && (
          <motion.section key="mini" className="mini-dock dock-card" aria-label="Player" {...dockMotion(0)}>
            <MiniDock onOpen={() => open()} />
          </motion.section>
        )}
        {song && !hideBar && !phone && (
          <motion.section
            key="player"
            className="player-bar dock-card glass pane"
            aria-label="Player"
            {...dockMotion()}
          >
            <div className="dock-inner">
            <button type="button" className="player-open" onClick={() => open()} aria-label="Abrir Tocando agora" title="Tocando agora">
              <Cover id={song.id} hasCover={song.has_cover} />
            </button>
            <div className="player-main">
              <div className="player-top">
                <button type="button" className="player-info player-open" onClick={() => open()} title="Tocando agora">
                  <span className="player-title">{song.title}</span>
                  <span className="player-artist muted small">
                    {p.error ? <span className="tone-danger">{p.error}</span> : song.artist || "Artista desconhecido"}
                  </span>
                </button>
                <div className="player-controls">
                  <button
                    type="button"
                    className={`player-btn player-extra ${p.shuffle ? "is-on" : ""}`}
                    aria-label="Aleatório"
                    aria-pressed={p.shuffle}
                    title={p.shuffle ? "Aleatório: ligado" : "Aleatório: desligado"}
                    onClick={p.toggleShuffle}
                  >
                    <Icon name="shuffle" size={16} />
                  </button>
                  <button type="button" className="player-btn" aria-label="Anterior" title="Anterior (Shift+←)" onClick={p.prev}>
                    <Icon name="skipBack" size={16} />
                  </button>
                  <button
                    type="button"
                    className="player-btn play-btn"
                    aria-label={p.playing ? "Pausar" : "Tocar"}
                    title={p.playing ? "Pausar (espaço)" : "Tocar (espaço)"}
                    onClick={p.toggle}
                  >
                    <IconSwap off="play" on="pause" active={p.playing} size={18} />
                  </button>
                  <button
                    type="button"
                    className="player-btn"
                    aria-label="Próxima"
                    title="Próxima (Shift+→)"
                    onClick={p.next}
                    disabled={p.index >= p.queue.length - 1 && p.repeat !== "all"}
                  >
                    <Icon name="skipForward" size={16} />
                  </button>
                  <button
                    type="button"
                    className={`player-btn player-extra ${p.repeat !== "off" ? "is-on" : ""}`}
                    aria-label={repeatLabel}
                    title={repeatLabel}
                    onClick={p.cycleRepeat}
                  >
                    <IconSwap off="repeat" on="repeatOne" active={p.repeat === "one"} size={16} />
                  </button>
                </div>
                <div className="player-volume">
                  <button
                    type="button"
                    className="player-btn"
                    aria-label={muted ? "Ativar som" : "Silenciar"}
                    title={muted ? "Ativar som (M)" : "Silenciar (M)"}
                    onClick={p.toggleMute}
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
                <div className="player-tools">
                  <button type="button" className="player-btn player-extra" aria-label="Fila" title="Fila" onClick={() => setQueueOpen(true)}>
                    <Icon name="queue" size={17} />
                  </button>
                  <div className="menu-anchor player-extra" ref={sleepAnchor}>
                    <button
                      ref={sleepButton}
                      type="button"
                      className={`player-btn ${p.sleep ? "is-on" : ""}`}
                      aria-label="Timer para dormir"
                      aria-expanded={sleepOpen}
                      title="Timer para dormir"
                      onClick={() => setSleepOpen((o) => !o)}
                    >
                      <Icon name="timer" size={17} />
                    </button>
                    <AnimatePresence>
                      {sleepOpen && (
                        <motion.div className="menu-wrap" {...popoverMotion}>
                          <SleepMenu onDone={closeSleep} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                  {mini.supported && (
                    <button type="button" className="player-btn player-extra" aria-label="Mini player" title="Mini player (fica por cima das outras janelas)" onClick={openMini}>
                      <Icon name="pip" size={16} />
                    </button>
                  )}
                  {!side && !hideSide && (
                    <button type="button" className="player-btn side-toggle" aria-label="Mostrar o cartão lateral" title="Cartão Tocando agora" onClick={() => showSide(true)}>
                      <Icon name="panel" size={16} />
                    </button>
                  )}
                  <button type="button" className="player-btn" aria-label="Abrir Tocando agora" title="Tocando agora" onClick={() => open()}>
                    <Icon name="expand" size={16} />
                  </button>
                  <button type="button" className="player-btn" aria-label="Fechar o player" title="Fechar" onClick={p.close}>
                    <Icon name="close" size={16} />
                  </button>
                </div>
              </div>
              <Progress key={song.id} />
            </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>,
        dock,
      )}
    </>
  );
}
