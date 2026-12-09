// A janela do desktop (acima da largura do celular): completa ou estreita. Na estreita a lateral fica só
// com os ícones e o painel da direita não cabe.
import type { SideMode } from "./menuState";

export type DeskMode = "full" | "narrow";

/** Abaixo desta largura a janela é estreita. */
const NARROW_BELOW = 1200;

export const NARROW_QUERY = `(max-width: ${NARROW_BELOW - 0.02}px)`;

export function deskMode(width: number): DeskMode {
  return width < NARROW_BELOW ? "narrow" : "full";
}

/**
 * O menu que aparece: na janela estreita ele fica só com os ícones (escondido continua escondido). Vale
 * só para a tela; a escolha guardada não muda, e ao alargar a janela ela volta.
 */
export function shownSideMode(mode: SideMode, narrow: boolean): SideMode {
  return narrow && mode !== "hidden" ? "compact" : mode;
}

/**
 * Onde o player aparece no desktop: inteiro no painel da direita ou, com o painel fechado (ou sem espaço
 * para ele, na janela estreita), o mini na base da área principal. No celular quem cuida é a barra de baixo.
 * `side` é a escolha guardada, que a janela estreita não muda.
 */
export function deskPlayerView(o: { phone: boolean; narrow: boolean; side: boolean; song: boolean }): "panel" | "mini" | "none" {
  if (o.phone || !o.song) return "none";
  return o.side && !o.narrow ? "panel" : "mini";
}
