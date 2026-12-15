// Só o CD chapado: o disco de 120 mm girando, com o reflexo parado por cima. Pintado uma vez; gira por camada.
import type { CenterColor } from "../palette";
import { circle, div, layer, mono, rgba, ring, shadow, TAU } from "./paint";
import { Spin } from "./spin";
import type { FlatInput, FlatKind, FlatPlayer } from "./types";

/** O disco de 120 mm, centro em (0, 0): capa na prata, centro de uma cor, borda e furo transparentes. */
export function paintCd(g: CanvasRenderingContext2D, img: CanvasImageSource, center: CenterColor) {
  g.save();
  g.beginPath();
  g.arc(0, 0, 58.6, 0, TAU);
  g.arc(0, 0, 23.2, 0, TAU, true);
  g.clip();
  g.drawImage(img, -60, -60, 120, 120);
  g.restore();
  ring(g, 58.2, 58.9, "rgba(225,228,236,.9)");
  ring(g, 58.9, 60, "rgba(235,238,245,.42)");
  ring(g, 22.2, 23.4, "#d4d7de");
  ring(g, 11.6, 22.2, rgba(center.color));
  g.strokeStyle = rgba(center.letter, 0.4);
  g.lineWidth = 0.35;
  for (const r of [15.2, 16.4, 20.6]) {
    circle(g, 0, 0, r);
    g.stroke();
  }
  g.fillStyle = rgba(center.letter, 0.85);
  g.font = mono(700, 1.9);
  g.textAlign = "center";
  for (const [i, ch] of [..."TRACKPORT"].entries()) {
    g.save();
    g.rotate(-0.62 + i * 0.155);
    g.fillText(ch, 0, -17.6);
    g.restore();
  }
  g.textAlign = "left";
  ring(g, 7.5, 11.6, "rgba(255,255,255,.26)");
  ring(g, 7.5, 8.1, "rgba(255,255,255,.4)");
}

/** O reflexo do CD: dois feixes opostos que ficam parados enquanto o disco gira por baixo. */
export function paintCdShine(g: CanvasRenderingContext2D, r0 = 23.4, r1 = 58.6) {
  g.save();
  g.beginPath();
  g.arc(0, 0, r1, 0, TAU);
  g.arc(0, 0, r0, 0, TAU, true);
  g.clip();
  const c = g.createConicGradient(-2.2, 0, 0);
  const s = (p: number, color: string) => c.addColorStop(p, color);
  s(0, "rgba(255,255,255,0)");
  s(0.05, "rgba(255,255,255,.34)");
  s(0.085, "rgba(150,230,255,.16)");
  s(0.12, "rgba(255,170,240,.1)");
  s(0.17, "rgba(255,255,255,0)");
  s(0.5, "rgba(255,255,255,0)");
  s(0.55, "rgba(255,255,255,.3)");
  s(0.585, "rgba(255,235,150,.14)");
  s(0.62, "rgba(150,230,255,.08)");
  s(0.67, "rgba(255,255,255,0)");
  s(1, "rgba(255,255,255,0)");
  g.fillStyle = c;
  g.fillRect(-60, -60, 120, 120);
  g.restore();
}

/** As duas camadas do CD (o disco que gira e o reflexo parado), em (0, 0) de um quadrado de 120 mm. */
export function cdLayers(input: FlatInput): { disc: HTMLCanvasElement; shine: HTMLCanvasElement } {
  const { k, dpr, cover, colors } = input;
  return {
    disc: layer(120, 120, k, dpr, (g) => {
      g.translate(60, 60);
      paintCd(g, cover, colors.center);
    }, "flat-spin"),
    shine: layer(120, 120, k, dpr, (g) => {
      g.translate(60, 60);
      paintCdShine(g);
    }),
  };
}

export const LOOSE_CD: FlatKind = {
  size: [120, 120],
  anchor: [60, 60],
  unitMm: 60,
  create(input: FlatInput): FlatPlayer {
    const { k, dpr, reduced } = input;
    const obj = div("flat-obj");
    obj.style.width = `${120 * k}px`;
    obj.style.height = `${120 * k}px`;
    if (reduced) obj.classList.add("flat-reduced");
    obj.append(shadow(120, 120, k, dpr, (g) => circle(g, 60, 60, 59.6), { blur: 3.5, dy: 3.5, alpha: 0.38 }));
    const { disc, shine } = cdLayers(input);
    obj.append(disc, shine);
    const spin = new Spin(disc, 0.42, reduced);
    return {
      el: obj,
      time() {},
      play(on, still) {
        const run = on && !still;
        spin.to(run ? 1 : 0, run ? 600 : 1100);
      },
      dispose() {
        spin.dispose();
        obj.remove();
      },
    };
  },
};
