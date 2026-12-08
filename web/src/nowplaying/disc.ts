// A porta de entrada do CD holográfico: escolhe o desenho (renderBackend.ts, o mesmo da seda) e onde ele
// roda. Num worker (discHost.ts) quando o navegador deixa passar o canvas para lá (OffscreenCanvas): a
// thread principal fica livre e, no celular, compor cada quadro sai mais barato. Sem isso, ou se o worker
// falhar, na thread principal, com o mesmo visual. Cada desenho carrega só o seu módulo (o WebGL2 não puxa
// o vgpu) e, se o primeiro falhar, tenta o outro. Sem nenhum, lança erro e a tela usa o CD em CSS.
import { readRenderEnv, type RenderMode, renderOrder } from "../renderBackend";
import type { FromWorker, ToWorker } from "./discHost";
import type { DiscLoop, HoloDisc } from "./discLoop";
import { bindPointer, layoutSize } from "./discSize";

export type { HoloDisc } from "./discLoop";

type Options = { reducedMotion: boolean };

/** Quanto esperar o worker dizer que o desenho está pronto antes de tentar na thread principal. */
const READY_MS = 8000;

const gpuModes = (): RenderMode[] => renderOrder(readRenderEnv()).filter((m) => m !== "css");

/** Há algum desenho de GPU para tentar (e `?render=css` não o desligou). */
export function canDrawDisc(): boolean {
  return gpuModes().length > 0;
}

/** O CD com o ponteiro do canvas ligado a ele. */
function withPointer(canvas: HTMLCanvasElement, loop: DiscLoop): HoloDisc {
  const unbind = bindPointer(canvas, loop);
  return {
    setCover: (url, colors) => loop.setCover(url, colors),
    setPlaying: (playing) => loop.setPlaying(playing),
    setProgress: (progress) => loop.setProgress(progress),
    flip: () => loop.flip(),
    dispose() {
      unbind();
      loop.dispose();
    },
  };
}

/** O CD na thread principal. */
export async function createDisc(canvas: HTMLCanvasElement, opts: Options): Promise<HoloDisc> {
  let error: unknown = new Error("sem GPU");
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
 * O canvas pode ir para um worker: o navegador tem OffscreenCanvas, o canvas está na janela principal (o
 * mini player abre o CD noutra janela, e lá ele fica na thread principal) e `?disc=main` não pediu a
 * thread principal (para comparar as duas).
 */
export function workerSupported(canvas: HTMLCanvasElement, search: string = typeof location === "undefined" ? "" : location.search): boolean {
  return (
    typeof Worker === "function" &&
    typeof canvas.transferControlToOffscreen === "function" &&
    typeof document !== "undefined" &&
    canvas.ownerDocument === document &&
    new URLSearchParams(search).get("disc") !== "main"
  );
}

const spawnWorker = () => new Worker(new URL("./discWorker.ts", import.meta.url), { type: "module", name: "cd" });

/**
 * O CD num worker. O canvas é transferido (não serve mais para a thread principal, nem para outro worker),
 * então quem chama precisa de um canvas novo se isto falhar.
 */
export async function createDiscInWorker(canvas: HTMLCanvasElement, opts: Options, spawn: () => Worker = spawnWorker): Promise<HoloDisc> {
  const worker = spawn();
  const post = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);
  const layout = layoutSize(canvas);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("o worker do CD não respondeu")), READY_MS);
      const fail = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === "ready") {
          clearTimeout(timer);
          resolve();
        } else if (e.data.type === "error") fail(new Error(e.data.message));
      };
      worker.onerror = (e) => {
        e.preventDefault();
        fail(new Error(e.message || "erro no worker do CD"));
      };
      const offscreen = canvas.transferControlToOffscreen();
      const [w, h] = layout.current;
      post({ type: "init", canvas: offscreen, modes: gpuModes(), reducedMotion: opts.reducedMotion, size: [w, h] }, [offscreen]);
    });
  } catch (err) {
    worker.terminate();
    throw err;
  }
  worker.onerror = null;

  const stopSize = layout.onChange(([w, h]) => post({ type: "size", size: [w, h] }));
  const unbind = bindPointer(canvas, {
    pointer: (x, y) => post({ type: "pointer", x, y }),
    leave: () => post({ type: "leave" }),
    click: (x, y) => post({ type: "click", x, y }),
  });
  // o player avisa o tempo várias vezes por segundo: só o que mudou vira mensagem
  let playing: boolean | null = null;
  let progress = Number.NaN;
  let disposed = false;
  return {
    setCover(url, colors) {
      // o worker resolve endereços a partir do arquivo dele (/assets/...): vai o endereço completo
      post({ type: "cover", url: url && new URL(url, location.href).href, colors });
    },
    setPlaying(value) {
      if (value === playing) return;
      playing = value;
      post({ type: "playing", value });
    },
    setProgress(value) {
      if (value === progress) return;
      progress = value;
      post({ type: "progress", value });
    },
    flip() {
      post({ type: "flip" });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unbind();
      stopSize();
      // o worker solta o contexto da GPU e responde; sem resposta, para ele mesmo assim
      const stop = setTimeout(() => worker.terminate(), 1000);
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type !== "disposed") return;
        clearTimeout(stop);
        worker.terminate();
      };
      post({ type: "dispose" });
    },
  };
}

/**
 * Cria o canvas (por `make`) e o CD nele: no worker quando dá; se o worker falhar, num canvas novo na
 * thread principal, porque o primeiro já foi transferido.
 */
export async function mountDisc(make: () => HTMLCanvasElement, opts: Options): Promise<HoloDisc> {
  const canvas = make();
  if (!workerSupported(canvas)) return createDisc(canvas, opts);
  try {
    return await createDiscInWorker(canvas, opts);
  } catch {
    canvas.remove();
    return createDisc(make(), opts);
  }
}
