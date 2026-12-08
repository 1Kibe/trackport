// Os tipos da cena e do desenho da seda, sem nada da página: o worker de desenho (draw/worker.ts) usa
// estes tipos e o desenho WebGL sem puxar a store do fundo nem o DOM.
import type { ShaderPalette } from "../background/store";

/** Precisa bater com o tamanho dos arrays em silk.wgsl e webgl.ts. */
export const MAX_PANES = 12;

export interface Scene {
  time: number;
  /** Tema da interface (0 escuro, 1 claro): o vidro dos painéis. */
  light: number;
  /**
   * Tema da seda (0 escuro, 1 claro). Com o fundo conforme a música ligado, a seda fica como no escuro
   * em qualquer tema; só o vidro dos painéis segue o tema da interface.
   */
  silkLight: number;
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
  setCover(image: HTMLCanvasElement | ImageBitmap | null): void;
  draw(scene: Scene): void;
  /** Tamanho do canvas em pixels, na resolução do vidro (glassScale); o WebGPU acompanha a tela sozinho. */
  resize(width: number, height: number): void;
  dispose(): void;
  /** Resolve quando o que foi mandado já foi desenhado (o desenho num worker responde depois). */
  flush?(): Promise<void>;
}
