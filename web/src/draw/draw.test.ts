import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Cadence, createCadence, FRAME_MS } from "../nowplaying/discPace";
import { createRemoteRenderer } from "../silk/remote";
import type { Renderer, Scene } from "../silk/sceneTypes";
import { FLUSH_FRAMES, type FromSilk, type SilkPort, serveSilk, type ToSilk } from "../silk/silkHost";
import silkView from "../silk/SilkBackground.tsx?raw";
import discTs from "../nowplaying/disc.ts?raw";
import { createDrawClient, drawClient } from "./client";
import { type DrawScope, serveDraw, type ToDrawWorker } from "./host";

// A seda e o CD desenham no mesmo worker e no mesmo compasso: medido no celular, o CD sozinho num
// worker gastava mais (os quadros dele e os da seda, que ficava na página, chegavam fora de fase).

const scene = (time: number): Scene => ({
  time,
  light: 0,
  width: 100,
  height: 200,
  count: 1,
  panes: new Float32Array([1, 2, 3, 4]),
  style: new Float32Array(4),
  clip: new Float32Array(4),
  fade: new Float32Array(4),
  pointer: new Float32Array(4),
  palette: { dark: [0, 0, 0, 1], light: [1, 1, 1, 1], tint: [0, 0] } as unknown as Scene["palette"],
  cover: { from: 0, to: 0, t: 1, veil: 0 },
});

describe("compasso compartilhado", () => {
  it("a 120 Hz, um passo a cada dois quadros; no mesmo quadro, a mesma resposta para todos", () => {
    const c = createCadence();
    const step = FRAME_MS / 2;
    const answers = [0, 1, 2, 3, 4].map((i) => c.due(1000 + i * step));
    expect(answers).toEqual([true, false, true, false, true]);
    // a seda e o CD perguntam no mesmo quadro: os dois ouvem "sim" (sem isso, o segundo ouviria "não")
    expect(c.due(1000 + 4 * step)).toBe(true);
  });

  it("ocupado só logo depois de um passo; reset faz o próximo quadro ser de passo", () => {
    const c = createCadence();
    expect(c.busy(0)).toBe(false);
    c.due(1000);
    expect(c.busy(1000 + FRAME_MS)).toBe(true);
    expect(c.busy(1000 + 3 * FRAME_MS)).toBe(false);
    expect(c.due(1001)).toBe(false);
    c.reset();
    expect(c.due(1002)).toBe(true);
  });
});

function fakeSilkPort() {
  const out: FromSilk[] = [];
  const port: SilkPort = { postMessage: (m) => out.push(m), onmessage: null, close: vi.fn() };
  const send = (data: ToSilk) => port.onmessage?.({ data } as MessageEvent<ToSilk>);
  return { port, out, send };
}

function fakeRenderer() {
  const drawn: number[] = [];
  return {
    drawn,
    draw: (s: Scene): void => {
      drawn.push(s.time);
    },
    setCover: vi.fn<Renderer["setCover"]>(),
    resize: vi.fn<Renderer["resize"]>(),
    dispose: vi.fn<Renderer["dispose"]>(),
  };
}

function fakeCadence(busy: boolean, due: boolean): Cadence & { due: ReturnType<typeof vi.fn> } {
  return { due: vi.fn(() => due), busy: () => busy, reset: vi.fn() };
}

