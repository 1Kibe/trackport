import { ACTIVE_JOB, type Job } from "../types";
import type { View } from "./Sidebar";

export type DownloadProgress = { done: number; total: number };

/**
 * O progresso somado dos downloads ativos (o anel e o "12/40" da barra lateral). Null enquanto não há total:
 * nada ativo, ou a lista ainda sendo lida.
 */
export function downloadProgress(jobs: Pick<Job, "status" | "summary">[]): DownloadProgress | null {
  let done = 0;
  let total = 0;
  for (const job of jobs) {
    if (!ACTIVE_JOB.includes(job.status)) continue;
    done += job.summary.done;
    total += job.summary.total;
  }
  return total > 0 ? { done, total } : null;
}

/** A linha de cima da barra de baixo mostra o controle do download (no lugar do mini player) só na aba Downloads, com download ativo. */
export function showControlRow(view: View, hasJob: boolean): boolean {
  return hasJob && view === "downloads";
}

/** O ponto na aba Downloads: há download ativo e a pessoa não está nela. */
export function downloadsDot(view: View, activeCount: number): boolean {
  return view !== "downloads" && activeCount > 0;
}
