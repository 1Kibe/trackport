import { AnimatePresence, motion, Reorder, useIsPresent } from "motion/react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { coverUrl, usePlayer } from "../player";
import { Icon } from "./Icon";
import { createQueueKeys, movedTo } from "./queueKeys";
import { COVERS } from "./TrackList";
import { useDialog } from "./useDialog";

/**
 * Acima disto a fila não anima a entrada e a saída de cada linha: com milhares de músicas, o
 * AnimatePresence e a animação própria de cada linha mais que dobravam a trava ao tirar uma música.
 * O arraste e o deslize das outras linhas (layout do Reorder) continuam.
 */
export const ROW_MOTION_LIMIT = 200;

/** Entrada e saída de uma linha da fila (só em filas até ROW_MOTION_LIMIT). */
const ROW_MOTION = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, x: 24, transition: { duration: 0.14, ease: EASE_IN } },
};
const ROW_TRANSITION = { layout: { duration: 0.25, ease: EASE_OUT } };

/**
 * Fila ("A seguir"): a música atual em destaque e as próximas, que dá para arrastar para mudar a
 * ordem (mouse ou dedo, pela alça; no teclado, espaço pega e as setas movem), tocar na hora ou tirar
 * da fila. É uma janela de verdade: o foco fica preso nela e o Esc fecha só ela.
 */
export function QueuePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return createPortal(<AnimatePresence>{open && <QueueSheet key="queue" onClose={onClose} />}</AnimatePresence>, document.body);
}

function QueueSheet({ onClose }: { onClose: () => void }) {
  const p = usePlayer();
  const panel = useRef<HTMLElement>(null);
  // quem abriu a fila: o foco volta para ele quando ela fecha
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useDialog(panel, onClose, opener);
  // saindo: o fundo não recebe mais cliques
  const present = useIsPresent();

  // chave de cada música da fila (não muda quando outra sai ou muda de lugar)
  const [keysOf] = useState(createQueueKeys);
  const keys = useMemo(() => keysOf(p.queue), [keysOf, p.queue]);
  const at = useMemo(() => new Map(keys.map((k, i) => [k, i])), [keys]);
  // ordem na tela durante o arraste; volta à da fila quando a fila muda
  const [order, setOrder] = useState(keys);
  const [shownKeys, setShownKeys] = useState(keys);
  if (shownKeys !== keys) {
    setShownKeys(keys);
    setOrder(keys);
  }
  const dragging = useRef(false);
  const rowMotion = order.length <= ROW_MOTION_LIMIT;

  const commit = (next: readonly string[], key: string) => {
    const m = movedTo(keys, next, key);
    if (m) p.move(m.from, m.to);
  };
  // o botão clicado sai junto com a música: o foco passa antes para a vizinha (a de baixo, ou a de cima)
  const remove = (qi: number, key: string) => {
    const i = order.indexOf(key);
    const near = order[i + 1] ?? order[i - 1];
    const row = near ? panel.current?.querySelector<HTMLElement>(`[data-key="${near}"]`) : null;
    (row?.querySelector<HTMLElement>(".queue-remove") ?? row?.querySelector<HTMLElement>(".queue-main"))?.focus({ preventScroll: true });
    p.removeAt(qi);
  };

  return (
    <motion.div
      className="queue-backdrop"
      style={present ? undefined : { pointerEvents: "none" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.25, ease: EASE_OUT } }}
      exit={{ opacity: 0, transition: { duration: 0.2, ease: EASE_IN } }}
      onClick={onClose}
    >
      <motion.aside
        ref={panel}
        className="queue-panel glass"
        role="dialog"
        aria-modal="true"
        aria-label="Fila"
        tabIndex={-1}
        initial={{ x: 40, opacity: 0 }}
        animate={{ x: 0, opacity: 1, transition: { duration: 0.28, ease: EASE_OUT } }}
        exit={{ x: 40, opacity: 0, transition: { duration: 0.2, ease: EASE_IN } }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="queue-head">
          <div>
            <span className="eyebrow">Fila</span>
            <h2>A seguir</h2>
          </div>
          <button type="button" className="player-btn" aria-label="Fechar a fila" title="Fechar (Esc)" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        {p.queue.length === 0 ? (
          <p className="muted small">Nada na fila.</p>
        ) : (
          <Reorder.Group
            axis="y"
            values={order}
            onReorder={(next, moved) => {
              setOrder(next);
              if (!dragging.current) commit(next, moved); // setas do teclado: muda a fila na hora
            }}
            className="queue-list"
          >
            {/* quem sai da fila esmaece no lugar enquanto as de baixo sobem (transform, pelo layout) */}
            <RowPresence on={rowMotion}>
              {order.map((key) => {
                const qi = at.get(key);
                const song = qi === undefined ? undefined : p.queue[qi];
                if (qi === undefined || !song) return null;
                const isCurrent = qi === p.index;
                const played = qi < p.index;
                const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
                return (
                  <Reorder.Item
                    key={key}
                    value={key}
                    data-key={key}
                    className={`queue-item ${isCurrent ? "is-current" : ""} ${played ? "is-played" : ""}`}
                    {...(rowMotion ? ROW_MOTION : null)}
                    transition={ROW_TRANSITION}
                    onDragStart={() => {
                      dragging.current = true;
                    }}
                    onDragEnd={() => {
                      dragging.current = false;
                      commit(order, key);
                    }}
                    dragListener={!isCurrent}
                  >
                    <span className="queue-grip faint" aria-hidden="true">
                      {isCurrent ? <Icon name="disc" size={14} /> : "⋮⋮"}
                    </span>
                    <button type="button" className="queue-main" onClick={() => p.jumpTo(qi)} title="Tocar agora">
                      {song.has_cover ? (
                        <img className="queue-cover" src={coverUrl(song.id)} alt="" loading="lazy" />
                      ) : (
                        <span className="queue-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} />
                      )}
                      <span className="queue-text">
                        <span className="queue-title">{song.title}</span>
                        <span className="small muted">{song.artist || "Artista desconhecido"}</span>
                      </span>
                      <span className="mono faint small">{song.duration ? clock(song.duration) : ""}</span>
                    </button>
                    {!isCurrent && (
                      <button type="button" className="player-btn queue-remove" aria-label={`Tirar ${song.title} da fila`} onClick={() => remove(qi, key)}>
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </Reorder.Item>
                );
              })}
            </RowPresence>
          </Reorder.Group>
        )}
      </motion.aside>
    </motion.div>
  );
}

/** Presença das linhas da fila: só com `on` (fila curta); senão as linhas entram e saem na hora. */
function RowPresence({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? (
    <AnimatePresence mode="popLayout" initial={false}>
      {children}
    </AnimatePresence>
  ) : (
    <>{children}</>
  );
}

/** Entrada e saída do popover do timer (barra do player e Tocando agora no celular). */
export const popoverMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.18, ease: EASE_OUT } },
  exit: { opacity: 0, y: 4, transition: { duration: 0.12, ease: EASE_IN } },
};

