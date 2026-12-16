// A porta de entrada do CD holográfico: escolhe o desenho (renderBackend.ts, o mesmo da seda) e onde ele
// roda. Um player novo vai sempre para o worker de desenho (draw/host.ts, discHost.ts; ver `mountDisc`). O CD
// de antes vai para lá quando a seda já está lá: os dois desenham no
// mesmo quadro e a thread principal fica livre. Sozinho num worker, com a seda na página, o CD gastava mais
// no celular (os quadros dos dois chegavam fora de fase). Sem isso, ou se o worker falhar, na thread
// principal, com o mesmo visual. Cada desenho carrega só o seu módulo (o WebGL2 não puxa o vgpu) e, se o
// primeiro falhar, tenta o outro. Sem nenhum, lança erro e a tela usa o CD em CSS.
import { type Connect, drawClient, workerSupported } from "../draw/client";
import type { Stage } from "../look/look";
import { frameOf } from "../players/frames";
import type { RGB } from "../players/palette";
import { readRenderEnv, type RenderMode, renderOrder } from "../renderBackend";
import type { FromWorker, ToWorker } from "./discHost";
import type { DiscLoop, DiscSignal, HoloDisc } from "./discLoop";
import { bindPointer, layoutSize } from "./discSize";

export type { HoloDisc } from "./discLoop";

/**
 * `stage`: um player novo (players/load.ts) no lugar do CD de hoje; `backdrop`: a cor média da seda atrás dele;
 * `onSignal`: o que ele pede à página (as teclas do CD player); `hitArea`: onde o ponteiro conta, no lugar do
 * canvas (o canvas de um player passa da caixa do CD e não pode tapar os botões em volta).
 */
type Options = { reducedMotion: boolean; stage?: Stage; backdrop?: RGB; onSignal?: (signal: DiscSignal) => void; hitArea?: HTMLElement };

/** Os pedidos do desenho: o cursor muda ali mesmo (em cima de uma tecla vira mãozinha); o resto vai para a página. */
function signals(canvas: HTMLCanvasElement, opts: Options) {
  return (s: DiscSignal) => {
    if ("cursor" in s) (opts.hitArea ?? canvas).style.cursor = s.cursor ? "pointer" : "default";
    else opts.onSignal?.(s);
  };
}

/** Quanto esperar o worker dizer que o desenho está pronto antes de tentar na thread principal. */
const READY_MS = 8000;
/** Um player novo se monta aos pedaços (o CD player leva o aparelho inteiro): espera mais antes de desistir. */
const PLAYER_READY_MS = 30000;

const gpuModes = (): RenderMode[] => renderOrder(readRenderEnv()).filter((m) => m !== "css");

/** Há algum desenho de GPU para tentar (e `?render=css` não o desligou). */
export function canDrawDisc(): boolean {
  return gpuModes().length > 0;
}

/** O CD com o ponteiro do canvas ligado a ele. */
function withPointer(canvas: HTMLCanvasElement, loop: DiscLoop, stage?: Stage, hitArea?: HTMLElement): HoloDisc {
  const unbind = bindPointer(canvas, loop, (stage && frameOf(stage)) || undefined, hitArea);
  return {
    setCover: (url, colors, how) => loop.setCover(url, colors, how),
    setPlaying: (playing) => loop.setPlaying(playing),
    setWatched: (watched) => loop.setWatched(watched),
    setProgress: (progress) => loop.setProgress(progress),
    flip: () => loop.flip(),
    lost: loop.lost,
    dispose() {
      unbind();
      loop.dispose();
    },
  };
}

/** O CD na thread principal. */
export async function createDisc(canvas: HTMLCanvasElement, opts: Options): Promise<HoloDisc> {
  let error: unknown = new Error("sem GPU");
  if (opts.stage) {
    // um player novo é só WebGL2: tenta uma vez; sem ele, a tela fica com o que faz hoje
    if (!gpuModes().length) throw error;
    const loop = await (await import("../players/load")).createPlayer(opts.stage, canvas, { ...opts, onSignal: signals(canvas, opts) });
    return withPointer(canvas, loop, opts.stage, opts.hitArea);
  }
  for (const mode of gpuModes()) {
    try {
      const loop = mode === "webgl" ? await (await import("./holoDiscGL")).createHoloDiscGL(canvas, opts) : await (await import("./holoDisc")).createHoloDisc(canvas, opts);
      return withPointer(canvas, loop);
    } catch (err) {
      error = err;
    }
  }
  throw error;
}

/**
 * O CD no worker de desenho. O canvas é transferido (não serve mais para a thread principal, nem para
 * outro worker), então quem chama precisa de um canvas novo se isto falhar.
 */