describe("seda no lado do worker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const init: ToSilk = { type: "init", canvas: {} as OffscreenCanvas, scale: 0.6 };

  it("cria o desenho no canvas recebido e avisa; sem WebGL2, avisa o erro", () => {
    const r = fakeRenderer();
    const ok = fakeSilkPort();
    const create = vi.fn(() => r);
    serveSilk(ok.port, create);
    ok.send(init);
    expect(create).toHaveBeenCalledWith(init.canvas, 0.6);
    expect(ok.out).toEqual([{ type: "ready" }]);
    const bad = fakeSilkPort();
    serveSilk(bad.port, () => null);
    bad.send(init);
    expect(bad.out).toEqual([{ type: "error", message: "sem WebGL2 para a seda" }]);
  });

  it("com o CD parado, desenha a cena na hora em que ela chega (o vidro não fica atrás dos painéis)", () => {
    const r = fakeRenderer();
    const { port, send } = fakeSilkPort();
    serveSilk(port, () => r, fakeCadence(false, true));
    send(init);
    send({ type: "draw", scene: scene(1) });
    expect(r.drawn).toEqual([1]);
  });

  it("com o CD girando, espera o quadro de passo dele, e só a cena mais nova é desenhada", () => {
    const r = fakeRenderer();
    const { port, send } = fakeSilkPort();
    const cadence = fakeCadence(true, false);
    serveSilk(port, () => r, cadence);
    send(init);
    send({ type: "draw", scene: scene(1) });
    send({ type: "draw", scene: scene(2) });
    expect(r.drawn).toEqual([]);
    vi.advanceTimersByTime(FRAME_MS + 1); // quadro sem passo: espera o próximo
    expect(r.drawn).toEqual([]);
    cadence.due.mockReturnValue(true);
    vi.advanceTimersByTime(FRAME_MS + 1);
    expect(r.drawn).toEqual([2]);
  });

  it("capa, tamanho, flush e fim", () => {
    const r = fakeRenderer();
    const { port, out, send } = fakeSilkPort();
    serveSilk(port, () => r, fakeCadence(true, false));
    send(init);
    const image = { close: vi.fn() } as unknown as ImageBitmap;
    send({ type: "cover", image });
    expect(r.setCover).toHaveBeenCalledWith(image);
    expect(image.close).toHaveBeenCalled(); // a textura já tem a cópia
    send({ type: "size", size: [60, 120] });
    expect(r.resize).toHaveBeenCalledWith(60, 120);
    send({ type: "draw", scene: scene(3) });
    send({ type: "flush" }); // desenha o que está esperando e responde quando o quadro chegou à tela
    expect(r.drawn).toEqual([3]);
    vi.advanceTimersByTime((FLUSH_FRAMES - 1) * (FRAME_MS + 1));
    expect(out.filter((m) => m.type === "flushed")).toEqual([]);
    send({ type: "flush" }); // um segundo flush recomeça a conta; os dois respondem juntos
    vi.advanceTimersByTime((FLUSH_FRAMES - 1) * (FRAME_MS + 1));
    expect(out.filter((m) => m.type === "flushed")).toEqual([]);
    vi.advanceTimersByTime(2 * (FRAME_MS + 1));
    expect(out.filter((m) => m.type === "flushed")).toHaveLength(2);
    send({ type: "dispose" });
    expect(r.dispose).toHaveBeenCalled();
    expect(out.at(-1)).toEqual({ type: "disposed" });
    expect(port.close).toHaveBeenCalled();
  });

  it("erro ao desenhar: avisa a página (ela volta para a thread principal)", () => {
    const r = fakeRenderer();
    r.draw = () => {
      throw new Error("contexto perdido");
    };
    const { port, out, send } = fakeSilkPort();
    serveSilk(port, () => r, fakeCadence(false, true));
    send(init);
    send({ type: "draw", scene: scene(1) });
    expect(out.at(-1)).toEqual({ type: "error", message: "contexto perdido" });
  });
});

describe("worker de desenho", () => {
  it("cada porta vai para a seda ou para o CD, com o mesmo compasso", () => {
    const scope: DrawScope = { onmessage: null };
    const silk = vi.fn();
    const disc = vi.fn();
    serveDraw(scope, { silk, disc });
    const a = {} as MessagePort;
    const b = {} as MessagePort;
    scope.onmessage?.({ data: { type: "connect", kind: "silk", port: a } } as MessageEvent<ToDrawWorker>);
    scope.onmessage?.({ data: { type: "connect", kind: "disc", port: b } } as MessageEvent<ToDrawWorker>);
    expect(silk.mock.calls[0][0]).toBe(a);
    expect(disc.mock.calls[0][0]).toBe(b);
    expect(silk.mock.calls[0][2]).toBe(disc.mock.calls[0][2]); // o mesmo compasso
  });
});