const SLEEP_OPTIONS: (number | "track")[] = [15, 30, 45, 60, 90, "track"];

/** Timer para dormir: pausa depois de N minutos (baixando o volume) ou no fim da música. */
export function SleepMenu({ onDone }: { onDone: () => void }) {
  const p = usePlayer();
  const [, tick] = useState(0);
  useEffect(() => {
    if (p.sleep?.kind !== "minutes") return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [p.sleep]);
  const left = p.sleep?.kind === "minutes" ? Math.max(0, (p.sleep.endsAt - Date.now()) / 1000) : 0;
  return (
    <div className="menu-pop glass" role="menu" aria-label="Timer para dormir">
      <span className="eyebrow">Timer para dormir</span>
      {p.sleep && (
        <p className="small muted">{p.sleep.kind === "track" ? "Pausa no fim desta música." : `Pausa em ${clock(left)}.`}</p>
      )}
      <div className="menu-grid">
        {SLEEP_OPTIONS.map((o) => (
          <button
            key={String(o)}
            type="button"
            role="menuitem"
            className="menu-chip"
            onClick={() => {
              p.setSleep(o);
              onDone();
            }}
          >
            {o === "track" ? "Fim da música" : `${o} min`}
          </button>
        ))}
      </div>
      {p.sleep && (
        <button
          type="button"
          role="menuitem"
          className="btn-ghost small-btn"
          onClick={() => {
            p.setSleep(null);
            onDone();
          }}
        >
          Desligar timer
        </button>
      )}
    </div>
  );
}
