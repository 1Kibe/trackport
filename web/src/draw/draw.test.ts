import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Cadence, createCadence, FRAME_MS } from "../nowplaying/discPace";
import { createRemoteRenderer } from "../silk/remote";
import type { Renderer, Scene } from "../silk/sceneTypes";
import { FLUSH_FRAMES, type FromSilk, type SilkPort, serveSilk, type ToSilk } from "../silk/silkHost";
import silkView from "../silk/SilkBackground.tsx?raw";
import discTs from "../nowplaying/disc.ts?raw";
import { createDrawClient, drawClient } from "./client";
import { type DrawScope, serveDraw, type ToDrawWorker } from "./host";
import type { Stage } from "../look/look";

// A seda e o CD desenham no mesmo worker e no mesmo compasso: medido no celular, o CD sozinho num
// worker gastava mais (os quadros dele e os da seda, que ficava na página, chegavam fora de fase).

const scene = (time: number): Scene => ({
  time,
  light: 0,
  silkLight: 0,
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

  it("com a seda parada na página, o worker marca o compasso: tempo do instante do quadro, e para sem notícia", () => {
    const r = fakeRenderer();
    const { port, send } = fakeSilkPort();
    const at: number[] = [];
    serveSilk(port, () => ({ ...r, draw: (s: Scene) => (r.draw(s), at.push(performance.now())) }), fakeCadence(false, true));
    send(init);
    send({ type: "draw", scene: scene(10), pace: { period: 50, rate: 0.002 } });
    expect(r.drawn).toEqual([]); // no próximo quadro, não na hora
    vi.advanceTimersByTime(FRAME_MS + 1);
    expect(r.drawn).toHaveLength(1);
    expect(r.drawn[0]).toBeCloseTo(10 + FRAME_MS * 0.002, 3); // o tempo do quadro, não o da cena
    // a página manda a cena no timer dela (~48 ms, fora de fase): o worker dá um passo por período
    for (let k = 1; k <= 10; k++) {
      vi.advanceTimersByTime(48);
      send({ type: "draw", scene: scene(10 + k * 48 * 0.002), pace: { period: 50, rate: 0.002 } });
    }
    const steps = at.slice(1).map((t, i) => t - at[i]);
    expect(steps.length).toBeGreaterThanOrEqual(7);
    for (const step of steps) expect(step).toBeGreaterThanOrEqual(50 - 4 - 1e-6);
    for (let i = 1; i < r.drawn.length; i++) expect(r.drawn[i]).toBeGreaterThan(r.drawn[i - 1]);
    // a página parou de mandar: a seda para onde está, em vez de andar sozinha
    const before = r.drawn.length;
    vi.advanceTimersByTime(500);
    expect(r.drawn.length - before).toBeLessThanOrEqual(1);
  });

  it("com o CD girando, o passo da seda vem no quadro de passo dele, sem quadro próprio", () => {
    const r = fakeRenderer();
    const { port, send } = fakeSilkPort();
    const cadence = createCadence();
    serveSilk(port, () => r, cadence);
    send(init);
    const t = performance.now();
    cadence.due(t); // o CD acabou de dar passo: ele está girando
    send({ type: "draw", scene: scene(10), pace: { period: 50, rate: 0.002 } });
    vi.advanceTimersByTime(FRAME_MS);
    expect(r.drawn).toEqual([]); // a seda não pede quadro próprio
    // os quadros de passo do CD (a 60 por segundo): a seda dá passo no primeiro e depois a cada 50 ms
    for (let k = 1; k <= 3; k++) cadence.due(t + k * FRAME_MS);
    expect(r.drawn).toHaveLength(1);
    expect(r.drawn[0]).toBeCloseTo(10 + FRAME_MS * 0.002, 3);
    for (let k = 4; k <= 6; k++) cadence.due(t + k * FRAME_MS);
    expect(r.drawn).toHaveLength(2);
  });

  it("hold para o compasso; a cena da página um pouco atrás do que já foi mostrado não volta a seda", () => {
    const r = fakeRenderer();
    const { port, send } = fakeSilkPort();
    serveSilk(port, () => r, fakeCadence(false, true));
    send(init);
    send({ type: "draw", scene: scene(10), pace: { period: 50, rate: 0.002 } });
    vi.advanceTimersByTime(FRAME_MS + 1);
    send({ type: "hold" });
    vi.advanceTimersByTime(200);
    expect(r.drawn).toHaveLength(1);
    const shown = r.drawn[0];
    send({ type: "draw", scene: scene(10.01) }); // a página ainda no passo dela: espera
    expect(r.drawn.at(-1)).toBe(shown);
    send({ type: "draw", scene: scene(45) }); // à frente: anda
    expect(r.drawn.at(-1)).toBe(45);
    send({ type: "draw", scene: scene(1) }); // muito atrás (outro relógio): vale
    expect(r.drawn.at(-1)).toBe(1);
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

  it("GPU perdida no worker: avisa a página uma vez (ela volta a desenhar a seda)", () => {
    const r = fakeRenderer();
    const { port, out, send } = fakeSilkPort();
    const canvas = new EventTarget();
    serveSilk(port, () => r, fakeCadence(false, true));
    send({ type: "init", canvas: canvas as unknown as OffscreenCanvas, scale: 0.6 });
    expect(out).toEqual([{ type: "ready" }]);
    canvas.dispatchEvent(new Event("webglcontextlost"));
    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(out.slice(1)).toEqual([{ type: "error", message: "a GPU perdeu o contexto da seda" }]);
    send({ type: "draw", scene: scene(1) });
    expect(r.drawn).toEqual([]); // depois da perda, nada mais é desenhado ali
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
    serveDraw(scope, { silk, disc, prepare: vi.fn() });
    const a = {} as MessagePort;
    const b = {} as MessagePort;
    scope.onmessage?.({ data: { type: "connect", kind: "silk", port: a } } as MessageEvent<ToDrawWorker>);
    scope.onmessage?.({ data: { type: "connect", kind: "disc", port: b } } as MessageEvent<ToDrawWorker>);
    expect(silk.mock.calls[0][0]).toBe(a);
    expect(disc.mock.calls[0][0]).toBe(b);
    expect(silk.mock.calls[0][2]).toBe(disc.mock.calls[0][2]); // o mesmo compasso
  });

  it("adianta as peças do player pedido uma vez só, uma de cada vez; se falhar, segue de pé", async () => {
    const scope: DrawScope = { onmessage: null };
    const order: string[] = [];
    let release = () => {};
    const prepare = vi.fn((stage: { kind: string }) => {
      order.push(`começa ${stage.kind}`);
      if (stage.kind === "vinyl") return Promise.reject(new Error("sem peças"));
      return new Promise<void>((ok) => {
        release = () => {
          order.push(`acaba ${stage.kind}`);
          ok();
        };
      });
    });
    serveDraw(scope, { silk: vi.fn(), disc: vi.fn(), prepare });
    const ask = (stage: Stage) => scope.onmessage?.({ data: { type: "prepare", stage } } as MessageEvent<ToDrawWorker>);
    ask({ kind: "cd-player" });
    ask({ kind: "cd-player" });
    ask({ kind: "vinyl" });
    ask({ kind: "tape", style: "auto", standing: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["começa cd-player"]); // o próximo espera o primeiro acabar
    release();
    await vi.waitFor(() => expect(order.at(-1)).toBe("começa tape"));
    release();
    await vi.waitFor(() => expect(order).toEqual(["começa cd-player", "acaba cd-player", "começa vinyl", "começa tape", "acaba tape"]));
    expect(prepare).toHaveBeenCalledTimes(3);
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
    const ports = () => w.sent.flatMap((s) => (s.msg.type === "connect" ? [s.msg] : []));
    expect(ports().map((m) => m.kind)).toEqual(["silk", "disc"]);
    expect(w.sent[0].transfer).toEqual([ports()[0].port]);
    w.onerror?.({ message: "falhou", preventDefault: vi.fn() } as unknown as ErrorEvent);
    expect(crashes).toEqual(["silk", "disc"]);
    disc.release();
    expect(w.terminate).not.toHaveBeenCalled();
    silk.release();
    expect(w.terminate).toHaveBeenCalled();
    for (const m of ports()) m.port.close();
    client.connect("silk", () => {}).release();
    expect(workers).toHaveLength(2); // um novo depois do encerramento
    const first = workers[1].sent[0].msg;
    if (first.type === "connect") first.port.close();
  });

  it("o pedido de preparo espera o worker existir e vai de novo para um worker refeito", () => {
    const workers: FakeWorker[] = [];
    const client = createDrawClient(
      () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
      () => false,
    );
    client.prepare({ kind: "vinyl" });
    expect(workers).toHaveLength(0); // sem OffscreenCanvas no navegador, não cria worker só para isso
    const silk = client.connect("silk", () => {});
    expect(workers[0].sent.map((s) => s.msg.type)).toEqual(["prepare", "connect"]);
    client.prepare({ kind: "cd-player" });
    expect(workers[0].sent.at(-1)?.msg).toEqual({ type: "prepare", stage: { kind: "cd-player" } });
    silk.release();
    client.connect("silk", () => {}).release();
    expect(workers[1].sent[0].msg).toEqual({ type: "prepare", stage: { kind: "cd-player" } });
    for (const w of workers) for (const s of w.sent) if (s.msg.type === "connect") s.msg.port.close();
  });
});

describe("worker de desenho com o player (computador: a seda fica na página)", () => {
  const track = () => {
    const workers: FakeWorker[] = [];
    const make = () => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    };
    return { workers, make };
  };

  it("o preparo cria o worker quando o navegador deixa, e ele recebe o pedido", () => {
    const { workers, make } = track();
    const client = createDrawClient(make, () => true);
    client.prepare({ kind: "cd-player" });
    expect(workers).toHaveLength(1);
    expect(workers[0].sent.map((s) => s.msg)).toEqual([{ type: "prepare", stage: { kind: "cd-player" } }]);
    client.prepare({ kind: "tape", style: "auto", standing: false });
    expect(workers).toHaveLength(1); // o mesmo worker
    expect(workers[0].sent.at(-1)?.msg).toEqual({ type: "prepare", stage: { kind: "tape", style: "auto", standing: false } });
  });

  it("o player fecha e o worker fica vivo para a próxima abertura; só a seda sozinha o encerra", () => {
    const { workers, make } = track();
    const client = createDrawClient(make, () => true);
    client.connect("disc", () => {}).release();
    expect(workers[0].terminate).not.toHaveBeenCalled();
    client.connect("disc", () => {}).release();
    expect(workers).toHaveLength(1); // a segunda abertura usa o mesmo worker
    const other = createDrawClient(make, () => true);
    other.connect("silk", () => {}).release();
    expect(workers[1].terminate).toHaveBeenCalled();
    for (const w of workers) for (const s of w.sent) if (s.msg.type === "connect") s.msg.port.close();
  });

  it("worker quebrado não fica guardado: o último a se soltar o encerra e o próximo nasce de novo", () => {
    const { workers, make } = track();
    const client = createDrawClient(make, () => true);
    const crashes: string[] = [];
    const disc = client.connect("disc", (e) => crashes.push(e.message));
    workers[0].onerror?.({ message: "falhou", preventDefault: vi.fn() } as unknown as ErrorEvent);
    expect(crashes).toEqual(["falhou"]);
    disc.release();
    expect(workers[0].terminate).toHaveBeenCalled();
    client.connect("disc", () => {}).release();
    expect(workers).toHaveLength(2);
    for (const w of workers) for (const s of w.sent) if (s.msg.type === "connect") s.msg.port.close();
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
    // indo para o worker, o da página fica na tela; o do worker recebe a cena e um flush por vez
    expect(silkView).toContain('if (route !== "worker") renderer?.draw(scene);');
    expect(silkView).toContain('} else if (route === "going" && remote && handover.drew()) handOver(remote);');
    // parada e nada mudando além da seda: o worker marca o compasso (a página não pede quadro da tela)
    expect(silkView).toContain("remote?.pace(scene, pace);");
    expect(silkView).toContain("sent = { base: scene.time, at: performance.now(), ...pace };");
    expect(silkView).toContain('if (route === "worker") frame(performance.now());');
    // a seda volta para a página de onde o worker chegou, e ele para de marcar o compasso
    expect(silkView).toMatch(/const toPage = \(\) => \{\s*\/\/.*\s*if \(sent\) \{\s*clock = Math\.max\(clock, pacedTime\(sent, performance\.now\(\)\)\);[\s\S]*?handover\.cancel\(\);\s*showTwin\(false\);\s*remote\?\.hold\(\);/);
    // o canvas do worker só aparece depois que os quadros dele chegaram (flush, depois do desenho), e
    // só se a página não desenhou outra cena enquanto isso
    expect(silkView).toMatch(/target\.draw\(scene\);\s*void target\.flush\?\.\(\)\.then\(\(\) => \{\s*const ready = handover\.landed\(\);/);
    // as capas vão para os dois desenhos
    expect(silkView).toContain("remote?.setCover(image);");
  });

  it("canvas da seda que perdeu a GPU é trocado por outro; perdas seguidas deixam o fundo no CSS", () => {
    expect(silkView).toContain('canvas.addEventListener("webglcontextlost", onLost);');
    expect(silkView).toContain('canvas.removeEventListener("webglcontextlost", onLost);');
    expect(silkView).toContain("key={`${mode}-${round}`}");
    expect(silkView).toContain("}, [mode, round]);");
    expect(silkView).toContain("if (quickLosses.current >= LOST_GIVE_UP) return fail();");
    // no fundo, o Android tiraria a GPU do novo também: ele nasce quando a tela volta
    expect(silkView).toContain("stopWaiting = whenVisible(() => {");
    // a capa pronta mora na GPU e pode ter se apagado junto: é preparada de novo, ou o fundo voltaria cinza
    expect(silkView).toContain("forgetCovers();");
    expect(silkView).toContain("}, [wantedId, round]);");
    // o canvas do worker só é transferido uma vez: sem um novo, a seda ficaria na página para sempre
    expect(silkView).toContain("<canvas key={`worker-${round}`} ref={twinRef}");
  });

  it("o CD de antes só vai para o worker quando a seda já está lá; um player vai sempre", () => {
    expect(discTs).toContain('!workerSupported(canvas) || !(opts.stage || drawClient.isLive("silk"))');
  });
});
