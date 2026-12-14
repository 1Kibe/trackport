import { detectSource } from "../api";
import { plural, speed } from "../format";
import type { Job } from "../types";

export const STATE_LABEL: Record<Job["status"], string> = {
  resolving: "Preparando",
  running: "Baixando",
  paused: "Pausado",
  done: "Concluído",
  failed: "Falhou",
  cancelled: "Cancelado",
};

/** Prontas, falhas (inclui as não encontradas) e o que ainda espera: os três números do cartão do download no celular. */
export function jobCounts(job: Job): { done: number; failed: number; queued: number } {
  const s = job.summary;
  const failed = s.failed + s.not_found;
  return { done: s.done, failed, queued: Math.max(0, s.queued + s.active) };
}

/** Velocidade e tempo que falta: só enquanto baixa e quando há valor. */
function liveParts({ status, summary: s }: Job): string[] {
  if (status !== "running") return [];
  return [s.speed > 0 ? speed(s.speed) : "", s.eta && s.eta > 0 ? `~${Math.max(1, Math.round(s.eta / 60))} min` : ""].filter(Boolean);
}

/** "12 de 40 · 2,4 MB/s · ~3 min": a linha do cartão no celular. */
export function jobLine(job: Job): string {
  return [`${job.summary.done} de ${job.summary.total}`, ...liveParts(job)].join(" · ");
}

/**
 * A barra do cartão no desktop e os textos embaixo dela: à esquerda quantas de quantas (nada antes de a
 * lista ser lida), à direita velocidade e tempo ou, sem eles, o estado do download.
 */
export function jobProgress(job: Job): { fraction: number; left: string; right: string } {
  const { summary: s, reading, status } = job;
  const fraction = reading ? (reading.total ? reading.done / reading.total : 0) : s.progress;
  const left = reading ? `${reading.done} de ${reading.total}` : s.total ? `${s.done} de ${s.total}` : "";
  // sem contagem de leitura fica "Preparando": o nome do cartão já diz que a lista está sendo lida
  const lendo = status === "resolving" && reading ? "Lendo" : "";
  return { fraction, left, right: lendo || liveParts(job).join(" · ") || STATE_LABEL[status] };
}

/** "Spotify · 40 músicas · começou às 21:12": de onde veio e, na música avulsa, em que playlist entrou. */
export function jobOrigin(job: Job): string {
  const tracks = job.tracks?.length ?? 0;
  return [
    job.kind === "list" ? "Lista colada" : detectSource(job.link)?.name,
    tracks ? plural(tracks, "música", "músicas") : "",
    job.dest ? `em ${job.dest}` : "",
    job.started_at ? `começou às ${new Date(job.started_at * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const countLabels = (c: { done: number; failed: number; queued: number }) => ({
  done: plural(c.done, "pronta", "prontas"),
  failed: plural(c.failed, "falha", "falhas"),
  queued: `${c.queued} na fila`,
});
