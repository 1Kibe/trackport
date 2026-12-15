// Uma camada que gira sem parar por Web Animations: a velocidade sobe e desce devagar, como coisa que tem peso.
// Parada, a animação fica pausada e não custa nada.

/**
 * Quadros por segundo do giro em velocidade de cruzeiro (0: um por quadro da tela). Entre dois degraus nada muda e
 * o compositor não redesenha a tela; no celular, redesenhar a tela inteira 60 vezes por segundo é o que mais gasta.
 * Medido no Redmi (plans/players-2d/medidas.md): Simples, Só o CD, CPU 110 → 68. O Detalhado fica a 60.
 */
export const SPIN_FPS = 30;

export class Spin {
  private base: number;
  private speed = 0;
  private raf: number | undefined;
  private readonly anim: Animation;
  /** na velocidade de cruzeiro (não subindo nem descendo): só aí o giro vai em degraus */
  private cruising = false;
  private easing = "linear";

  constructor(
    el: HTMLElement,
    turnsPerSecond: number,
    private readonly reduced: boolean,
  ) {
    this.base = turnsPerSecond;
    this.anim = el.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }], { duration: 1000, iterations: Infinity });
    this.anim.pause();
  }

  /** Leva a velocidade até `target` (vezes a base) em `ms`. Com movimento reduzido, nunca sai do zero. */
  to(target: 0 | 1, ms = 700) {
    if (this.raf !== undefined) cancelAnimationFrame(this.raf);
    this.raf = undefined;
    // subindo ou descendo, liso: em degraus, a parada viraria uma catraca
    this.cruising = false;
    this.ease();
    if (this.reduced) {
      this.speed = 0;
      this.anim.pause();
      return;
    }
    const from = this.speed;
    const t0 = performance.now();
    const step = (now: number) => {
      const u = ms <= 0 ? 1 : Math.min(1, (now - t0) / ms);
      const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      this.speed = from + (target - from) * e;
      if (this.speed > 0.001) {
        this.anim.updatePlaybackRate(this.speed * this.base);
        if (this.anim.playState !== "running") this.anim.play();
      } else {
        this.speed = 0;
        this.anim.pause();
      }
      this.raf = u < 1 ? requestAnimationFrame(step) : undefined;
      if (u >= 1 && target === 1) {
        this.cruising = true;
        this.ease();
      }
    };
    this.raf = requestAnimationFrame(step);
  }

  /** Muda a base (voltas por segundo) sem mexer na velocidade atual. */
  setRate(turnsPerSecond: number) {
    this.base = turnsPerSecond;
    if (this.speed > 0.001) this.anim.updatePlaybackRate(this.speed * this.base);
    this.ease();
  }

  /** Em cruzeiro, SPIN_FPS degraus por segundo (cada volta dura 1 s vezes a base); fora dele, liso. */
  private ease() {
    const want = this.cruising && SPIN_FPS > 0 ? spinSteps(this.base) : "linear";
    if (want === this.easing) return;
    this.easing = want;
    this.anim.effect?.updateTiming({ easing: want });
  }

  dispose() {
    if (this.raf !== undefined) cancelAnimationFrame(this.raf);
    this.raf = undefined;
    this.anim.cancel();
  }
}

/** Os degraus de uma volta para dar SPIN_FPS mudanças por segundo a `turnsPerSecond` voltas por segundo. */
export function spinSteps(turnsPerSecond: number): string {
  return `steps(${Math.max(8, Math.round(SPIN_FPS / Math.max(turnsPerSecond, 0.01)))})`;
}

/**
 * Uma curva em degraus com `perSecond` mudanças por segundo num trecho de `ms`. O que anda menos de um pixel por
 * segundo (o braço do vinil, os rolos da fita) não precisa de 60 quadros: parado entre os degraus, o compositor
 * não redesenha a tela, e no celular redesenhar a tela inteira é o que mais gasta.
 */
export function stepsFor(ms: number, perSecond: number): string {
  return `steps(${Math.max(1, Math.round((ms / 1000) * perSecond))})`;
}

/**
 * Um transform que anda sozinho até o fim da música, em linha reta entre os quadros, por Web Animations: o
 * compositor desenha cada quadro e a página só fala com ele quando o alvo muda (música, play/pause, pulo).
 * Antes, o alvo mudava 4 vezes por segundo por transição de CSS e a página recalculava o estilo a cada quadro.
 */
export class Glide {
  private anim: Animation | undefined;

  constructor(private readonly el: HTMLElement) {}

  /**
   * Parte do transform de agora e passa pelos `frames` em `ms` (o primeiro quadro sem `offset` 0 começa onde a
   * camada está). Com `ms` 0, põe o último direto.
   */
  go(frames: Keyframe[], ms: number) {
    this.hold();
    if (ms <= 0) {
      this.el.style.transform = String(frames[frames.length - 1].transform);
      return;
    }
    this.anim = this.el.animate(frames, { duration: ms, fill: "forwards", easing: "linear" });
  }

  /** Segura a camada onde ela está agora e solta a animação. */
  private hold() {
    const a = this.anim;
    this.anim = undefined;
    if (!a) return;
    try {
      a.commitStyles();
    } catch {
      // fora da tela não dá para ler onde parou: fica o último alvo posto à mão
    }
    a.cancel();
  }

  dispose() {
    this.anim?.cancel();
    this.anim = undefined;
  }
}

/** A duração da música em segundos: a do player (`seconds / progress`) quando já tocou algo; antes, a da lista. */
export function songSeconds(progress: number, seconds: number, listed: number): number {
  return progress > 0.0005 && seconds > 0 ? seconds / progress : Math.max(0, listed);
}

/**
 * Onde a música estaria agora pelo relógio da página desde o último rumo dado ao que anda sozinho. Se o player
 * travou, mudou de velocidade ou a duração era outra, o rumo desviou e precisa ser dado de novo.
 */
export class Pace {
  private p0 = 0;
  private t0 = 0;
  private total = 0;

  set(progress: number, totalSeconds: number) {
    this.p0 = progress;
    this.t0 = performance.now();
    this.total = totalSeconds;
  }

  /** desviou mais que `tolerance` (fração da música) do progresso real */
  off(progress: number, tolerance = 0.004): boolean {
    if (this.total <= 0) return false;
    const expected = this.p0 + (performance.now() - this.t0) / 1000 / this.total;
    return Math.abs(Math.min(1, expected) - progress) > tolerance;
  }
}
