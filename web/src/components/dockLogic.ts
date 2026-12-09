import type { View } from "./Sidebar";

/**
 * O que ocupa a linha de cima da barra de baixo. `controls`: há um download ativo; `playing`: há uma
 * música carregada no player. Na aba Downloads o controle do download toma o lugar do mini player.
 */
export function dockRow({ view, controls, playing }: { view: View; controls: boolean; playing: boolean }): "control" | "mini" | "none" {
  if (controls && view === "downloads") return "control";
  return playing ? "mini" : "none";
}

/** O ponto na aba Downloads: há download ativo e a pessoa não está nela. */
export function downloadsDot(view: View, activeCount: number): boolean {
  return view !== "downloads" && activeCount > 0;
}
