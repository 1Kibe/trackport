// Quantos quadros por segundo a seda anda. O vidro dos painéis não depende disto: ele redesenha
// sempre que um painel se move, para acompanhar a rolagem e as animações.

/** Sem mouse, toque, rolagem ou tecla por este tempo, a seda passa a andar com menos quadros. */
export const IDLE_AFTER_MS = 5000;
const ACTIVE_FPS = 30;
const TOUCH_FPS = 20; // celular: GPU mais fraca e bateria
const IDLE_FPS = 15;
/** Folga para o quadro que chega um pouco adiantado não ser pulado (a tela não é exata). */
const SLACK_MS = 4;

export interface PaceInput {
  /** a pessoa pediu menos movimento no sistema */
  reduced: boolean;
  /** a janela (ou o app do celular) está em foco */
  focused: boolean;
  /** há quanto tempo não há mouse, toque, rolagem ou tecla */
  idleMs: number;
  /** a seda reage à música e há música tocando */
  reacting: boolean;
  /** aparelho de toque (celular ou tablet) */
  touch: boolean;
}

/** 0 quando a seda fica parada no quadro atual. */
export function silkFps({ reduced, focused, idleMs, reacting, touch }: PaceInput): number {
  if (reduced || !focused) return 0;
  if (reacting || idleMs < IDLE_AFTER_MS) return touch ? TOUCH_FPS : ACTIVE_FPS;
  return IDLE_FPS;
}

/** O próximo quadro da seda já pode ser desenhado. */
export function due(now: number, last: number, fps: number): boolean {
  return fps > 0 && now - last >= 1000 / fps - SLACK_MS;
}

/**
 * Tempo da seda neste quadro. Só anda no compasso dela (`tick`): rolar, mexer painéis e trocar de capa
 * redesenham o vidro, mas a seda continua a mesma. Com movimento reduzido, fica parada em 45.
 */
export function silkTime(o: { tick: boolean; still: boolean; clock: number; time: number }): number {
  return o.still ? 45 : o.tick ? o.clock : o.time;
}
