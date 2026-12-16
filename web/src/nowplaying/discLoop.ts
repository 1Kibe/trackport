// O CD holográfico sem depender de API de GPU: ponteiro, estado das animações (inclinação, giro,
// virada, troca de capa) e o laço que dorme quando nada muda. Quem desenha (WebGPU em holoDisc.ts,
// WebGL2 em holoDiscGL.ts) entra como `DiscBackend`; o ritmo e os eventos que acordam o laço são
// os mesmos (discPace.ts) nos dois. O laço não conhece o canvas: o ponteiro chega já em coordenadas do
// disco (discSize.ts), da página ou, no worker, por mensagem; o quadro vem do requestAnimationFrame de
// onde ele roda (o worker também tem um).
import { atRest, type Cadence, cancelFrame, changed, createCadence, FRAME_MS, type GpuPace, nextFrame } from "./discPace";
import type { Quality } from "./discQuality";
import type { DiscPointer } from "./discSize";
import type { CoverSamples } from "./coverSamples";

/** Como a capa nova entra. `instantMs`: o CD está fora da tela (troca por gesto); se a capa ficar pronta em até
 * tantos ms, ela troca seca, sem a volta, e uma volta em andamento acaba na hora. Depois disso, ele já pode estar
 * à vista: vale a volta de sempre. */
export interface CoverHow {
  instantMs?: number;
  /** O que se lê no disco (os players novos imprimem título e artista; o visor do CD player mostra a faixa e o tempo). */
  label?: { title: string; artist: string; track?: number; duration?: number; format?: string };
  /** A cor média da seda atrás, em luz linear: os players novos acertam o que somam por cima dela. */
  backdrop?: [number, number, number];
  /** As amostras da capa lidas na página (nowplaying/coverSamples.ts): delas saem as cores dos players novos. */
  samples?: CoverSamples;
}

export interface HoloDisc {
  /** Troca a capa. Resolve quando ela já está no disco (ou a volta que a mostra começou, ou outra capa a substituiu). */
  setCover(url: string | null, colors: [string, string], how?: CoverHow): Promise<void>;
  setPlaying(playing: boolean): void;
  /**
   * A janela está à vista de quem usa (em foco). Sem foco, o disco desacelera e para, como a seda: tocando com
   * o app atrás de outra janela, nada mais desenha a 60 quadros por segundo (medido no PC: a GPU ficava em ~35%
   * com a janela coberta). A música continua; ao voltar, o disco acelera de onde parou.
   */
  setWatched(watched: boolean): void;
  setProgress(progress: number): void;
  flip(): void;
  dispose(): void;
  /**
   * Resolve quando o CD parou de desenhar de vez: a GPU perdeu o contexto (o Android faz isso, por
   * exemplo, com o app no fundo) ou o worker de desenho caiu. O canvas fica em branco, então quem
   * mostra o CD cria outro.
   */
  lost?: Promise<void>;
}

/** O que o shader lê a cada quadro (os campos de Params em holoDisc.wgsl, menos a resolução). */
export interface DiscParams {
  tilt: [number, number];
  pointer: [number, number];
  hover: number;
  spin: number;
  flip: number;
  time: number;
  progress: number;
  playing: number;
  /**
   * 1 quando o que gira deve girar: tocando, com a janela à vista e sem movimento reduzido. O prato do vinil e os
   * carretéis da fita giram por ele (o braço e o visor seguem `playing`): sem foco, param como o disco.
   */
  turning: number;
  fade: number;
  /** a volta da troca de capa, de 0 a 1 (0 sem troca) */
  swap: number;
}

/** O que o desenho pede à página: as teclas do CD player tocam, trocam de música e param; em cima delas, o cursor vira mãozinha. */
export type DiscSignal = { key: "toggle" | "prev" | "next" | "stop" } | { cursor: boolean };

/** O CD com o ponteiro: o que o desenho devolve; quem tem o canvas liga os eventos a ele. */
export interface DiscLoop extends HoloDisc, DiscPointer {}

export interface DiscTexture {
  dispose(): void;
}

