import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { useLibrary } from "../library";
import { usePlayer, usePlayerTime } from "../player";
import { DeskMini } from "./DeskMini";
import { deskPlayerView } from "./deskMode";
import { dockMotion, useDock } from "./Dock";
import { useLyrics } from "./LyricsView";
import { MiniRow } from "./MiniRow";
import { useMiniPlayer } from "./MiniPlayer";
import { usePhone } from "./phone";
import { NowPlaying } from "./NowPlaying";
import { NowSide } from "./NowSide";
import { QueuePanel } from "./QueuePanel";

const SIDE_KEY = "trackport:side-card";

/** Fim da saída do painel da direita: o espaço dele já voltou para a área principal. */
function sideExited() {
  const root = document.documentElement;
  if (root.dataset.side === "leaving") delete root.dataset.side;
}

/**
 * Barra de progresso. Com o botão (ou o dedo) apertado, só mostra a posição escolhida; o salto
 * acontece ao soltar em qualquer lugar da tela (ouvindo a janela, não a barra: no arraste o
 * ponteiro costuma sair dela). Pelo teclado, salta na hora. O "change" que o navegador dispara
 * depois de soltar é ignorado: nessa hora a barra já voltou ao tempo de antes do salto, e o React
 * o entregaria como um novo arraste, deixando a barra presa num valor velho.
 */
export function Progress({ remaining = false }: { remaining?: boolean }) {
  const { seek } = usePlayer();
  const { time, duration } = usePlayerTime();
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const pending = useRef<number | null>(null);
  const shown = drag ?? time;
  const max = duration || 1;
  // os dois arredondados antes da conta: o que passou mais o que falta dá sempre a duração
  const end = remaining ? `−${clock(Math.max(0, Math.round(duration) - Math.round(shown)))}` : clock(duration);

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
      <span className="num faint small">{duration ? end : "–"}</span>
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

/** No celular não há painel, mas a letra é buscada a cada música: o Tocando agora já abre com ela pronta. */
function LyricsPrefetch({ id }: { id: string }) {
  useLyrics(id);
  return null;
}

/**
 * O player fora das telas: o painel da direita ou, sem ele, o mini na base da área principal (no celular, a
 * linha da barra de baixo), mais o Tocando agora, a fila e o mini player flutuante. `hideBar` esconde a linha
 * enquanto a barra do download ocupa o lugar; `narrow` é a janela estreita, onde o painel não cabe.
 */
export function PlayerBar({ hideBar = false, narrow = false }: { hideBar?: boolean; narrow?: boolean }) {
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
  const view = deskPlayerView({ phone, narrow, side, song: !!song });
  const sideOn = view === "panel";
  // a área principal abre espaço para o painel (desk.css). Ao esconder, o atributo vira "leaving": ela
  // devolve o espaço junto com a saída do painel, que continua à vista até o fim dela (sideExited tira
  // o atributo)
  useEffect(() => {
    const root = document.documentElement;
    if (sideOn) root.dataset.side = "on";
    else if (root.dataset.side) root.dataset.side = "leaving";
  }, [sideOn]);
  useEffect(() => () => void delete document.documentElement.dataset.side, []);
  const [queueOpen, setQueueOpen] = useState(false);
  const mini = useMiniPlayer();
  const openMini = () => {
    setExpanded(false);
    void mini.open();
  };
  useEffect(() => {
    if (!song && mini.active) mini.close();
  }, [song, mini]);

  return (
    <>
      <NowPlaying open={expanded} lyricsFirst={lyricsFirst} onClose={() => setExpanded(false)} onMini={mini.supported ? openMini : undefined} />
      <AnimatePresence onExitComplete={sideExited}>
        {sideOn && <NowSide key="side" onOpen={open} onClose={() => showSide(false)} onQueue={() => setQueueOpen(true)} onMini={mini.supported ? openMini : undefined} />}
      </AnimatePresence>
      {phone && song && <LyricsPrefetch id={song.id} />}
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
            {view === "mini" && !hideBar && <DeskMini key="desk" narrow={narrow} onOpen={() => open()} onShowPanel={() => showSide(true)} />}
          </AnimatePresence>,
          dock,
        )}
    </>
  );
}