class FakeWorker {
  sent: { msg: ToDrawWorker; transfer: Transferable[] }[] = [];
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminate = vi.fn();
  postMessage(msg: ToDrawWorker, transfer: Transferable[] = []) {
    this.sent.push({ msg, transfer });
  }
}

describe("worker de desenho, lado da página", () => {
  it("avisa quem observa quando a seda ou o CD entra no worker ou sai", () => {
    const client = createDrawClient(() => new FakeWorker() as unknown as Worker);
    const seen: boolean[] = [];
    const stop = client.watch(() => seen.push(client.isLive("disc")));
    client.setLive("disc", true);
    client.setLive("disc", true); // sem mudança, sem aviso
    client.setLive("disc", false);
    stop();
    client.setLive("disc", true);
    expect(seen).toEqual([true, false]);
  });

  it("um worker para todos; encerra quando o último se solta; se ele quebra, todos ficam sabendo", () => {
    const workers: FakeWorker[] = [];
    const client = createDrawClient(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    });
    const crashes: string[] = [];
    const silk = client.connect("silk", () => crashes.push("silk"));
    const disc = client.connect("disc", () => crashes.push("disc"));
    expect(workers).toHaveLength(1);
    const w = workers[0];
    expect(w.sent.map((s) => s.msg.kind)).toEqual(["silk", "disc"]);
    expect(w.sent[0].transfer).toEqual([w.sent[0].msg.port]);
    w.onerror?.({ message: "falhou", preventDefault: vi.fn() } as unknown as ErrorEvent);
    expect(crashes).toEqual(["silk", "disc"]);
    disc.release();
    expect(w.terminate).not.toHaveBeenCalled();
    silk.release();
    expect(w.terminate).toHaveBeenCalled();
    for (const s of w.sent) s.msg.port.close();
    client.connect("silk", () => {}).release();
    expect(workers).toHaveLength(2); // um novo depois do encerramento
    workers[1].sent[0].msg.port.close();
  });
});

/** A porta da seda na página, de mentira. */
class FakeLink {
  sent: { msg: ToSilk; transfer: Transferable[] }[] = [];
  onmessage: ((e: MessageEvent<FromSilk>) => void) | null = null;
  release = vi.fn();
  crash: (err: Error) => void = () => {};
  postMessage(msg: ToSilk, transfer: Transferable[] = []) {
    this.sent.push({ msg, transfer });
  }
  reply(data: FromSilk) {
    this.onmessage?.({ data } as MessageEvent<FromSilk>);
  }
  types() {
    return this.sent.map((s) => s.msg.type);
  }
  connect = (_kind: string, onCrash: (err: Error) => void) => {
    this.crash = onCrash;
    return { port: this as unknown as MessagePort, release: this.release };
  };
}

