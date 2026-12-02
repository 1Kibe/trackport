import { motion } from "motion/react";
import { useState } from "react";
import { api } from "../api";
import { clock, speed } from "../format";
import type { Job } from "../types";
import { Icon } from "./Icon";

/**
 * Barra flutuante de controle do download em andamento. Fica com o vidro do CSS: ela passa por
 * cima da lista de faixas, e o backdrop-filter desfoca o que está atrás dela, inclusive o painel.
 */
export function ControlBar({ job }: { job: Job }) {
  const s = job.summary;
  const paused = job.status === "paused";
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  // lista colada lendo as músicas: dá para pausar e cancelar também durante a leitura
  const reading = job.reading ?? null;
  const detail = paused
    ? reading
      ? "a leitura continua de onde parou"
      : "as faixas em andamento voltam para a fila"
    : reading
      ? reading.waiting && reading.done === 0
        ? "esperando outra lista terminar de ser lida"
        : "lendo as músicas da lista colada"
      : job.status === "resolving"
        ? "lendo a lista de faixas"
        : `${speed(s.speed)}${s.eta ? ` · faltam ≈ ${clock(s.eta)}` : ""}`;
  const title = paused
    ? "Pausado"
    : reading
      ? `Lendo ${reading.done} de ${reading.total}`
      : job.status === "resolving"
        ? "Preparando"
        : `${s.done} de ${s.total} faixas`;
  const fraction = reading ? (reading.total ? reading.done / reading.total : 0) : s.progress;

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
          <strong>{title}</strong>
          <span className="muted ellipsis">{detail}</span>
        </div>
        <span className="bar thick" aria-hidden="true">
          <motion.span className="bar-fill" initial={false} animate={{ scaleX: fraction }} transition={{ type: "spring", stiffness: 80, damping: 22 }} />
        </span>
      </div>
      {(job.status !== "resolving" || reading) && (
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
