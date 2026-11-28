// O que o fundo desenha a cada quadro: a seda e, por cima dela, o vidro líquido dos painéis.
// Os painéis são os elementos com a classe `pane`; o shader recebe o retângulo de cada um.

/** Precisa bater com o tamanho dos arrays em silk.wgsl e webgl.ts. */
export const MAX_PANES = 12;

export interface Scene {
  time: number;
  light: number;
  /** Tamanho do canvas em px de CSS. */
  width: number;
  height: number;
  count: number;
  /** x, y, largura e altura de cada painel, em px de CSS a partir do topo. */
  panes: Float32Array;
  /** raio do canto e opacidade de cada painel (os outros dois campos ficam em zero). */
  style: Float32Array;
}

export interface Renderer {
  draw(scene: Scene): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createScene(): Scene {
  return {
    time: 0,
    light: 0,
    width: 1,
    height: 1,
    count: 0,
    panes: new Float32Array(MAX_PANES * 4),
    style: new Float32Array(MAX_PANES * 4),
  };
}

const MARGIN = 48; // a sombra passa um pouco da borda do painel
const panes = typeof document === "undefined" ? null : document.getElementsByClassName("pane");
let radii = new WeakMap<Element, number>();

/** Esquece os raios guardados (uma media query pode ter mudado o border-radius). */
export function resetPaneCache() {
  radii = new WeakMap();
}

function radiusOf(el: Element, w: number, h: number): number {
  let raw = radii.get(el);
  if (raw === undefined) {
    const value = getComputedStyle(el).borderTopLeftRadius;
    // "50%" vira negativo para lembrar que é proporcional ao menor lado
    raw = value.endsWith("%") ? -parseFloat(value) / 100 : parseFloat(value) || 0;
    radii.set(el, raw);
  }
  const r = raw < 0 ? -raw * Math.min(w, h) : raw;
  return Math.min(r, w / 2, h / 2);
}

/**
 * Opacidade efetiva do painel durante a entrada e a saída das telas. O motion marca os
 * elementos que anima com opacidade inline, mas anima pelo WAAPI: o valor do quadro atual só
 * aparece no estilo computado. Os outros ancestrais nem são consultados.
 */
function opacityOf(el: HTMLElement): number {
  let o = 1;
  for (let e: HTMLElement | null = el; e && e !== document.body; e = e.parentElement) {
    if (e.style.opacity) o *= parseFloat(getComputedStyle(e).opacity);
  }
  return o;
}

/** Lê a posição dos painéis visíveis. Devolve true se algo mudou desde o último quadro. */
export function collectPanes(scene: Scene): boolean {
  if (!panes) return false;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let n = 0;
  let changed = false;
  const put = (arr: Float32Array, i: number, v: number) => {
    if (arr[i] !== v) {
      arr[i] = v;
      changed = true;
    }
  };
  for (const el of panes) {
    if (n >= MAX_PANES) break;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < -MARGIN || r.top > vh + MARGIN || r.right < -MARGIN || r.left > vw + MARGIN) continue;
    const o = opacityOf(el as HTMLElement);
    if (o <= 0.01) continue;
    const i = n * 4;
    put(scene.panes, i, r.left);
    put(scene.panes, i + 1, r.top);
    put(scene.panes, i + 2, r.width);
    put(scene.panes, i + 3, r.height);
    put(scene.style, i, radiusOf(el, r.width, r.height));
    put(scene.style, i + 1, o);
    n++;
  }
  if (scene.count !== n) {
    scene.count = n;
    changed = true;
  }
  return changed;
}
