// O pedaço de tela de cada player, em volta da caixa do CD (.np-art). Só números: a página usa para pôr o
// canvas no lugar e ler o ponteiro; o player, para pôr a câmera. Medidas na unidade do objeto (o raio do
// disco no CD), a partir do centro dele; a caixa .np-art tem `box` unidades de lado, com o objeto no
// centro. O canvas pode passar da caixa: a sombra é parte do objeto e cai para baixo e para a direita.
import type { Stage } from "../look/look";

export interface Frame {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface StageFrame extends Frame {
  /** lado da caixa .np-art, na mesma unidade */
  box: number;
  /** quanto o centro do objeto fica abaixo do centro da caixa (negativo: acima), na mesma unidade */
  dy?: number;
  /** quanto o centro do objeto fica à direita do centro da caixa (negativo: à esquerda), na mesma unidade */
  dx?: number;
}

/** O CD de hoje: o canvas é a caixa, com 2,5 raios de lado. */
export const CLASSIC_FRAME: StageFrame = { left: 1.25, top: 1.25, right: 1.25, bottom: 1.25, box: 2.5 };

export const STAGE_FRAMES = {
  // a sombra cai até 1,47 raio à direita e 1,40 para baixo (o sol vem de cima, à esquerda, e a seda fica 30 mm atrás)
  cd: { left: 1.25, top: 1.25, right: 1.47, bottom: 1.4, box: 2.5 },
  // CD player (unidade: o raio do disco, 60 mm; o disco fica com 0,87 do tamanho do Só o CD, como nos mockups).
  // Fechado, o aparelho vai de 1,36 raio para cada lado, 1,15 para cima e 1,6 para baixo: o disco sobe 0,225 para
  // ele ficar no meio da caixa. A tampa aberta e o disco subindo chegam a 2,86 para cima; a sombra na seda, até
  // 2,28 à esquerda, 2,58 à direita e 2,41 para baixo (contas e teste em cdPlayer.test.ts).
  "cd-player": { left: 2.3, top: 2.95, right: 2.6, bottom: 2.45, box: 2.87, dy: -0.225 },
  // vinil (unidade: o raio do disco, 150,8 mm). Como nos mockups, o disco tem 1,5 vez o raio do Só o CD (1,53 no
  // computador, 1,50 no celular): a caixa tem 2,5 / 1,5 raios. O toca-discos vai de 1,13 raio à esquerda (o prato)
  // a 1,61 à direita (o contrapeso, no fim da música) e 1,14 para cima e para baixo. Como no mockup, o braço nunca
  // encosta no texto: com o espaço mais curto entre as colunas (40 px numa caixa de 470), o disco fica 0,67 à
  // esquerda do meio (1 raio de CD; nos mockups, 0,71 e 0,82) e a borda da tela corta o prato à esquerda.
  // O canvas passa da caixa para caber a sombra do braço na seda (até 1,78 à direita) e o escuro em volta do
  // prato até ele ficar abaixo de meio tom (8 bits) na borda: a mesa de baixo, mais perto da câmera, pede mais
  // canvas que a de cima (contas e teste em vinyl.test.ts).
  vinyl: { left: 1.45, top: 1.35, right: 1.9, bottom: 1.5, box: 2.5 / 1.5, dx: -0.67 },
} satisfies Record<string, StageFrame>;

export type FramedStage = keyof typeof STAGE_FRAMES;

// Fita cassete (unidade: meia fita, 50,2 mm). Como nos mockups, a fita tem 2,3 raios do Só o CD de comprimento
// (2,28 no computador, 2,30 no celular): a caixa tem 2,5 / 1,15 unidades. O canvas é o recorte em volta da fita
// (REGION em tapeView.ts): 1,3 x 1,0 comprimento de fita deitada, no computador, e 0,98 x 1,3 em pé, no celular.
// A fita inclinada, virando ou dando a volta da troca de música cabe nele inteira (teste em tape.test.ts).
export const TAPE_FRAMES = {
  lying: { left: 1.3, right: 1.3, top: 1, bottom: 1, box: 2.5 / 1.15 },
  standing: { left: 0.98, right: 0.98, top: 1.3, bottom: 1.3, box: 2.5 / 1.15 },
} satisfies Record<string, StageFrame>;

/** O quadro de um desenho, ou nada para o CD de hoje. */
export function frameOf(stage: Stage): StageFrame | null {
  if (stage.kind === "tape") return stage.standing ? TAPE_FRAMES.standing : TAPE_FRAMES.lying;
  return stage.kind in STAGE_FRAMES ? STAGE_FRAMES[stage.kind as FramedStage] : null;
}

/** Onde o centro do objeto cai no canvas, de 0 a 1 (y de cima para baixo), com o canvas na proporção do quadro. */
export function framePlacement(f: Frame) {
  return { cx: f.left / (f.left + f.right), cy: f.top / (f.top + f.bottom) };
}

/**
 * O quadro dentro de um canvas de `w` x `h` (a caixa nem sempre é quadrada: num tablet ela fica mais baixa):
 * o objeto fica inteiro, sem distorcer, centrado na sobra. `scale` = pixels por unidade; `cx`, `cy` = o
 * centro do objeto, de 0 a 1 (y de cima para baixo).
 */
export function frameFit(w: number, h: number, f: Frame) {
  const fw = f.left + f.right;
  const fh = f.top + f.bottom;
  const scale = Math.min(w / fw, h / fh);
  return { scale, cx: ((w - scale * fw) / 2 + scale * f.left) / w, cy: ((h - scale * fh) / 2 + scale * f.top) / h };
}

/** O canvas em porcentagem da caixa .np-art. */
export function frameCss(f: StageFrame) {
  const pct = (v: number) => `${((v / f.box) * 100).toFixed(3)}%`;
  return {
    left: pct(f.box / 2 + (f.dx ?? 0) - f.left),
    top: pct(f.box / 2 + (f.dy ?? 0) - f.top),
    width: pct(f.left + f.right),
    height: pct(f.top + f.bottom),
  };
}

/** Um ponto da tela em unidades do objeto (0 no centro, y para baixo), dado o retângulo do canvas. */
export function framePoint(e: { clientX: number; clientY: number }, r: { left: number; top: number; width: number; height: number }, f: Frame): [number, number] {
  const w = Math.max(1, r.width);
  const h = Math.max(1, r.height);
  const fit = frameFit(w, h, f);
  return [(e.clientX - r.left - fit.cx * w) / fit.scale, (e.clientY - r.top - fit.cy * h) / fit.scale];
}
