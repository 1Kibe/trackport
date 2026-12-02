// O que o fundo desenha a cada quadro: a seda e, por cima dela, o vidro líquido dos painéis.
// Os painéis são os elementos com a classe `pane`; o shader recebe o retângulo de cada um.
import { background, type ShaderPalette } from "../background/store";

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
  /** raio do canto, opacidade, índice do painel pai (-1: nenhum) e nível (0 ou 1) de cada painel. */
  style: Float32Array;
  /** Interação fluida: posição do ponteiro e deslocamento do vidro (px de CSS). Ver fluid.ts. */
  pointer: Float32Array;
  /** As cores da seda nos dois temas (Configurações > Cores do fundo). */
  palette: ShaderPalette;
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
    pointer: new Float32Array(4),
    palette: background.shader(),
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

const collected: Element[] = [];

/**
 * Áreas que rolam por dentro (Início, Configurações e, no celular deitado, qualquer tela): o vidro de
 * um card não passa da borda delas. Só vale para a área que de fato rola agora; o retângulo dela é
 * lido uma vez por quadro, não uma vez por card.
 */
const clips = new WeakMap<Element, Element | null>();
const clipRects = new Map<Element, DOMRect | null>();
function clipOf(el: Element): DOMRect | null {
  let c = clips.get(el);
  if (c === undefined) {
    c = el.closest(".view-scroll, .view");
    clips.set(el, c);
  }
  if (!c) return null;
  let rect = clipRects.get(c);
  if (rect === undefined) {
    rect = c.scrollHeight > c.clientHeight + 1 ? c.getBoundingClientRect() : null;
    clipRects.set(c, rect);
  }
  return rect;
}

/** Índice do painel coletado mais próximo que contém este (-1 se é de primeiro nível). */
function parentOf(el: Element, n: number): number {
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    if (e.classList.contains("pane")) {
      const i = collected.indexOf(e);
      return i >= 0 && i < n ? i : -1;
    }
  }
  return -1;
}

/**
 * Lê a posição dos painéis visíveis. Devolve true se algo mudou desde o último quadro.
 * O shader empilha dois níveis: um painel dentro de outro refrata o vidro de fora; um terceiro
 * nível ficaria sem vidro, então é ignorado.
 */
export function collectPanes(scene: Scene): boolean {
  if (!panes) return false;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let n = 0;
  let changed = false;
  clipRects.clear();
  const put = (arr: Float32Array, i: number, v: number) => {
    if (arr[i] !== v) {
      arr[i] = v;
      changed = true;
    }
  };
  for (const el of panes) {
    if (n >= MAX_PANES) break;
    let r: { left: number; top: number; width: number; height: number; right: number; bottom: number } = el.getBoundingClientRect();
    const c = clipOf(el);
    if (c) {
      const left = Math.max(r.left, c.left);
      const top = Math.max(r.top, c.top);
      const right = Math.min(r.right, c.right);
      const bottom = Math.min(r.bottom, c.bottom);
      r = { left, top, right, bottom, width: right - left, height: bottom - top };
    }
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < -MARGIN || r.top > vh + MARGIN || r.right < -MARGIN || r.left > vw + MARGIN) continue;
    const o = opacityOf(el as HTMLElement);
    if (o <= 0.01) continue;
    const parent = parentOf(el, n);
    if (parent >= 0 && scene.style[parent * 4 + 3] > 0) continue;
    collected[n] = el;
    const i = n * 4;
    put(scene.panes, i, r.left);
    put(scene.panes, i + 1, r.top);
    put(scene.panes, i + 2, r.width);
    put(scene.panes, i + 3, r.height);
    put(scene.style, i, radiusOf(el, r.width, r.height));
    put(scene.style, i + 1, o);
    put(scene.style, i + 2, parent);
    put(scene.style, i + 3, parent >= 0 ? 1 : 0);
    n++;
  }
  collected.length = n;
  if (scene.count !== n) {
    scene.count = n;
    changed = true;
  }
  return changed;
}