export async function createDiscInWorker(canvas: HTMLCanvasElement, opts: Options, link: Connect = drawClient.connect): Promise<HoloDisc> {
  let crashed: (err: Error) => void = () => {};
  const conn = link("disc", (err) => crashed(err));
  const port = conn.port;
  const post = (msg: ToWorker, transfer: Transferable[] = []) => port.postMessage(msg, transfer);
  const layout = layoutSize(canvas);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("o worker do CD não respondeu")), opts.stage ? PLAYER_READY_MS : READY_MS);
      const fail = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };
      port.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === "ready") {
          clearTimeout(timer);
          resolve();
        } else if (e.data.type === "error") fail(new Error(e.data.message));
      };
      crashed = fail;
      const offscreen = canvas.transferControlToOffscreen();
      const [w, h] = layout.current;
      post({ type: "init", canvas: offscreen, modes: gpuModes(), reducedMotion: opts.reducedMotion, size: [w, h], stage: opts.stage, backdrop: opts.backdrop }, [offscreen]);
    });
  } catch (err) {
    // o worker pode ainda estar montando: quando terminar, solta o que criou (a GPU não fica presa)
    post({ type: "dispose" });
    conn.release();
    throw err;
  }
  // pronto: daqui em diante, GPU perdida no worker ou worker caído deixam o CD em branco (ver HoloDisc.lost)
  let markLost: () => void = () => {};
  const lost = new Promise<void>((resolve) => (markLost = resolve));
  drawClient.setLive("disc", true);

  const stopSize = layout.onChange(([w, h]) => post({ type: "size", size: [w, h] }));
  const unbind = bindPointer(
    canvas,
    {
      pointer: (x, y) => post({ type: "pointer", x, y }),
      leave: () => post({ type: "leave" }),
      click: (x, y) => post({ type: "click", x, y }),
    },
    (opts.stage && frameOf(opts.stage)) || undefined,
    opts.hitArea,
  );
  const signal = signals(canvas, opts);
  // cada capa pedida espera o worker avisar que ela já está no disco (ou foi trocada por outra mais nova)
  let coverSeq = 0;
  const shown = new Map<number, () => void>();
  const coversShown = (upTo: number) => {
    for (const [id, done] of shown) {
      if (id > upTo) continue;
      shown.delete(id);
      done();
    }
  };
  // GPU perdida: nenhuma capa vai aparecer neste CD, então quem espera por uma segue em frente
  const gone = () => {
    markLost();
    coversShown(Infinity);
  };
  crashed = gone;
  // um receptor só para tudo o que o worker avisa: a porta guarda um `onmessage` por vez
  port.onmessage = (e: MessageEvent<FromWorker>) => {
    if (e.data.type === "cover-shown") coversShown(e.data.id);
    else if (e.data.type === "signal") signal(e.data.signal);
    else if (e.data.type === "lost" || e.data.type === "error") gone();
  };
  // o player avisa o tempo várias vezes por segundo: só o que mudou vira mensagem
  let playing: boolean | null = null;
  let watched: boolean | null = null;
  let progress = Number.NaN;
  let disposed = false;
  return {
    setCover(url, colors, how) {
      const id = ++coverSeq;
      // o worker resolve endereços a partir do arquivo dele (/assets/...): vai o endereço completo
      post({ type: "cover", id, url: url && new URL(url, location.href).href, colors, instantMs: how?.instantMs, label: how?.label, backdrop: how?.backdrop, samples: how?.samples });
      return disposed ? Promise.resolve() : new Promise<void>((resolve) => shown.set(id, resolve));
    },
    setPlaying(value) {
      if (value === playing) return;
      playing = value;
      post({ type: "playing", value });
    },
    setWatched(value) {
      if (value === watched) return;
      watched = value;
      post({ type: "watched", value });
    },
    setProgress(value) {
      if (value === progress) return;
      progress = value;
      post({ type: "progress", value });
    },
    flip() {
      post({ type: "flip" });
    },
    lost,
    dispose() {
      if (disposed) return;
      disposed = true;
      coversShown(Infinity);
      crashed = () => {};
      drawClient.setLive("disc", false);
      unbind();
      stopSize();
      // o worker solta o contexto da GPU e responde; sem resposta, solta a porta mesmo assim
      const stop = setTimeout(() => conn.release(), 1000);
      port.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type !== "disposed") return;
        clearTimeout(stop);
        conn.release();
      };
      post({ type: "dispose" });
    },
  };
}

/**
 * Cria o canvas (por `make`) e o CD nele: no worker de desenho quando a seda está lá; se o worker falhar,
 * num canvas novo na thread principal, porque o primeiro já foi transferido.
 *
 * Um player (CD solto, CD player, vinil, fita) vai sempre para o worker, com a seda lá ou não. No computador
 * a seda é WebGPU e fica na página: o player montava e desenhava na thread principal (medido no PC: ~1,3 s
 * de thread ocupada na abertura, ~640 ms só conferindo shaders, e cada quadro do three.js disputando com a
 * interface). O CD de antes dos players segue a regra antiga (medida no celular).
 */
export async function mountDisc(make: () => HTMLCanvasElement, opts: Options): Promise<HoloDisc> {
  const canvas = make();
  if (!workerSupported(canvas) || !(opts.stage || drawClient.isLive("silk"))) return createDisc(canvas, opts);
  try {
    return await createDiscInWorker(canvas, opts);
  } catch {
    canvas.remove();
    return createDisc(make(), opts);
  }
}
