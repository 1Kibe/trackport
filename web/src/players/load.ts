// Cada player num módulo próprio, carregado só quando é escolhido: nada dele entra na abertura do app.
import type { Stage } from "../look/look";
import type { DiscLoop, DiscSignal } from "../nowplaying/discLoop";
import type { Cadence } from "../nowplaying/discPace";
import type { Quality } from "../nowplaying/discQuality";
import type { SizeSource } from "../nowplaying/discSize";
import type { RGB } from "./palette";

export interface PlayerOptions {
  reducedMotion: boolean;
  size?: SizeSource;
  cadence?: Cadence;
  /** o degrau de resolução (nowplaying/discQuality.ts): o laço conta o ritmo dos quadros nele */
  quality?: Quality;
  backdrop?: RGB;
  /** o que o desenho pede à página (as teclas do CD player) */
  onSignal?: (signal: DiscSignal) => void;
}

/** Os desenhos que este app tem além do CD de hoje. */
export function isPlayerStage(stage: Stage | undefined): stage is Stage {
  return stage?.kind === "cd" || stage?.kind === "cd-player" || stage?.kind === "vinyl" || stage?.kind === "tape";
}

/**
 * Adianta, na CPU e sem placa, a parte da abertura que não depende da música (as peças e o relevo da fita):
 * a página pede quando o app fica parado, e a primeira abertura fica igual às seguintes. O CD solto não
 * tem o que adiantar, e o vinil monta com as peças do three (nada a guardar).
 */
export async function preparePlayer(stage: Stage, pause: () => Promise<void>): Promise<void> {
  switch (stage.kind) {
    case "cd-player":
      return (await import("./cd/cdPlayer")).prepareCdPlayer(pause);
    case "tape":
      return (await import("./tape/tape")).prepareTape(pause);
  }
}

/** Cria o player (WebGL2) no canvas. Lança erro sem WebGL2: a tela fica com o que faz hoje. */
export async function createPlayer(stage: Stage, canvas: HTMLCanvasElement | OffscreenCanvas, opts: PlayerOptions): Promise<DiscLoop> {
  switch (stage.kind) {
    case "cd":
      return (await import("./cd/looseCd")).createLooseCd(canvas, opts);
    case "cd-player":
      return (await import("./cd/cdPlayer")).createCdPlayer(canvas, opts);
    case "vinyl":
      return (await import("./vinyl/vinyl")).createVinyl(canvas, opts);
    case "tape":
      return (await import("./tape/tape")).createTape(canvas, { ...opts, style: stage.style, standing: stage.standing });
    default:
      throw new Error(`player sem desenho: ${(stage as Stage).kind}`);
  }
}