describe("seda no lado da página", () => {
  const offscreen = {} as OffscreenCanvas;
  const canvas = { transferControlToOffscreen: vi.fn(() => offscreen) } as unknown as HTMLCanvasElement;
  afterEach(() => {
    vi.unstubAllGlobals();
    drawClient.setLive("silk", false);
  });

  async function ready(link: FakeLink, onError = vi.fn()) {
    const made = createRemoteRenderer(canvas, 0.6, onError, link.connect);
    expect(link.sent[0]).toEqual({ msg: { type: "init", canvas: offscreen, scale: 0.6 }, transfer: [offscreen] });
    link.reply({ type: "ready" });
    return made;
  }

  it("transfere o canvas, espera pronto e marca a seda no worker (o CD vai junto)", async () => {
    const link = new FakeLink();
    const r = await ready(link);
    expect(drawClient.isLive("silk")).toBe(true);
    r.resize(60, 120);
    r.draw(scene(5));
    expect(link.sent.slice(1).map((s) => s.msg)).toEqual([
      { type: "size", size: [60, 120] },
      { type: "draw", scene: scene(5) },
    ]);
    r.dispose();
    expect(drawClient.isLive("silk")).toBe(false);
    expect(link.release).not.toHaveBeenCalled();
    link.reply({ type: "disposed" });
    expect(link.release).toHaveBeenCalled();
  });

  it("erro antes de pronto: rejeita e solta a porta (a seda tenta na thread principal)", async () => {
    const link = new FakeLink();
    const made = createRemoteRenderer(canvas, 0.6, vi.fn(), link.connect);
    link.reply({ type: "error", message: "sem WebGL2 para a seda" });
    await expect(made).rejects.toThrow("sem WebGL2 para a seda");
    expect(link.release).toHaveBeenCalled();
  });

  it("erro depois de pronto, ou o worker caiu: avisa uma vez", async () => {
    const link = new FakeLink();
    const onError = vi.fn();
    await ready(link, onError);
    link.reply({ type: "error", message: "contexto perdido" });
    link.crash(new Error("caiu"));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(drawClient.isLive("silk")).toBe(false);
  });

  it("a capa vira ImageBitmap e as cenas seguintes esperam por ela, na ordem", async () => {
    let finish: (b: ImageBitmap) => void = () => {};
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal("createImageBitmap", vi.fn(() => new Promise<ImageBitmap>((r) => (finish = r))));
    const link = new FakeLink();
    const r = await ready(link);
    const cover = {} as HTMLCanvasElement;
    r.setCover(cover);
    const s = scene(7);
    r.draw(s);
    s.time = 8; // a página reaproveita a cena no quadro seguinte
    expect(link.types()).toEqual(["init"]);
    finish(bitmap);
    await new Promise((res) => setTimeout(res, 0));
    expect(link.types()).toEqual(["init", "cover", "draw"]);
    expect(link.sent[1].transfer).toEqual([bitmap]);
    expect((link.sent[2].msg as { scene: Scene }).scene.time).toBe(7);
    r.draw(scene(9)); // fila vazia: vai na hora
    expect(link.types()).toEqual(["init", "cover", "draw", "draw"]);
  });

  it("flush resolve quando o worker responde", async () => {
    const link = new FakeLink();
    const r = await ready(link);
    let done = false;
    const p = r.flush!().then(() => (done = true));
    expect(link.types().at(-1)).toBe("flush");
    await Promise.resolve();
    expect(done).toBe(false);
    link.reply({ type: "flushed" });
    await p;
    expect(done).toBe(true);
  });
});

describe("seda e CD na página", () => {
  it("a seda em WebGL tem um segundo canvas no worker, usado só com o CD lá e os painéis parados", () => {
    expect(silkView).toContain('className="silk silk-twin"');
    expect(silkView).toContain('const parked = !!remote && drawClient.isLive("disc") && !moved && !flowing;');
    // trocar de canvas pede um quadro mesmo com a seda parada (movimento reduzido, sem foco)
    expect(silkView).toContain("|| coverFading || reroute;");
    // um painel se mexeu: a página desenha este mesmo quadro (o vidro não anda atrás)
    expect(silkView).toContain('if (!parked && route !== "page") toPage();');
    // indo para o worker, desenha nos dois: o da página fica na tela até o do worker já ter quadros
    expect(silkView).toContain('if (route !== "worker") renderer?.draw(scene);');
    expect(silkView).toContain('if (route !== "page") remote?.draw(scene);');
    // o canvas do worker só aparece depois que os quadros dele chegaram (flush, depois do desenho)
    expect(silkView).toMatch(/remote\?\.draw\(scene\);[\s\S]*void target\?\.flush\?\.\(\)\.then\(/);
    // as capas vão para os dois desenhos
    expect(silkView).toContain("remote?.setCover(image);");
  });

  it("o CD só vai para o worker quando a seda já está lá", () => {
    expect(discTs).toContain('!workerSupported(canvas) || !drawClient.isLive("silk")');
  });
});
