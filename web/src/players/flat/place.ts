// Onde o player chapado fica na caixa .np-art: a mesma conta dos players de volume (players/frames.ts).
import type { StageFrame } from "../frames";
import type { FlatKind } from "./types";

/**
 * `k` (px por mm) e o canto de cima à esquerda do objeto, em px, numa caixa quadrada de `boxPx`: o objeto cabe
 * como o `StageFrame` manda, e a âncora dele cai no centro da caixa, deslocada por `dx` e `dy` (em unidades).
 */
export function placeFlat(boxPx: number, frame: StageFrame, kind: FlatKind): { k: number; left: number; top: number } {
  if (kind.fill) {
    // o objeto inteiro, centrado, com `fill` do lado da caixa no lado maior dele
    const [w, h] = kind.size;
    const k = (boxPx * kind.fill) / Math.max(w, h);
    return { k, left: (boxPx - w * k) / 2, top: (boxPx - h * k) / 2 };
  }
  const k = boxPx / (frame.box * kind.unitMm);
  const unit = kind.unitMm * k;
  return {
    k,
    left: boxPx / 2 + (frame.dx ?? 0) * unit - kind.anchor[0] * k,
    top: boxPx / 2 + (frame.dy ?? 0) * unit - kind.anchor[1] * k,
  };
}
