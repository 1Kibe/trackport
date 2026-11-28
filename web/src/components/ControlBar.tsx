import { motion } from "motion/react";
import { useState } from "react";
import { api } from "../api";
import { clock, speed } from "../format";
import { useLiquidGlass } from "../glass";
import type { Theme } from "../theme";
import type { Job } from "../types";
import { Icon } from "./Icon";

/** Barra flutuante de controle do download em andamento (vidro com liquidGL). */
export function ControlBar({ job, theme }: { job: Job; theme: Theme }) {
  const s = job.summary;
  const paused = job.status === "paused";
  const [busy, setBusy] = useState(false);
  useLiquidGlass(".control-bar", true, theme === "dark" ? "rgba(10,12,34,0.35)" : "rgba(255,255,255,0.35)");

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const detail = paused
    ? "as faixas em andamento voltam para a fila"
    : job.status === "resolving"
      ? "lendo a lista de faixas"
      : `${speed(s.speed)}${s.eta ? ` · faltam ≈ ${clock(s.eta)}` : ""}`;

  return (
    <motion.div
      className="control-bar glass"
      role="region"
      aria-label="Controles do download"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="control-text">
        <div className="control-line">
          <strong>{paused ? "Pausado" : job.status === "resolving" ? "Preparando" : `${s.done} de ${s.total} faixas`}</strong>
          <span className="muted ellipsis">{detail}</span>
        </div>
        <span className="bar thick" aria-hidden="true">
          <motion.span className="bar-fill" initial={false} animate={{ scaleX: s.progress }} transition={{ type: "spring", stiffness: 80, damping: 22 }} />
        </span>
      </div>
      {job.status !== "resolving" && (
        <motion.button
          type="button"
          className="btn-ghost"
          disabled={busy}
          whileTap={{ scale: 0.96 }}
          onClick={() => act(() => (paused ? api.resume(job.id) : api.pause(job.id)))}
        >
          <Icon name={paused ? "play" : "pause"} size={16} />
          {paused ? "Continuar" : "Pausar"}
        </motion.button>
      )}
      <motion.button
        type="button"
        className="btn-ghost icon-only"
        aria-label="Cancelar download"
        title="Cancelar download"
        disabled={busy}
        whileTap={{ scale: 0.96 }}
        onClick={() => act(() => api.cancel(job.id))}
      >
        <Icon name="close" size={16} />
      </motion.button>
    </motion.div>
  );
}
