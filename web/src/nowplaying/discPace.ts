// Ritmo do CD holográfico: até 60 quadros por segundo enquanto algo nele se mexe e nenhum quando
// ele fica parado. O laço do vgpu (frameLoop) pedia um quadro à tela a cada atualização dela (120 por
// segundo num celular) e mandava um comando à GPU em cada passo, mesmo vazio, com o CD parado.

/** Intervalo entre dois passos do CD (60 por segundo, como antes). */
export const FRAME_MS = 1000 / 60;
/** Folga do horário dos quadros da tela, a mesma do frameLoop do vgpu: a 120 Hz, um passo a cada dois quadros. */
const SLACK_MS = 1;
/** Diferença que muda a imagem do CD. */
export const EPS = 1e-4;

/** O CD já pode dar mais um passo neste quadro da tela. */
export function frameDue(ts: number, lastTs: number | undefined): boolean {
  return lastTs === undefined || ts - lastTs >= FRAME_MS - SLACK_MS;
}

// o quadro da tela: o do documento ou, no worker, o do OffscreenCanvas; sem nenhum, um timer de 60 por segundo
export const nextFrame: (cb: (ts: number) => void) => number =
  typeof requestAnimationFrame === "function" ? (cb) => requestAnimationFrame(cb) : (cb) => setTimeout(() => cb(performance.now()), FRAME_MS) as unknown as number;
export const cancelFrame: (id: number) => void = typeof cancelAnimationFrame === "function" ? (id) => cancelAnimationFrame(id) : (id) => clearTimeout(id);

/**
 * Quais quadros da tela são de passo. Cada laço tem o seu na thread principal; no worker de desenho
 * (draw/host.ts) a seda e o CD dividem um só, para os dois desenharem no mesmo quadro: quadros fora de
 * fase fazem o sistema compor quadros a mais (medido no celular: 62–66 por segundo contra 57).
 */
export interface Cadence {
  /** Este quadro da tela (o horário do rAF) é de passo; quem perguntar no mesmo quadro ouve a mesma resposta. */
  due(ts: number): boolean;
  /** O próximo quadro é de passo: o laço acabou de acordar. */
  reset(): void;
  /** Houve passo há menos de dois quadros de passo: alguém anda a cada quadro e é com ele que se desenha. */
  busy(now: number): boolean;
  /** Avisa cada quadro de passo (quem anda junto, sem pedir quadro próprio, como a seda no worker). */
  beat?(cb: (ts: number) => void): () => void;
}

export function createCadence(): Cadence {
  let lastTs: number | undefined;
  let askedTs = Number.NaN;
  let answer = false;
  const beats = new Set<(ts: number) => void>();
  return {
    due(ts) {
      if (ts === askedTs) return answer;
      askedTs = ts;
      answer = frameDue(ts, lastTs);
      if (answer) {
        lastTs = ts;
        for (const cb of [...beats]) cb(ts);
      }
      return answer;
    },
    beat(cb) {
      beats.add(cb);
      return () => beats.delete(cb);
    },
    reset() {
      lastTs = undefined;
      askedTs = Number.NaN;
    },
    busy(now) {
      return lastTs !== undefined && now - lastTs < 2 * FRAME_MS + SLACK_MS;
    },
  };
}

/**
 * Freio da GPU: um quadro novo só sai quando a GPU terminou o anterior. Num celular fraco, mandar quadros mais
 * rápido do que a GPU termina só enche a fila: a tela não mostra esses quadros e o compositor da página fica sem
 * vez (medido no Redmi: o vinil desenhava 60 por segundo e a página andava a 31).
 */
export interface GpuPace {
  /** o quadro anterior ainda está na GPU */
  behind(): boolean;
  /** acabou de mandar um quadro */
  sent(): void;
  /** quantos quadros de passo o quadro anterior a este ficou na GPU além do dele (0: terminou a tempo) */
  late(): number;
}

/** Quanto um quadro pode ficar sem resposta antes de o freio desistir dele (driver que não avisa). */
const PACE_GIVE_UP_MS = 250;

export function gpuPace(gl: WebGL2RenderingContext): GpuPace {
  let fence: WebGLSync | null = null;
  let at = 0;
  let waits = 0;
  let lastWaits = 0;
  const drop = () => {
    if (fence && !gl.isContextLost()) gl.deleteSync(fence);
    fence = null;
  };
  return {
    behind() {
      if (!fence) return false;
      if (gl.isContextLost() || performance.now() - at > PACE_GIVE_UP_MS || gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) {
        drop();
        return false;
      }
      waits++;
      return true;
    },
    sent() {
      lastWaits = waits;
      waits = 0;
      drop();
      if (gl.isContextLost()) return;
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      at = performance.now();
      gl.flush();
    },
    late: () => lastWaits,
  };
}

/**
 * Quanto do refino da imagem parada (as amostras que se somam a ela) cabe no quadro, em partes: sobe uma parte a cada
 * quadro que a GPU entregou a tempo e cai à metade a cada quadro de passo que ela atrasou. Amostras inteiras paravam
 * a GPU do celular por 70–100 ms a cada quadro (o disco andava aos trancos e a página esperava, na abertura e a cada
 * música); em partes, a imagem final é a mesma e só chega em mais quadros. `max`: o teto de partes por quadro.
 */
export function refineBudget(pace: Pick<GpuPace, "late">, max: number): () => number {
  let parts = 1;
  return () => {
    const late = pace.late();
    parts = late > 0 ? Math.max(1, Math.floor(parts / 2 ** late)) : Math.min(max, parts + 1);
    return parts;
  };
}

/** O estado mudou desde o quadro desenhado: desenha de novo. */
export function changed(state: readonly number[], drawn: readonly number[]): boolean {
  return drawn.length === 0 || state.some((v, i) => Math.abs(v - drawn[i]) > EPS);
}

/**
 * Cada valor já está, junto com o ponto onde vai parar, a menos de `EPS` do quadro desenhado: as
 * transições só se aproximam do fim, então nenhum passo seguinte mudaria a imagem. O laço dorme até
 * um evento (ponteiro, capa, tocar ou pausar, tamanho) acordá-lo.
 */
export function atRest(drawn: readonly number[], ends: readonly number[]): boolean {
  return drawn.length === ends.length && ends.every((v, i) => Math.abs(v - drawn[i]) <= EPS);
}
