import { plural, speed } from "../format";
import type { Job } from "../types";

/** Prontas, falhas (inclui as não encontradas) e o que ainda espera: os três números do cartão do download no celular. */
export function jobCounts(job: Job): { done: number; failed: number; queued: number } {
  const s = job.summary;
  const failed = s.failed + s.not_found;
  return { done: s.done, failed, queued: Math.max(0, s.total - s.done - failed) };
}

/** "12 de 40 · 2,4 MB/s · ~3 min": velocidade e tempo só enquanto baixa e quando há valor. */
export function jobLine(job: Job): string {
  const s = job.summary;
  const live = job.status === "running";
  return [
    `${s.done} de ${s.total}`,
    live && s.speed > 0 ? speed(s.speed) : "",
    live && s.eta && s.eta > 0 ? `~${Math.max(1, Math.round(s.eta / 60))} min` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const countLabels = (c: { done: number; failed: number; queued: number }) => ({
  done: plural(c.done, "pronta", "prontas"),
  failed: plural(c.failed, "falha", "falhas"),
  queued: `${c.queued} na fila`,
});
