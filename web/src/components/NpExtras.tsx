import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { usePlayer } from "../player";
import { Icon } from "./Icon";
import { SleepMenu } from "./QueuePanel";

/**
 * Volume e timer para dormir na tela Tocando agora. No celular a barra do player não tem lugar para
 * eles: é aqui que ficam, com alvos de 44 px.
 */
export function NpExtras() {
  const p = usePlayer();
  const [open, setOpen] = useState(false);
  const muted = p.volume === 0;
  return (
    <div className="np-extras">
      <button
        type="button"
        className="player-btn np-extra-btn"
        aria-label={muted ? "Ativar som" : "Silenciar"}
        title={muted ? "Ativar som (M)" : "Silenciar (M)"}
        onClick={p.toggleMute}
      >
        <Icon name={muted ? "volumeOff" : "volume"} size={18} />
      </button>
      <input
        type="range"
        className="player-range volume np-volume"
        min={0}
        max={1}
        step={0.02}
        value={p.volume}
        style={{ "--fill": `${p.volume * 100}%` } as React.CSSProperties}
        aria-label="Volume"
        onChange={(e) => p.setVolume(Number(e.target.value))}
      />
      <div className="menu-anchor">
        <button
          type="button"
          className={`player-btn np-extra-btn ${p.sleep ? "is-on" : ""}`}
          aria-label="Timer para dormir"
          aria-expanded={open}
          title="Timer para dormir"
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="timer" size={18} />
        </button>
        <AnimatePresence>
          {open && (
            <motion.div
              className="menu-wrap"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.15 }}
            >
              <SleepMenu onDone={() => setOpen(false)} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
