import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { usePlayer } from "../player";
import { useMedia } from "../useMedia";
import { Icon } from "./Icon";
import { SleepMenu } from "./QueuePanel";

/**
 * Volume e timer para dormir na tela Tocando agora. No celular a barra do player não tem lugar para
 * eles: é aqui que ficam, com alvos de 44 px.
 */
export function NpExtras() {
  const p = usePlayer();
  const phone = useMedia("(max-width: 860px)"); // o mesmo corte da barra de abas; acima disso a barra do player tem os dois
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const muted = p.volume === 0;

  // o popover do timer fecha ao clicar fora; o Esc fecha só ele (não a tela Tocando agora)
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  if (!phone) return null;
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
      <div className="menu-anchor" ref={anchor}>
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