export interface DiscBackend<T extends DiscTexture> {
  /** Sobe a capa (com os mipmaps) e fecha o bitmap. Pode levar mais de um quadro (os players novos preparam letras e cores). */
  makeTexture(bitmap: ImageBitmap, how?: CoverHow): T | Promise<T>;
  /** Qual textura é a capa atual e qual a anterior (a do fade de movimento reduzido). */
  setCovers(cover: T, prev: T): void;
  /** Escreve os parâmetros e desenha um quadro. */
  draw(params: DiscParams): void;
  /** Avisa uma vez na hora do registro e de novo a cada mudança de tamanho do canvas. */
  onResize(cb: () => void): () => void;
  /** Resolve quando a GPU se perde: o laço para. */
  lost: Promise<unknown>;
  /** Libera o desenho, as texturas ainda vivas e o contexto, nessa ordem. */
  dispose(live: T[]): void;
  /** O desenho ainda está mudando sozinho (uma cor indo para a da capa nova): o laço não dorme. */
  busy?(): boolean;
  /**
   * A imagem ainda está sendo montada (amostras somadas, imagens guardadas refeitas): esses quadros são mais
   * pesados que os de sempre e não contam para o degrau de resolução (discQuality.ts).
   */
  settling?(): boolean;
  /** o freio da GPU do desenho (discPace.ts): com o quadro anterior ainda na GPU, o laço espera o próximo quadro da tela */
  pace?: GpuPace;
  /**
   * A volta da troca de capa, se não for a do CD de hoje (uma volta inteira em 1,2 s, a capa trocando de costas):
   * quanto dura, as meias voltas em cada instante, quando a capa troca e, para uma capa que chega depois disso,
   * de onde a volta recomeça (o CD player abre a tampa de novo em vez de fechar).
   */
  swap?: { seconds: number; flip(t: number): number; at: number; again: number };
  /** Ponteiro em cima do objeto (coordenadas do disco). `true`: ele fica parado onde está (em cima de uma tecla, para ela não fugir). */
  pointer?(x: number, y: number): boolean;
  /** Clique. `true`: o desenho cuidou dele (o disco não vira). */
  click?(x: number, y: number): boolean;
  leave?(): void;
  /** Pedido de virar o disco. `true`: o desenho cuidou dele (o CD player abre ou fecha a tampa). */
  flip?(): boolean;
  /** O desenho mostra o tempo também pausado (o visor do CD player): o progresso redesenha mesmo parado. */
  showsTime?: boolean;
}

export const COVER = 512; // a capa vira uma textura quadrada desse tamanho
const SPIN = 0.8; // rad/s tocando (devagar: dá para ver a capa)

/** Desenha a capa (ou o gradiente) num canvas quadrado e devolve a imagem pronta para a GPU. */
export async function coverBitmap(url: string | null, colors: [string, string]): Promise<ImageBitmap> {
  const c = new OffscreenCanvas(COVER, COVER);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, COVER, COVER);
  grad.addColorStop(0, colors[0]);
  grad.addColorStop(1, colors[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, COVER, COVER);
  if (url) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const img = await createImageBitmap(await res.blob());
        g.drawImage(img, 0, 0, COVER, COVER);
        img.close();
      }
    } catch {
      /* sem capa: fica o gradiente */
    }
  }
  return c.transferToImageBitmap();
}

/** A capa de antes de qualquer música: o gradiente padrão. */
export const FIRST_COVER: [string, string] = ["#3a3f8f", "#f2ae2a"];

/**
 * O controle do CD em cima de um desenho. `first` é a textura que já está no desenho como capa atual e
 * anterior. Quem chama libera o contexto se isto lançar erro.
 */
