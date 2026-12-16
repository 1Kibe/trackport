import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workerSupported } from "../draw/client";
import { createDiscInWorker } from "./disc";
import { type DiscPort, type FromWorker, serveDisc, type ToWorker } from "./discHost";
import { createDiscLoop, type DiscBackend, type DiscLoop, type DiscParams, type DiscSignal, type DiscTexture } from "./discLoop";
import { bindPointer, discPoint, pushedSize, type SizeSource } from "./discSize";
import type { RenderMode } from "../renderBackend";
import vite from "../../vite.config.ts?raw";
import view from "../components/NowPlaying.tsx?raw";

// O CD do Tocando agora roda no worker de desenho (OffscreenCanvas), junto com a seda, quando dá: no
// celular, compor cada quadro do WebView sai mais barato com os canvas desenhados fora da thread
// principal e no mesmo quadro. A página mede o canvas e repassa o ponteiro; o worker desenha, roda o
// laço e baixa a capa.

type Listener = (e: never) => void;

/** Um canvas de mentira: só o que disc.ts e discSize.ts usam. */
function fakeCanvas(doc: unknown = {}) {
  const listeners = new Map<string, Listener>();
  const offscreen = { width: 300, height: 150 } as unknown as OffscreenCanvas;
  const view = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  // `dragging`: um ancestral (host do CD ou tela do Tocando agora) está sendo arrastado
  const state = { dragging: false };
  const canvas = {
    clientWidth: 200,
    clientHeight: 200,
    ownerDocument: Object.assign(doc as object, { defaultView: view }),
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 200 }),
    addEventListener: (type: string, cb: Listener) => listeners.set(type, cb),
    removeEventListener: (type: string) => listeners.delete(type),
    transferControlToOffscreen: vi.fn(() => offscreen),
    remove: vi.fn(),
    closest: () => (state.dragging ? {} : null),
  };
  const fire = (type: string, e: object) => listeners.get(type)?.(e as never);
  return { canvas: canvas as unknown as HTMLCanvasElement, raw: canvas, offscreen, listeners, fire, state };
}

/** A porta do CD no worker de desenho, de mentira: guarda o que a página manda e deixa o teste responder. */
class FakeLink {
  sent: { msg: ToWorker; transfer: Transferable[] }[] = [];
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  release = vi.fn();
  kinds: string[] = [];
  crash: (err: Error) => void = () => {};
  postMessage(msg: ToWorker, transfer: Transferable[] = []) {
    this.sent.push({ msg, transfer });
  }
  reply(data: FromWorker) {
    this.onmessage?.({ data } as MessageEvent<FromWorker>);
  }
  last() {
    return this.sent[this.sent.length - 1].msg;
  }
  /** O `connect` que createDiscInWorker recebe. */
  connect = (kind: string, onCrash: (err: Error) => void) => {
    this.kinds.push(kind);
    this.crash = onCrash;
    return { port: this as unknown as MessagePort, release: this.release };
  };
}

/** O lado do worker com um port de mentira e desenhos de mentira. */
function fakePort() {
  const out: FromWorker[] = [];
  const port: DiscPort = { postMessage: (m) => out.push(m), onmessage: null, close: vi.fn() };
  const send = (data: ToWorker) => port.onmessage?.({ data } as MessageEvent<ToWorker>);
  return { port, out, send };
}

