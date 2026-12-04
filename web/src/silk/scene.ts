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
  /** esquerda, topo, direita e base da área que rola em que cada painel está (recorte enorme: nenhuma). */
  clip: Float32Array;
  /** 1 se o topo (x) e a base (y) da área que rola esmaecem (há mais conteúdo desse lado); 0 corta seco. */
  fade: Float32Array;
  /** Interação fluida: posição do ponteiro e deslocamento do vidro (px de CSS). Ver fluid.ts. */
  pointer: Float32Array;
  /** As cores da seda nos dois temas (Configurações > Cores do fundo). */
  palette: ShaderPalette;
  /**
   * Fundo conforme a música: quanto da capa que sai (`from`) e da que entra (`to`) aparece na seda,
   * quanto da troca já passou (`t`, 0 a 1) e a camada de leitura (`veil`, 0 a 1: escurece só o vidro dos painéis; o texto direto no fundo ganha o
   * mesmo valor em `--music-veil`).
   */
  cover: { from: number; to: number; t: number; veil: number };
}

export interface Renderer {
  /**
   * Passa para outra capa (quadrada, 512×512) ou, com null, para nenhuma: a que estava chegando vira
   * a que sai, e a nova ocupa a outra textura. É enviada uma vez; o quadro só lê a textura.
   */
  setCover(canvas: HTMLCanvasElement | null): void;
  draw(scene: Scene): void;
  /** Tamanho do canvas em pixels, na resolução do vidro (glassScale); o WebGPU acompanha a tela sozinho. */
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
    clip: new Float32Array(MAX_PANES * 4),
    fade: new Float32Array(MAX_PANES * 4),
    pointer: new Float32Array(4),
    palette: background.shader(),
    cover: { from: 0, to: 0, t: 1, veil: 0 },
  };
}

/** Distância do esmaecimento na borda das áreas que rolam. Igual a FADE nos shaders e a --scroll-fade em styles.css. */
export const FADE = 28;
const NO_CLIP = 1e5;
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
 * A área da tela (.view) quando ela rola: no celular deitado isso só acontece como reserva, para um
 * conteúdo que não cabe de jeito nenhum (os cards ficam parados e as listas rolam dentro deles, sem
 * painel de vidro lá dentro). O card mantém o retângulo e os cantos de verdade, e o shader esmaece o vidro
 * perto da borda da área, com a mesma distância da máscara do DOM. Só vale para a área que de fato rola
 * agora; o retângulo dela é lido uma vez por quadro, não uma vez por card.
 */
const clips = new WeakMap<Element, Element | null>();
interface Clip {
  left: number;
  top: number;
  right: number;
  bottom: number;
  fadeTop: boolean;
  fadeBottom: boolean;
}
const clipRects = new Map<Element, Clip | null>();
function clipOf(el: Element): Clip | null {
  let c = clips.get(el);
  if (c === undefined) {
    c = el.closest(".view");
    clips.set(el, c);
  }
  if (!c) return null;
  let rect = clipRects.get(c);
  if (rect === undefined) {
    if (c.scrollHeight > c.clientHeight + 1) {
      const b = c.getBoundingClientRect();
      // o retângulo da área corta o vidro sempre; só a rampa de esmaecimento depende de haver mais
      // conteúdo daquele lado, como a máscara do DOM (useScrollFade)
      rect = {
        left: b.left,
        right: b.right,
        top: b.top,
        bottom: b.bottom,
        fadeTop: c.hasAttribute("data-fade-start"),
        fadeBottom: c.hasAttribute("data-fade-end"),
      };
    } else {
      rect = null;
    }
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
    const r = el.getBoundingClientRect();
    const c = clipOf(el);
    if (r.width < 2 || r.height < 2) continue;
    // fora da área que rola (ou escondido pelo esmaecimento) o card não tem vidro para desenhar
    if (c && (r.bottom <= c.top || r.top >= c.bottom || r.right <= c.left || r.left >= c.right)) continue;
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
    put(scene.clip, i, c ? c.left : -NO_CLIP);
    put(scene.clip, i + 1, c ? c.top : -NO_CLIP);
    put(scene.clip, i + 2, c ? c.right : NO_CLIP);
    put(scene.clip, i + 3, c ? c.bottom : NO_CLIP);
    put(scene.fade, i, c?.fadeTop ? 1 : 0);
    put(scene.fade, i + 1, c?.fadeBottom ? 1 : 0);
    n++;
  }
  collected.length = n;
  if (scene.count !== n) {
    scene.count = n;
    changed = true;
  }
  return changed;
}
