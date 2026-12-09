import type { View } from "./Sidebar";

/** A linha de cima da barra de baixo mostra o controle do download (no lugar do mini player) só na aba Downloads, com download ativo. */
export function showControlRow(view: View, hasJob: boolean): boolean {
  return hasJob && view === "downloads";
}

/** O ponto na aba Downloads: há download ativo e a pessoa não está nela. */
export function downloadsDot(view: View, activeCount: number): boolean {
  return view !== "downloads" && activeCount > 0;
}
