// Troca suave do fundo conforme a música: a capa de antes passa para a nova em FADE_MS. É só o
// relógio da troca; quem desenha (SilkBackground) lê `sample` a cada quadro.
import type { Cover } from "../background/cover";

/** Duração da troca de uma capa para outra. */
export const FADE_MS = 800;

/** Maior passo da camada de leitura durante a troca de capa (ver veilAt). */
export const VEIL_STEP = 0.08;

/**
 * A camada de leitura (`--music-veil`) no ponto `t` (0 a 1, já suavizado) da troca de `from` para `to`.
 * Cada valor novo redesenha as sombras de todas as letras e ícones do Tocando agora, então ela não acompanha
 * cada quadro: anda em degraus iguais de no máximo VEIL_STEP, presos ao progresso da troca, e o último
 * cai antes do fim, enquanto o vidro ainda está mudando. Capas parecidas (menos de um degrau de diferença)
 * mudam no meio da troca; antes, ficavam paradas e pulavam no fim, depois que o vidro já tinha parado.
 */
export function veilAt(from: number, to: number, t: number): number {
  if (t >= 1 || from === to) return to;
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / VEIL_STEP - 1e-9)); // 0,38 - 0,3 dá 0,07999…
  const k = Math.round(Math.max(0, t) * n);
  return k >= n ? to : from + ((to - from) * k) / n;
}

/** O que o fundo mostra: uma capa, ou null para a seda de sempre (com as cores escolhidas). */
export interface Look {
  cover: Cover | null;
}

export interface Sample {
  /** 0 mostra `from`, 1 mostra `to` (já suavizado) */
  t: number;
  from: Look;
  to: Look;
  fading: boolean;
}

const NONE: Look = { cover: null };

export function createBackdrop() {
  let from = NONE;
  let to = NONE;
  let start = 0;
  let instant = true;

  const progress = (now: number) => {
    if (instant) return 1;
    const x = Math.min(1, Math.max(0, (now - start) / FADE_MS));
    return x * x * (3 - 2 * x);
  };

  return {
    /**
     * Passa para outro fundo e devolve se mudou (a mesma capa de novo não muda nada). `immediate` pula a troca (movimento reduzido ou primeiro desenho). Se
     * chegar outra capa no meio da troca, a mais nova vence e parte da que estava chegando.
     */
    go(look: Look, now: number, immediate: boolean): boolean {
      if (look.cover === to.cover) {
        if (immediate) instant = true; // movimento reduzido ligado no meio da troca: termina na hora
        return false;
      }
      from = to;
      to = look;
      start = now;
      instant = immediate;
      return true;
    },
    sample(now: number): Sample {
      const t = progress(now);
      return { t, from, to, fading: !instant && now - start < FADE_MS };
    },
    current: () => to,
  };
}