export function createDiscLoop<T extends DiscTexture>(opts: { reducedMotion: boolean; cadence?: Cadence; quality?: Quality }, backend: DiscBackend<T>, first: T): DiscLoop {
  // no worker de desenho, o compasso é o mesmo da seda (draw/host.ts)
  const cadence = opts.cadence ?? createCadence();
  let disposed = false;
  let coverTex = first;
  let dirty = true; // capa nova, tamanho novo ou play/pausa: desenha mesmo parado
  let drawn: number[] = [];
  // o laço dorme com o CD parado; cada evento que pode mexer nele o acorda (definido mais abaixo)
  let wake = () => {};

  // ponteiro: perto do disco, ele inclina e a luz segue
  let targetHover = 0;
  let px = 0;
  let py = 0;
  let lx = -0.45;
  let ly = -0.55;
  let tiltX = 0;
  let tiltY = 0;
  let hover = 0;
  let flipTarget = 0;
  let flip = 0;
  let held = false; // o desenho pediu para o objeto ficar parado (ponteiro em cima de uma tecla)
  // troca de capa: o disco dá uma volta (360°) e a impressão troca enquanto ele está de costas;
  // com movimento reduzido, a capa nova entra num fade
  // `done`: a capa já trocou nesta volta (só na volta própria do desenho, `backend.swap`)
  let swap: { t: number; from: number; tex: T | null; done: boolean } | null = null;
  const own = backend.swap;
  let fade = 1;
  let prevTex: T | null = null;
  const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const useTexture = (t: T) => {
    const old = coverTex;
    coverTex = t;
    backend.setCovers(coverTex, coverTex);
    old.dispose();
  };

  let playing = false;
  let watched = true;
  let progress = 0;
  let spin = 0;
  let speed = 0;
  let time = 0;
  let last = performance.now();
  let resume = false; // primeiro passo depois de o laço dormir
  // um passo das animações (antes no frameLoop do vgpu); desenha se a imagem mudou e diz se o CD
  // ainda vai se mexer sem nenhum evento novo
  const step = (): boolean => {
    const now = performance.now();
    const real = (now - last) / 1000;
    // dormindo, nada na tela mudou: as transições recomeçam com o passo de um quadro, e o relógio
    // do brilho (que só anda tocando) conta o tempo inteiro, como contava com o laço sempre ligado
    const dt = resume ? FRAME_MS / 1000 : Math.min(real, 0.1);
    time += resume ? real : dt;
    resume = false;
    last = now;
    const still = opts.reducedMotion;
    const k = still ? 1 : 1 - Math.exp(-9 * dt);
    const tx = still ? 0 : held ? tiltX : Math.max(-1, Math.min(1, px)) * 0.28 * targetHover;
    const ty = still ? 0 : held ? tiltY : -Math.max(-1, Math.min(1, py)) * 0.22 * targetHover;
    tiltX += (tx - tiltX) * k;
    tiltY += (ty - tiltY) * k;
    hover += (targetHover - hover) * k;
    if (targetHover > 0) {
      lx += (px - lx) * k;
      ly += (py - ly) * k;
    }
    const turning = playing && watched && !still;
    speed += ((turning ? SPIN : 0) - speed) * (1 - Math.exp(-(turning ? 1.8 : 1.2) * dt));
    if (!turning && speed < 0.03) speed = 0; // encosta no zero: parado, para de desenhar
    spin += speed * dt;
    if (swap && own) {
      // a volta do próprio desenho: a capa troca em `at`; outra que chegue depois disso volta a volta para trás
      // (a curva é simétrica: nada pula) e troca de novo em `at`
      swap.t = Math.min(1, swap.t + dt / own.seconds);
      if (swap.tex && swap.done && swap.t > own.again) {
        swap.t = 1 - swap.t;
        swap.done = false;
      }
      flip = swap.from + own.flip(swap.t);
      if (swap.tex && !swap.done && swap.t >= own.at) {
        useTexture(swap.tex);
        swap.tex = null;
        swap.done = true;
      }
    } else if (swap) {
      swap.t = Math.min(1, swap.t + dt / 1.2);
      flip = swap.from + easeInOut(swap.t) * 2; // uma volta inteira, sem pressa
      // de costas (o lado de dados virado para a tela): troca a impressão sem ninguém ver
      const facingBack = Math.abs(((flip % 2) + 2) % 2 - 1) < 0.45;
      if (swap.tex && (facingBack || swap.from % 2 === 1)) {
        useTexture(swap.tex);
        swap.tex = null;
      }
    }
    if (swap) {
      if (swap.t >= 1) {
        // a capa chegou depois de o disco passar de costas (outra troca no fim da volta): em vez de
        // aparecer de repente com o disco de frente, ela ganha uma volta própria
        const late = swap.tex;
        flip = flipTarget = swap.from % 2;
        swap = late ? { t: 0, from: flip, tex: late, done: false } : null;
      }
    } else {
      flip += (flipTarget - flip) * (still ? 1 : 1 - Math.exp(-5 * dt));
      if (Math.abs(flipTarget - flip) < 1e-3) flip = flipTarget;
    }
    if (fade < 1) {
      fade = Math.min(1, fade + dt / 0.6);
      if (fade >= 1 && prevTex) {
        backend.setCovers(coverTex, coverTex);
        prevTex.dispose();
        prevTex = null;
      }
    }
    if (targetHover === 0 && hover < 1e-3) hover = 0;
    // nada se mexeu desde o último quadro desenhado: pula (a imagem na tela continua a mesma)
    const swapT = swap ? swap.t : 0;
    const state = [tiltX, tiltY, hover, spin, flip, lx, ly, playing || backend.showsTime ? progress : 0, fade, swapT];
    const moving = backend.busy?.() ?? false;
    if (changed(state, drawn) || dirty || moving) {
      drawn = state;
      dirty = false;
      drew = true;
      backend.draw({
        tilt: [tiltX, tiltY],
        pointer: [lx, ly],
        hover,
        spin,
        flip,
        time,
        progress,
        playing: playing ? 1 : 0,
        turning: turning ? 1 : 0,
        fade,
        swap: swapT,
      });
    }
    if (speed > 0 || swap || fade < 1 || moving) return true;
    // onde cada valor do estado vai parar sem evento novo
    const ends = [tx, ty, targetHover, spin, flipTarget, targetHover > 0 ? px : lx, targetHover > 0 ? py : ly, state[7], fade, 0];
    return !atRest(drawn, ends);
  };

  let raf = 0;
  let stopped = false;
  let drew = false;
  // o horário do último quadro desenhado, enquanto o laço não dorme: o degrau de resolução (discQuality.ts)
  // vê o ritmo em que o aparelho consegue desenhar
  let lastDraw: number | undefined;
  const tick = (ts: number) => {
    raf = 0;
    if (stopped) return;
    // a 120 Hz, um passo a cada dois quadros da tela, como no frameLoop
    if (!cadence.due(ts)) {
      raf = nextFrame(tick);
      return;
    }
    // a GPU ainda está no quadro anterior: outro agora só enfileiraria trabalho que a tela não mostra
    if (backend.pace?.behind()) {
      raf = nextFrame(tick);
      return;
    }
    let busy: boolean;
    drew = false;
    try {
      busy = step();
      if (drew) backend.pace?.sent();
      if (drew && !backend.settling?.()) {
        if (lastDraw !== undefined) opts.quality?.frame(ts - lastDraw);
        lastDraw = ts;
      } else lastDraw = undefined;
    } catch (err) {
      stopped = true; // como no frameLoop: o erro para o laço
      throw err;
    }
    if (busy) raf = nextFrame(tick);
    else lastDraw = undefined;
  };
  wake = () => {
    if (stopped || raf) return;
    resume = true;
    cadence.reset();
    raf = nextFrame(tick);
  };
  void backend.lost.then(() => {
    stopped = true;
    cancelFrame(raf);
  });
  // depois do laço: o onResize já avisa uma vez na hora em que é registrado
  const stopResize = backend.onResize(() => {
    dirty = true;
    wake();
  });
  wake();

  let coverId = 0;
  let firstCover = true;
  return {
    lost: backend.lost.then(
      () => undefined,
      () => undefined,
    ),
    // ponteiro perto do disco: ele inclina e a luz segue
    pointer(x, y) {
      held = backend.pointer?.(x, y) ?? false;
      px = x;
      py = y;
      const out = Math.max(0, Math.hypot(px, py) - 1);
      const near = Math.max(0, 1 - out / 1.2);
      targetHover = near * near * (3 - 2 * near);
      wake();
    },
    leave() {
      held = false;
      backend.leave?.();
      targetHover = 0;
      wake();
    },
    // clique no disco: vira (não no meio da volta da troca de capa); no CD player, o aparelho decide
    click(x, y) {
      if (!backend.click?.(x, y) && Math.hypot(x, y) <= 1.02 && !swap) flipTarget = flipTarget ? 0 : 1;
      wake();
    },
    setCover(url, colors, how = {}) {
      const id = ++coverId;
      const asked = performance.now();
      return coverBitmap(url, colors).then(async (bitmap) => {
        if (disposed || id !== coverId) return bitmap.close();
        const next = await backend.makeTexture(bitmap, how);
        if (disposed || id !== coverId) return next.dispose();
        dirty = true;
        wake();
        const instant = how.instantMs !== undefined && performance.now() - asked <= how.instantMs;
        if (firstCover) {
          firstCover = false;
          useTexture(next);
        } else if (opts.reducedMotion) {
          // fade: a capa atual vira a "anterior" e a nova aparece por cima
          prevTex?.dispose();
          prevTex = coverTex;
          coverTex = next;
          backend.setCovers(coverTex, prevTex);
          fade = 0;
        } else if (instant) {
          // fora da tela: troca seca; a volta em andamento (de outra troca) para no lado em que ia parar
          if (swap) {
            swap.tex?.dispose();
            flipTarget = swap.from % 2;
            swap = null;
          }
          flip = flipTarget;
          useTexture(next);
        } else if (swap) {
          swap.tex?.dispose();
          swap.tex = next; // troca no meio de outra volta: usa a mais nova
        } else {
          swap = { t: 0, from: Math.round(flip), tex: next, done: false };
        }
      });
    },
    setPlaying(p) {
      if (p === playing) return;
      dirty = true;
      playing = p;
      wake();
    },
    setWatched(on) {
      if (on === watched) return;
      watched = on;
      dirty = true; // os players que giram por conta própria (vinil, fita) recebem o aviso no próximo quadro
      wake();
    },
    setProgress(v) {
      const next = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
      if (next === progress) return;
      progress = next;
      if (playing || backend.showsTime) wake(); // pausado, o progresso não aparece no CD (só no visor do CD player)
    },
    flip() {
      if (!backend.flip?.() && !swap) flipTarget = flipTarget ? 0 : 1;
      wake();
    },
    dispose() {
      disposed = true;
      stopped = true;
      cancelFrame(raf);
      stopResize();
      backend.dispose([coverTex, prevTex, swap?.tex].filter((t): t is T => !!t));
    },
  };
}
