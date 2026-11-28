import { AnimatePresence, motion, Reorder } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { coverUrl, usePlayer } from "../player";
import { Icon } from "./Icon";
import { COVERS } from "./TrackList";

/**
 * Fila ("A seguir"): a música atual em destaque e as próximas, que dá para arrastar para mudar a
 * ordem (mouse ou dedo, pela alça), tocar na hora ou tirar da fila.
 */
export function QueuePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePlayer();
  // ordem local durante o arraste (índices da fila); a fila só muda ao soltar
  const [order, setOrder] = useState<number[]>([]);
  useEffect(() => setOrder(p.queue.map((_, i) => i)), [p.queue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const commit = (dragged: number) => {
    const to = order.indexOf(dragged);
    if (to >= 0 && to !== dragged) p.move(dragged, to);
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="queue-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.aside
            className="queue-panel glass"
            role="dialog"
            aria-label="Fila"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="queue-head">
              <div>
                <span className="eyebrow">Fila</span>
                <h2>A seguir</h2>
              </div>
              <button type="button" className="player-btn" aria-label="Fechar a fila" onClick={onClose}>
                <Icon name="close" size={16} />
              </button>
            </header>
            {p.queue.length === 0 ? (
              <p className="muted small">Nada na fila.</p>
            ) : (
              <Reorder.Group axis="y" values={order} onReorder={setOrder} className="queue-list">
                {order.map((qi) => {
                  const song = p.queue[qi];
                  if (!song) return null;
                  const isCurrent = qi === p.index;
                  const played = qi < p.index;
                  const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
                  return (
                    <Reorder.Item
                      key={qi}
                      value={qi}
                      className={`queue-item ${isCurrent ? "is-current" : ""} ${played ? "is-played" : ""}`}
                      onDragEnd={() => commit(qi)}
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
                        <button type="button" className="player-btn queue-remove" aria-label={`Tirar ${song.title} da fila`} onClick={() => p.removeAt(qi)}>
                          <Icon name="close" size={14} />
                        </button>
                      )}
                    </Reorder.Item>
                  );
                })}
              </Reorder.Group>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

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
