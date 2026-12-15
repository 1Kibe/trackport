// A cor média da seda atrás do player, em luz linear: os players somam luz por cima da seda de verdade
// (camada transparente) e usam esta estimativa só para acertar o tom do que somam. Lê as cores que a
// própria seda usa no tema atual (Ajustes > Personalização > Fundo), sem tocar nela.
import { hexToRgb } from "../background/color";
import { musicBackground } from "../background/music";
import { resolve } from "../background/palette";
import { background } from "../background/store";
import type { RGB } from "./palette";

const WEIGHTS = [0.45, 0.3, 0.17, 0.08];
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function silkBackdrop(): RGB {
  const theme = typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark";
  // com as cores ou a capa da música, a seda fica escura nos dois temas (só os painéis clareiam no claro)
  const silk = musicBackground.get().mode === "off" ? theme : "dark";
  const { hex } = resolve(background.get()[silk], silk);
  const out: RGB = [0, 0, 0];
  hex.forEach((h, i) => {
    const c = hexToRgb(h);
    for (let k = 0; k < 3; k++) out[k] += linear(c[k]) * WEIGHTS[i];
  });
  return out;
}
