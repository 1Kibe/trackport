import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { clock, speed } from "../format";
import type { Job } from "../types";
import { dockMotion, useDock } from "./Dock";
import { Icon } from "./Icon";
import { glass, usePhone } from "./phone";

/**
 * Barra de controle do download em andamento. Em Downloads ela ocupa o lugar do player, no fim da
 * coluna (a música continua tocando). Mesmo vidro dos cards, mesma largura e mesmo raio da barra
 * de abas no celular.
 */
export function ControlBar({ job }: { job: Job | null }) {
  const dock = useDock();
  if (!dock) return null;
  // a mesma barra para qualquer download: trocar de download troca o conteúdo, sem duas barras no dock
  return createPortal(<AnimatePresence>{job && <Bar key="bar" job={job} />}</AnimatePresence>, dock);
}

function Bar({ job }: { job: Job }) {
  const s = job.summary;
  const paused = job.status === "paused";
  const [busy, setBusy] = useState(false);
  const phone = usePhone();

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
    <motion.section className={`control-bar dock-card ${glass(phone)}`} aria-label="Controles do download" {...dockMotion(phone ? 0 : undefined)}>
      <div className="dock-inner">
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
            className="act-btn with-label"
            aria-label={paused ? "Continuar o download" : "Pausar o download"}
            title={paused ? "Continuar" : "Pausar"}
            disabled={busy}
            whileTap={{ scale: 0.94 }}
            onClick={() => act(() => (paused ? api.resume(job.id) : api.pause(job.id)))}
          >
            <Icon name={paused ? "play" : "pause"} size={18} />
            <span className="act-label">{paused ? "Continuar" : "Pausar"}</span>
          </motion.button>
        )}
        <motion.button
          type="button"
          className="act-btn"
          aria-label="Cancelar download"
          title="Cancelar download"
          disabled={busy}
          whileTap={{ scale: 0.94 }}
          onClick={() => act(() => api.cancel(job.id))}
        >
          <Icon name="close" size={18} />
        </motion.button>
      </div>
    </motion.section>
  );
}
