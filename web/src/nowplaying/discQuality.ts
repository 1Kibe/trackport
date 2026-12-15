// Degrau automático de resolução dos players, o último recurso: num aparelho que não aguenta nem uns 24 quadros
// por segundo com a imagem cheia, o desenho passa a ter menos pixels (o canvas fica do mesmo tamanho na tela e a
// placa estica a imagem). Menos pixels é menos nitidez: entre 24 e 60 quadros o disco só desenha menos vezes por
// segundo (o freio da GPU, discPace.ts), com a imagem cheia. Só desce, e só quando o próprio aparelho mostra
// que não aguenta: onde aguenta, nada muda.
import { FRAME_MS } from "./discPace";
import type { SizeSource } from "./discSize";

/** A fração do tamanho de sempre, em cada lado, de cada degrau. */
export const QUALITY_STEPS = [1, 0.85, 0.72, 0.6] as const;
/** Quantos quadros seguidos entram na conta antes de decidir. */
export const QUALITY_WINDOW = 36;
/** Com a mediana do intervalo entre quadros acima disto (a maioria abaixo de 24 por segundo), desce um degrau. */
export const SLOW_MS = FRAME_MS * 2.5;
/** Quadros deixados de fora depois de abrir, de mudar de degrau ou de tamanho (shaders e imagens novas). */
export const WARMUP_FRAMES = 12;
/** Intervalo maior que isto é um tranco (música nova, aba voltando), não o ritmo do desenho: fica de fora. */
const HITCH_MS = 250;

export interface Quality {
  /** o degrau de agora (índice em QUALITY_STEPS) */
  readonly step: number;
  /** a fração do tamanho de sempre */
  readonly scale: number;
  /** o tempo entre dois quadros desenhados seguidos (o laço não dormiu entre eles) */
  frame(ms: number): void;
  /** o laço dormiu ou a imagem mudou de tamanho: as medidas de antes não valem mais */
  restart(): void;
  /** avisa quando o degrau muda; devolve a função que para de avisar */
  onChange(cb: () => void): () => void;
}

export function createQuality(start = 0): Quality {
  let step = Math.max(0, Math.min(QUALITY_STEPS.length - 1, start));
  let seen: number[] = [];
  let warm = WARMUP_FRAMES;
  const listeners = new Set<() => void>();
  return {
    get step() {
      return step;
    },
    get scale() {
      return QUALITY_STEPS[step];
    },
    frame(ms) {
      if (!(ms > 0) || ms > HITCH_MS || step === QUALITY_STEPS.length - 1) return;
      if (warm > 0) {
        warm -= 1;
        return;
      }
      seen.push(ms);
      if (seen.length < QUALITY_WINDOW) return;
      const median = seen.slice().sort((a, b) => a - b)[seen.length >> 1];
      seen = [];
      if (median <= SLOW_MS) return;
      step += 1;
      warm = WARMUP_FRAMES;
      for (const cb of [...listeners]) cb();
    },
    restart() {
      seen = [];
      warm = WARMUP_FRAMES;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** O tamanho do canvas no degrau de agora (avisa quando o tamanho da página ou o degrau mudam). */
export function scaledSize(src: SizeSource, q: Quality): SizeSource {
  const scaled = (): [number, number] => {
    const [w, h] = src.current;
    return [Math.max(1, Math.round(w * q.scale)), Math.max(1, Math.round(h * q.scale))];
  };
  return {
    get current() {
      return scaled();
    },
    onChange(cb) {
      const a = src.onChange(() => {
        q.restart();
        cb(scaled());
      });
      const b = q.onChange(() => cb(scaled()));
      return () => {
        a();
        b();
      };
    },
  };
}
