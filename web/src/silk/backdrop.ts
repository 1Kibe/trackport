// Troca suave do fundo conforme a música: a capa de antes passa para a nova em FADE_MS. É só o
// relógio da troca; quem desenha (SilkBackground) lê `sample` a cada quadro.
import type { Cover } from "../background/cover";

/** Duração da troca de uma capa para outra. */
export const FADE_MS = 800;

/** Passo da camada de leitura durante a troca de capa (ver veilDue). */
export const VEIL_STEP = 0.08;

/**
 * Se a camada de leitura (`--music-veil`) deve ser escrita agora. Cada escrita redesenha as sombras de
 * todas as letras e ícones do Tocando agora: durante a troca (`settled` falso) ela anda em degraus de
 * VEIL_STEP, e o valor exato entra quando a troca termina.
 */
export function veilDue(next: number, last: number, settled: boolean): boolean {
  return next !== last && (settled || Math.abs(next - last) >= VEIL_STEP - 1e-9); // 0,38 - 0,3 dá 0,07999…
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
