// O que todo player chapado oferece à vista que o monta.
import type { DiscKey } from "../../nowplaying/npLogic";
import type { FlatColors } from "./colors";

export interface FlatSong {
  title: string;
  artist: string;
  /** segundos */
  duration: number;
  format: string;
  /** número da faixa (o visor do CD player) */
  track: number;
}

export interface FlatInput {
  /** px por mm */
  k: number;
  dpr: number;
  cover: CanvasImageSource;
  colors: FlatColors;
  song: FlatSong;
  /** movimento reduzido: nada gira nem anima */
  reduced: boolean;
  onKey?: (key: DiscKey) => void;
}

export interface FlatPlayer {
  readonly el: HTMLElement;
  /** progresso 0..1, segundos, tocando; `now` sem transição */
  time(progress: number, seconds: number, playing: boolean, now?: boolean): void;
  /** gira ou para; `still` (Econômico): nunca gira */
  play(on: boolean, still: boolean): void;
  /** toque no player: abre a tampa, vira a fita; devolve quando terminou */
  tap?(target: EventTarget | null): Promise<void> | void;
  dispose(): void;
}

/** Um desenho: tamanho e âncora em mm (a âncora é o ponto que vai para o centro do `Stage`). */
export interface FlatKind {
  size: [number, number];
  anchor: [number, number];
  /** o mm que vale 1 na caixa do `StageFrame` */
  unitMm: number;
  /**
   * Cabe inteiro na caixa, com esta fração do lado no lado maior, em vez da conta do `StageFrame`. O vinil chapado
   * tem mesa: na medida do de volume ela passaria da caixa e encostaria no texto.
   */
  fill?: number;
  create(input: FlatInput): FlatPlayer;
}