function fakeDisc(): DiscLoop & Record<string, ReturnType<typeof vi.fn>> {
  return {
    pointer: vi.fn(),
    leave: vi.fn(),
    click: vi.fn(),
    setCover: vi.fn(),
    setPlaying: vi.fn(),
    setWatched: vi.fn(),
    setProgress: vi.fn(),
    flip: vi.fn(),
    dispose: vi.fn(),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("ponteiro e tamanho do CD vindos da página", () => {
  it("coordenadas do disco: centro 0, 2,5 raios de lado", () => {
    const r = { left: 10, top: 20, width: 200, height: 200 };
    expect(discPoint({ clientX: 110, clientY: 120 }, r)).toEqual([0, 0]);
    expect(discPoint({ clientX: 210, clientY: 120 }, r)).toEqual([1.25, 0]);
    expect(discPoint({ clientX: 110, clientY: 20 }, r)).toEqual([0, -1.25]);
  });

  it("liga e desliga os eventos do canvas, só com o ponteiro principal", () => {
    const { canvas, listeners, fire } = fakeCanvas();
    const target = { pointer: vi.fn(), leave: vi.fn(), click: vi.fn() };
    const unbind = bindPointer(canvas, target);
    expect([...listeners.keys()].sort()).toEqual(["click", "pointercancel", "pointerdown", "pointerleave", "pointermove"]);
    fire("pointermove", { isPrimary: true, clientX: 110, clientY: 120 });
    fire("pointermove", { isPrimary: false, clientX: 0, clientY: 0 });
    fire("click", { clientX: 210, clientY: 120 });
    fire("pointerleave", {});
    expect(target.pointer).toHaveBeenCalledTimes(1);
    expect(target.pointer).toHaveBeenCalledWith(0, 0);
    expect(target.click).toHaveBeenCalledWith(1.25, 0);
    expect(target.leave).toHaveBeenCalledTimes(1);
    unbind();
    expect(listeners.size).toBe(0);
  });

  it("arrastando o CD ou a tela do Tocando agora, não inclina: avisa a saída uma vez e volta depois", () => {
    const { canvas, fire, state } = fakeCanvas();
    const target = { pointer: vi.fn(), leave: vi.fn(), click: vi.fn() };
    bindPointer(canvas, target);
    state.dragging = true;
    fire("pointermove", { isPrimary: true, clientX: 110, clientY: 120 });
    fire("pointermove", { isPrimary: true, clientX: 120, clientY: 120 });
    expect(target.pointer).not.toHaveBeenCalled();
    expect(target.leave).toHaveBeenCalledTimes(1);
    state.dragging = false;
    fire("pointermove", { isPrimary: true, clientX: 110, clientY: 120 });
    expect(target.pointer).toHaveBeenCalledTimes(1);
  });

  it("o tamanho mandado pela página avisa quem ouve", () => {
    const size = pushedSize([100, 100]);
    const seen: (readonly [number, number])[] = [];
    const stop = size.onChange((s) => seen.push(s));
    size.set([150, 120]);
    stop();
    size.set([10, 10]);
    expect(seen).toEqual([[150, 120]]);
    expect(size.current).toEqual([10, 10]);
  });
});

describe("laço do CD sem canvas", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function run() {
    const draws: DiscParams[] = [];
    const tex: DiscTexture = { dispose: vi.fn() };
    let made = 0;
    const backend: DiscBackend<DiscTexture> = {
      makeTexture: () => Object.assign({ dispose: vi.fn() }, { n: ++made }),
      setCovers: vi.fn(),
      draw: (p) => draws.push({ ...p }),
      onResize: (cb) => (cb(), () => {}),
      lost: new Promise(() => {}),
      dispose: vi.fn(),
    };
    const loop = createDiscLoop({ reducedMotion: false }, backend, tex);
    return { loop, draws, backend };
  }

  it("ponteiro perto do disco inclina; longe, não; ao sair, volta e o laço dorme", () => {
    const { loop, draws } = run();
    vi.advanceTimersByTime(100);
    expect(draws.at(-1)!.hover).toBe(0);
    loop.pointer(0.5, 0);
    vi.advanceTimersByTime(500);
    expect(draws.at(-1)!.hover).toBeGreaterThan(0.9);
    expect(draws.at(-1)!.tilt[0]).toBeGreaterThan(0);
    loop.leave();
    vi.advanceTimersByTime(3000);
    expect(draws.at(-1)!.hover).toBe(0);
    const n = draws.length;
    vi.advanceTimersByTime(1000);
    expect(draws.length).toBe(n); // parado: nenhum quadro novo
    loop.pointer(5, 5); // longe do disco
    vi.advanceTimersByTime(500);
    expect(draws.at(-1)!.hover).toBe(0);
    loop.dispose();
  });

  /** Qual capa (pela ordem em que foi feita; 0 = a primeira do desenho) o disco mostra agora. */
  const shownCover = (backend: DiscBackend<DiscTexture>) => {
    const calls = (backend.setCovers as ReturnType<typeof vi.fn>).mock.calls;
    return (calls.at(-1)?.[0] as { n?: number } | undefined)?.n ?? 0;
  };
  const flips = (draws: DiscParams[], from = 0) => draws.slice(from).map((d) => d.flip);

  describe("troca de capa", () => {
    // a capa é desenhada num OffscreenCanvas antes de ir para a GPU (sem endereço: só o gradiente)
    beforeEach(() => {
      const ctx = { createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, drawImage() {}, fillStyle: "" };
      vi.stubGlobal(
        "OffscreenCanvas",
        class {
          getContext() {
            return ctx;
          }
          transferToImageBitmap() {
            return { close: vi.fn() };
          }
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());
    const A: [string, string] = ["#111", "#222"];
    const B: [string, string] = ["#333", "#444"];
    const C: [string, string] = ["#555", "#666"];

    it("sem gesto, a capa nova entra com a volta de 360° e troca de costas", async () => {
      const { loop, draws, backend } = run();
      await loop.setCover(null, A);
      expect(shownCover(backend)).toBe(1); // a primeira capa entra direto
      const from = draws.length;
      await loop.setCover(null, B);
      await vi.advanceTimersByTimeAsync(2000);
      expect(Math.max(...flips(draws, from))).toBeGreaterThan(1); // deu a volta
      expect(draws.at(-1)!.flip).toBe(0);
      expect(shownCover(backend)).toBe(2);
      loop.dispose();
    });

    it("troca por gesto (CD fora da tela): a capa entra seca, sem a volta", async () => {
      const { loop, draws, backend } = run();
      await loop.setCover(null, A);
      const from = draws.length;
      await loop.setCover(null, B, { instantMs: 300 });
      expect(shownCover(backend)).toBe(2); // já trocada quando o CD volta
      await vi.advanceTimersByTimeAsync(2000);
      expect(flips(draws, from).every((f) => f === 0)).toBe(true);
      loop.dispose();
    });

    it("gesto no fim de uma volta: a volta para e a capa nova entra na hora", async () => {
      const { loop, draws, backend } = run();
      await loop.setCover(null, A);
      await loop.setCover(null, B);
      await vi.advanceTimersByTimeAsync(1100); // quase no fim da volta da capa B
      await loop.setCover(null, C, { instantMs: 300 });
      expect(shownCover(backend)).toBe(3);
      await vi.advanceTimersByTimeAsync(50);
      const from = draws.length;
      await vi.advanceTimersByTimeAsync(2000);
      expect(flips(draws, from).every((f) => f === 0)).toBe(true); // nenhuma volta depois
      loop.dispose();
    });

    it("capa que chega depois de o disco passar de costas ganha uma volta própria, sem aparecer de repente", async () => {
      const { loop, draws, backend } = run();
      await loop.setCover(null, A);
      await loop.setCover(null, B);
      await vi.advanceTimersByTimeAsync(900); // a capa B já entrou de costas; o disco volta de frente
      expect(shownCover(backend)).toBe(2);
      await loop.setCover(null, C);
      await vi.advanceTimersByTimeAsync(400); // fim da primeira volta
      expect(shownCover(backend)).toBe(2); // a capa C não pula na frente
      const from = draws.length;
      await vi.advanceTimersByTimeAsync(2000);
      expect(Math.max(...flips(draws, from))).toBeGreaterThan(1); // a segunda volta
      expect(shownCover(backend)).toBe(3);
      expect(draws.at(-1)!.flip).toBe(0);
      loop.dispose();
    });
  });

  it("clique no disco vira; fora dele, não", () => {
    const { loop, draws } = run();
    loop.click(2, 0);
    vi.advanceTimersByTime(2000);
    expect(draws.at(-1)!.flip).toBe(0);
    loop.click(0.3, 0.3);
    vi.advanceTimersByTime(3000);
    expect(draws.at(-1)!.flip).toBe(1);
    loop.dispose();
  });
});

describe("CD no lado do worker", () => {
  const init = (modes: RenderMode[]): ToWorker => ({
    type: "init",
    canvas: {} as OffscreenCanvas,
    modes,
    reducedMotion: true,
    size: [300, 300],
  });

  it("tenta os desenhos na ordem e avisa qual ficou pronto", async () => {
    const { port, out, send } = fakePort();
    const disc = fakeDisc();
    const create = vi.fn(async (mode: RenderMode, _canvas: OffscreenCanvas, _opts: { reducedMotion: boolean; size: SizeSource }) => {
      if (mode === "webgl") throw new Error("sem WebGL2 no worker");
      return disc;
    });
    serveDisc(port, create);
    send(init(["webgl", "webgpu"]));
    await flush();
    expect(create.mock.calls.map((c) => c[0])).toEqual(["webgl", "webgpu"]);
    expect(create.mock.calls[1][2]).toMatchObject({ reducedMotion: true });
    expect(create.mock.calls[1]![2].size.current).toEqual([300, 300]);
    expect(out).toEqual([{ type: "ready", mode: "webgpu" }]);
  });

  it("sem nenhum desenho, avisa o erro (a página tenta na thread principal)", async () => {
    const { port, out, send } = fakePort();
    serveDisc(port, async () => {
      throw new Error("sem GPU no worker");
    });
    send(init(["webgl", "webgpu"]));
    await flush();
    expect(out).toEqual([{ type: "error", message: "sem GPU no worker" }]);
  });

  it("repassa as mensagens ao CD, o tamanho ao desenho, e solta a GPU antes de fechar", async () => {
    const { port, out, send } = fakePort();
    const disc = fakeDisc();
    let size: { current: readonly [number, number] } | undefined;
    serveDisc(port, async (_mode, _canvas, opts) => {
      size = opts.size;
      return disc;
    });
    send(init(["webgl"]));
    await flush();
    send({ type: "size", size: [450, 450] });
    send({ type: "pointer", x: 0.1, y: 0.2 });
    send({ type: "click", x: 0.3, y: 0.4 });
    send({ type: "leave" });
    send({ type: "cover", id: 7, url: "http://x/api/library/cover/1", colors: ["#000", "#fff"], instantMs: 300 });
    send({ type: "playing", value: true });
    send({ type: "watched", value: false });
    send({ type: "progress", value: 0.5 });
    send({ type: "flip" });
    await flush();
    expect(out).toContainEqual({ type: "cover-shown", id: 7 }); // a capa está no disco: a página traz o CD de volta
    expect(size!.current).toEqual([450, 450]);
    expect(disc.pointer).toHaveBeenCalledWith(0.1, 0.2);
    expect(disc.click).toHaveBeenCalledWith(0.3, 0.4);
    expect(disc.leave).toHaveBeenCalled();
    expect(disc.setCover).toHaveBeenCalledWith("http://x/api/library/cover/1", ["#000", "#fff"], { instantMs: 300 });
    expect(disc.setPlaying).toHaveBeenCalledWith(true);
    expect(disc.setWatched).toHaveBeenCalledWith(false);
    expect(disc.setProgress).toHaveBeenCalledWith(0.5);
    expect(disc.flip).toHaveBeenCalled();
    send({ type: "dispose" });
    expect(disc.dispose).toHaveBeenCalled();
    expect(out.at(-1)).toEqual({ type: "disposed" });
    expect(port.close).toHaveBeenCalled();
  });

  it("GPU perdida depois de pronto: avisa a página para criar outro CD", async () => {
    const { port, out, send } = fakePort();
    let markLost: () => void = () => {};
    const disc = Object.assign(fakeDisc(), { lost: new Promise<void>((r) => (markLost = r)) });
    serveDisc(port, async () => disc);
    send(init(["webgl"]));
    await flush();
    expect(out).toEqual([{ type: "ready", mode: "webgl" }]);
    markLost();
    await flush();
    expect(out.at(-1)).toEqual({ type: "lost" });
  });

  it("GPU perdida depois de fechar: não avisa nada", async () => {
    const { port, out, send } = fakePort();
    let markLost: () => void = () => {};
    const disc = Object.assign(fakeDisc(), { lost: new Promise<void>((r) => (markLost = r)) });
    serveDisc(port, async () => disc);
    send(init(["webgl"]));
    await flush();
    send({ type: "dispose" });
    markLost();
    await flush();
    expect(out).not.toContainEqual({ type: "lost" });
  });

  it("os pedidos do player (teclas do CD player) vão para a página, e param depois de fechar", async () => {
    const { port, out, send } = fakePort();
    let onSignal: ((s: DiscSignal) => void) | undefined;
    serveDisc(port, async (_mode, _canvas, opts) => {
      onSignal = opts.onSignal;
      return fakeDisc();
    });
    send({ ...init(["webgl"]), stage: { kind: "cd-player" } } as ToWorker);
    await flush();
    onSignal!({ key: "next" });
    onSignal!({ cursor: true });
    expect(out).toContainEqual({ type: "signal", signal: { key: "next" } });
    expect(out).toContainEqual({ type: "signal", signal: { cursor: true } });
    send({ type: "dispose" });
    const n = out.length;
    onSignal!({ key: "stop" });
    expect(out.length).toBe(n);
  });

  it("a página desistiu durante a criação: o CD criado é liberado", async () => {
    const { port, out, send } = fakePort();
    const disc = fakeDisc();
    let finish: (d: DiscLoop) => void = () => {};
    serveDisc(port, () => new Promise((r) => (finish = r)));
    send(init(["webgl"]));
    send({ type: "dispose" });
    finish(disc);
    await flush();
    expect(disc.dispose).toHaveBeenCalled();
    expect(out).toEqual([{ type: "disposed" }]);
  });
});

describe("CD no lado da página", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { href: "http://127.0.0.1:8765/", search: "" });
    vi.stubGlobal("WebGL2RenderingContext", class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("vai para o worker só com OffscreenCanvas, na janela principal e sem ?draw=main", () => {
    vi.stubGlobal("Worker", class {});
    const doc = {};
    vi.stubGlobal("document", doc);
    expect(workerSupported(fakeCanvas(doc).canvas, "")).toBe(true);
    expect(workerSupported(fakeCanvas(doc).canvas, "?draw=main")).toBe(false);
    expect(workerSupported(fakeCanvas({}).canvas, "")).toBe(false); // mini player: outra janela
    const old = fakeCanvas(doc);
    (old.raw as { transferControlToOffscreen?: unknown }).transferControlToOffscreen = undefined;
    expect(workerSupported(old.canvas, "")).toBe(false);
  });

  it("transfere o canvas com o tamanho e os desenhos, e espera o worker ficar pronto", async () => {
    const { canvas, offscreen } = fakeCanvas();
    const worker = new FakeLink();
    const made = createDiscInWorker(canvas, { reducedMotion: false }, worker.connect);
    expect(worker.kinds).toEqual(["disc"]);
    const first = worker.sent[0];
    expect(first.msg).toEqual({ type: "init", canvas: offscreen, modes: ["webgl"], reducedMotion: false, size: [200, 200] });
    expect(first.transfer).toEqual([offscreen]);
    worker.reply({ type: "ready", mode: "webgl" });
    const disc = await made;
    let one = false;
    let second = false;
    void disc.setCover("/api/library/cover/abc", ["#111", "#222"]).then(() => (one = true));
    expect(worker.last()).toEqual({ type: "cover", id: 1, url: "http://127.0.0.1:8765/api/library/cover/abc", colors: ["#111", "#222"] });
    void disc.setCover(null, ["#111", "#222"], { instantMs: 300 }).then(() => (second = true));
    expect(worker.last()).toEqual({ type: "cover", id: 2, url: null, colors: ["#111", "#222"], instantMs: 300 });
    worker.reply({ type: "cover-shown", id: 1 });
    await flush();
    expect([one, second]).toEqual([true, false]); // só a primeira já está no disco
    const pending = disc.setCover(null, ["#333", "#444"]);
    const before = worker.sent.length;
    disc.setProgress(0.25);
    disc.setProgress(0.25);
    disc.setPlaying(true);
    disc.setPlaying(true);
    expect(worker.sent.length - before).toBe(2); // repetidos não viram mensagem
    disc.dispose();
    await pending; // fechar não deixa ninguém esperando a capa
    expect(second).toBe(true);
    expect(worker.last()).toEqual({ type: "dispose" });
    expect(worker.release).not.toHaveBeenCalled();
    worker.reply({ type: "disposed" });
    expect(worker.release).toHaveBeenCalled();
  });

  it("erro no desenho: solta a porta e rejeita (a página tenta na thread principal)", async () => {
    const { canvas } = fakeCanvas();
    const worker = new FakeLink();
    const made = createDiscInWorker(canvas, { reducedMotion: false }, worker.connect);
    worker.reply({ type: "error", message: "sem GPU no worker" });
    await expect(made).rejects.toThrow("sem GPU no worker");
    expect(worker.release).toHaveBeenCalled();
  });

  it("pronto e depois a GPU do worker se perdeu ou o worker caiu: o CD avisa que parou de desenhar", async () => {
    for (const stop of ["lost", "crash"] as const) {
      const { canvas } = fakeCanvas();
      const worker = new FakeLink();
      const made = createDiscInWorker(canvas, { reducedMotion: false }, worker.connect);
      worker.reply({ type: "ready", mode: "webgl" });
      const disc = await made;
      let lost = false;
      void disc.lost?.then(() => (lost = true));
      // o aviso da capa e o da GPU chegam pela mesma porta: um não pode calar o outro
      const first = disc.setCover(null, ["#111", "#222"]);
      worker.reply({ type: "cover-shown", id: 1 });
      await first;
      const pending = disc.setCover(null, ["#333", "#444"]);
      await flush();
      expect(lost).toBe(false);
      if (stop === "lost") worker.reply({ type: "lost" });
      else worker.crash(new Error("o worker caiu"));
      await flush();
      expect(lost).toBe(true);
      await pending; // a capa não vem mais neste CD: ninguém fica esperando por ela
      disc.dispose();
    }
  });

  it("CD player: as teclas chegam à página; o cursor muda na área do ponteiro, não no canvas", async () => {
    const { canvas } = fakeCanvas();
    const hit = { style: { cursor: "" }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const onSignal = vi.fn();
    const worker = new FakeLink();
    const made = createDiscInWorker(canvas, { reducedMotion: false, stage: { kind: "cd-player" }, onSignal, hitArea: hit as unknown as HTMLElement }, worker.connect);
    worker.reply({ type: "ready", mode: "webgl" });
    const disc = await made;
    // o ponteiro é lido na área do player (o canvas passa da caixa do CD e fica sem eventos)
    expect(hit.addEventListener.mock.calls.map((c) => c[0])).toContain("click");
    worker.reply({ type: "signal", signal: { key: "toggle" } });
    worker.reply({ type: "signal", signal: { cursor: true } });
    expect(onSignal).toHaveBeenCalledWith({ key: "toggle" });
    expect(onSignal).toHaveBeenCalledTimes(1);
    expect(hit.style.cursor).toBe("pointer");
    worker.reply({ type: "signal", signal: { cursor: false } });
    expect(hit.style.cursor).toBe("default");
    disc.dispose();
    expect(hit.removeEventListener).toHaveBeenCalled();
  });

  it("um player novo tem mais tempo para se montar; desistindo, o worker solta o que montou", async () => {
    vi.useFakeTimers();
    try {
      const { canvas } = fakeCanvas();
      const worker = new FakeLink();
      const made = createDiscInWorker(canvas, { reducedMotion: false, stage: { kind: "cd-player" } }, worker.connect);
      let failed: unknown = null;
      made.catch((e) => (failed = e));
      await vi.advanceTimersByTimeAsync(9000); // o CD de hoje já teria desistido
      expect(failed).toBeNull();
      await vi.advanceTimersByTimeAsync(22000);
      expect(String(failed)).toContain("não respondeu");
      expect(worker.last()).toEqual({ type: "dispose" });
      expect(worker.release).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("worker caiu antes de ficar pronto: rejeita do mesmo jeito", async () => {
    const { canvas } = fakeCanvas();
    const worker = new FakeLink();
    const made = createDiscInWorker(canvas, { reducedMotion: false }, worker.connect);
    worker.crash(new Error("o arquivo do worker não carregou"));
    await expect(made).rejects.toThrow("o arquivo do worker não carregou");
    expect(worker.release).toHaveBeenCalled();
  });
});

describe("tela do Tocando agora com o worker", () => {
  it("o canvas nasce no efeito (transferido, não serve duas vezes) e o worker é módulo ES", () => {
    expect(view).toContain('el.ownerDocument.createElement("canvas")');
    expect(view).toContain("mountDisc(make,");
    expect(view).not.toContain("<canvas");
    // CD que parou de desenhar (GPU perdida, worker caído) é trocado por outro; o canvas não fica vazio
    expect(view).toContain("disc.lost?.then(");
    expect(view).toContain("stopWaiting = whenVisible(() => setRound((n) => n + 1), el.ownerDocument);");
    expect(view).toContain("[reduced, round]");
    expect(vite).toContain('format: "es"');
    expect(vite).toContain("plugins: () => [wgslVitePlugin()]");
  });
});
