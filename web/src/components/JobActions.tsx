import { motion } from "motion/react";
import { useState } from "react";
import { api } from "../api";
import { ACTIVE_JOB, type Job } from "../types";
import { Icon } from "./Icon";

/** O que dá para fazer com o download agora, e o que cada botão chama. Null: ele já terminou. */
export function jobControls(job: Job) {
  if (!ACTIVE_JOB.includes(job.status)) return null;
  const paused = job.status === "paused";
  // preparando ainda não há o que pausar; lendo as músicas de uma lista colada, há
  const canToggle = job.status !== "resolving" || !!job.reading;
  return {
    paused,
    toggle: canToggle ? () => (paused ? api.resume(job.id) : api.pause(job.id)) : null,
    cancel: () => api.cancel(job.id),
  };
}

/**
 * Pausar (ou retomar) e Cancelar, os mesmos no cartão do download (desktop) e na barra do celular.
 * `labels`: o desenho do cartão, com o texto nos dois botões. Sem ele, o da barra: Cancelar só com o
 * ícone e, pausado, "Continuar".
 */
export function JobActions({ job, labels = false }: { job: Job; labels?: boolean }) {
  const [busy, setBusy] = useState(false);
  const controls = jobControls(job);
  if (!controls) return null;
  const { paused, toggle, cancel } = controls;
  const verb = !paused ? "Pausar" : labels ? "Retomar" : "Continuar";
  const size = labels ? 16 : 18;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {toggle && (
        <motion.button
          type="button"
          className={labels ? "job-btn" : "act-btn with-label"}
          aria-label={`${verb} o download`}
          title={verb}
          disabled={busy}
          whileTap={{ scale: 0.94 }}
          onClick={() => act(toggle)}
        >
          <Icon name={paused ? "play" : "pause"} size={size} />
          <span className={labels ? undefined : "act-label"}>{verb}</span>
        </motion.button>
      )}
      <motion.button
        type="button"
        className={labels ? "job-btn" : "act-btn"}
        aria-label="Cancelar download"
        title="Cancelar download"
        disabled={busy}
        whileTap={{ scale: 0.94 }}
        onClick={() => act(cancel)}
      >
        <Icon name="close" size={size} />
        {labels && <span>Cancelar</span>}
      </motion.button>
    </>
  );
}
