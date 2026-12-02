import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { usePlayer } from "../player";
import { useMedia } from "../useMedia";
import { Icon } from "./Icon";
import { SleepMenu, popoverMotion } from "./QueuePanel";
import { usePopover } from "./usePopover";

/**
 * Volume e timer para dormir na tela Tocando agora. No celular a barra do player não tem lugar para
 * eles: é aqui que ficam, com alvos de 44 px.
 */
export function NpExtras() {
  const p = usePlayer();
  const phone = useMedia("(max-width: 860px)"); // o mesmo corte da barra de abas; acima disso a barra do player tem os dois
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const muted = p.volume === 0;
  // o popover do timer fecha ao clicar fora e com Esc (só ele, não a tela Tocando agora)
  const close = usePopover(open, setOpen, anchor, button);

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
          ref={button}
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
            <motion.div className="menu-wrap" {...popoverMotion}>
              <SleepMenu onDone={close} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
