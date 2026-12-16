import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, EQ_BYPASS_AFTER_MS, SUSPEND_AFTER_MS } from "./engine";

// Web Audio e <audio> de mentira: o ambiente dos testes é o Node, sem navegador.
class FakeParam {
  value = 0;
  /** curvas pedidas: [valores, início, duração] */
  curves: [Float32Array, number, number][] = [];
  setValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
  linearRampToValueAtTime() {}
  setValueCurveAtTime(values: Float32Array, start: number, duration: number) {
    this.curves.push([values, start, duration]);
  }
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  type = "";
  fftSize = 0;
  smoothingTimeConstant = 0;
  /** para onde o som sai deste nó */
  outs: FakeNode[] = [];
  constructor(public kind = "") {}
  connect<T>(next: T): T {
    this.outs.push(next as FakeNode);
    return next;
  }
  disconnect() {
    this.outs = [];
  }
}

const contexts: FakeAudioContext[] = [];
/** ordem das chamadas que importam: suspender, retomar e tocar */
const calls: string[] = [];

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = new FakeNode();
  constructor(public options?: unknown) {
    contexts.push(this);
  }
  createBiquadFilter = () => new FakeNode("faixa");
  createDynamicsCompressor = () => new FakeNode("limitador");
  createGain = () => new FakeNode("ganho");
  createAnalyser = () => new FakeNode("analisador");
  sources: FakeNode[] = [];
  createMediaElementSource = () => {
    const n = new FakeNode("musica");
    this.sources.push(n);
    return n;
  };
  /** segura a suspensão em andamento até o teste soltar */
  hold: Promise<void> | null = null;
  async suspend() {
    calls.push("suspend");
    if (this.hold) await this.hold;
    this.state = "suspended";
  }
  async resume() {
    calls.push("resume");
    this.state = "running";
  }
  close = async () => undefined;
}

class FakeAudio {
  preload = "";
  crossOrigin = "";
  volume = 1;
  paused = true;
  currentTime = 0;
  duration = Number.NaN;
  private attrs: Record<string, string> = {};
  private handlers = new Map<string, (() => void)[]>();
  addEventListener(type: string, fn: () => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: () => void) {
    this.handlers.set(type, (this.handlers.get(type) ?? []).filter((f) => f !== fn));
  }
  emit(type: string) {
    for (const fn of this.handlers.get(type) ?? []) fn();
  }
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  removeAttribute(name: string) {
    delete this.attrs[name];
  }
  set src(v: string) {
    this.attrs.src = v;
  }
  loads = 0;
  load() {
    this.loads++;
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }
  async play() {
    calls.push("play");
    this.paused = false;
    this.emit("play");
  }
}

const events = { time() {}, playing() {}, ended() {}, advanced() {}, error() {} };

/** motor com Web Audio tocando "/a" (200 s) e "/b" como a próxima, com crossfade */
async function fading(crossfade: number, asked: string[] = []) {
  const { engine, ctx } = await playing();
  (engine as unknown as { events: object }).events = { ...events, edges: (url: string) => asked.push(url) };
  engine.setCrossfade(crossfade);
  engine.load("/a", null, null, true);
  await Promise.resolve();
  engine.preload("/b", null, null);
  const [a, b] = decksOf(engine);
  a.duration = 200;
  b.duration = 180;
  /** avança a música atual até `t` (um evento de tempo a cada 0,25 s, como o navegador) */
  const at = (t: number) => {
    const from = Number.isFinite(a.currentTime) ? a.currentTime : 0;
    for (let x = Math.max(from, t - 20); x <= t + 1e-9; x += 0.25) {
      a.currentTime = Math.min(x, t);
      a.emit("timeupdate");
    }
  };
  return { engine, ctx, a, b, at };
}

const gainOf = (engine: AudioEngine, i: number) =>
  (engine as unknown as { decks: { gain: { gain: FakeParam } }[] }).decks[i].gain.gain;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  contexts.length = 0;
  calls.length = 0;
});

const decksOf = (engine: AudioEngine) => (engine as unknown as { decks: { el: FakeAudio }[] }).decks.map((d) => d.el);

/** motor com Web Audio, a música tocando */
async function playing() {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("navigator", { userAgent: "Android", platform: "Linux", maxTouchPoints: 5 });
  const engine = new AudioEngine(events);
  engine.load("/api/library/audio/x", null, null, false);
  await engine.play();
  calls.length = 0;
  return { engine, ctx: contexts[0] };
}

describe("motor de áudio", () => {
  it("cria o Web Audio para música: blocos grandes, não o atraso mínimo", async () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("navigator", { userAgent: "Android", platform: "Linux", maxTouchPoints: 5 });
    const engine = new AudioEngine(events);
    engine.load("/api/library/audio/x", null, null, false);
    await engine.play();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].options).toEqual({ latencyHint: "playback" });
  });

  it("duração 0 enquanto o arquivo não diz a dele", () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("navigator", { userAgent: "Android", platform: "Linux", maxTouchPoints: 5 });
    const engine = new AudioEngine(events);
    expect(engine.duration).toBe(0);
  });

  // A saída do Web Audio seguia processando silêncio com a música pausada (~10% de um núcleo no celular).
  it("pausado por um tempo, suspende o Web Audio; o play o retoma antes do som", async () => {
    const { engine, ctx } = await playing();
    engine.pause();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS - 1);
    expect(ctx.state).toBe("running");
    await vi.advanceTimersByTimeAsync(1);
    expect(ctx.state).toBe("suspended");
    await engine.play();
    expect(calls).toEqual(["suspend", "resume", "play"]);
    expect(ctx.state).toBe("running");
  });

  it("pausar e voltar logo não suspende", async () => {
    const { engine, ctx } = await playing();
    engine.pause();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS / 2);
    await engine.play();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS * 2);
    expect(ctx.state).toBe("running");
    expect(calls).not.toContain("suspend");
  });

  it("não suspende com uma música tocando (a outra do crossfade pausou)", async () => {
    const { engine, ctx } = await playing();
    // o <audio> da música que saiu do crossfade pausa; o atual continua tocando
    decksOf(engine)[1].emit("pause");
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS * 2);
    expect(ctx.state).toBe("running");
    expect(calls).not.toContain("suspend");
  });

  it("play durante a suspensão espera ela acabar e retoma", async () => {
    const { engine, ctx } = await playing();
    let release = () => {};
    ctx.hold = new Promise<void>((r) => (release = r));
    engine.pause();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS);
    expect(calls).toEqual(["suspend"]);
    const p = engine.play();
    release();
    await p;
    expect(calls).toEqual(["suspend", "resume", "play"]);
    expect(ctx.state).toBe("running");
  });

  it("som que começa fora do play (troca de música, controles do sistema) também retoma", async () => {
    const { engine, ctx } = await playing();
    engine.pause();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS);
    expect(ctx.state).toBe("suspended");
    // o elemento volta a tocar sem passar pelo play() do motor
    await decksOf(engine)[0].play();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe("running");
  });

  // O botão tocar ficava parado até o Web Audio voltar da suspensão: o ícone só trocava com o evento "play".
  it("o botão tocar avisa que está tocando no toque, antes de o Web Audio voltar", async () => {
    const { engine, ctx } = await playing();
    const seen = vi.spyOn(events, "playing");
    let release = () => {};
    ctx.hold = new Promise<void>((r) => (release = r));
    engine.pause();
    await vi.advanceTimersByTimeAsync(SUSPEND_AFTER_MS);
    seen.mockClear();
    engine.toggle();
    expect(seen).toHaveBeenCalledWith(true);
    expect(calls).not.toContain("play");
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["suspend", "resume", "play"]);
    seen.mockRestore();
  });

  it("pausar pelo botão avisa na hora", async () => {
    const { engine } = await playing();
    const seen = vi.spyOn(events, "playing");
    engine.toggle();
    expect(seen).toHaveBeenLastCalledWith(false);
    expect(decksOf(engine)[0].paused).toBe(true);
    seen.mockRestore();
  });

  it("sem música carregada, o botão tocar não finge que toca", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("navigator", { userAgent: "Android", platform: "Linux", maxTouchPoints: 5 });
    const seen = vi.spyOn(events, "playing");
    const engine = new AudioEngine(events);
    engine.toggle();
    expect(seen).not.toHaveBeenCalledWith(true);
    seen.mockRestore();
  });

  describe("equalizador plano", () => {
    /** para onde vai o som das músicas depois do ganho de cada uma (a entrada do equalizador) */
    const eqTarget = (ctx: FakeAudioContext) => {
      const [a, b] = ctx.sources.map((s) => s.outs[0].outs[0]);
      expect(a).toBe(b); // as duas músicas entram no mesmo lugar
      expect(a.outs).toHaveLength(1);
      return a.outs[0].kind;
    };

    it("plano: o som pula as 6 faixas e vai direto ao limitador", async () => {
      const { ctx } = await playing();
      expect(eqTarget(ctx)).toBe("limitador");
    });

    it("mexer numa faixa põe as faixas no caminho na hora", async () => {
      const { engine, ctx } = await playing();
      engine.setEq([0, 0, 3, 0, 0, 0]);
      expect(eqTarget(ctx)).toBe("faixa");
    });

    it("voltar ao plano tira as faixas só depois da rampa", async () => {
      const { engine, ctx } = await playing();
      engine.setEq([0, 0, 3, 0, 0, 0]);
      engine.setEq([0, 0, 0, 0, 0, 0]);
      vi.advanceTimersByTime(EQ_BYPASS_AFTER_MS - 1);
      expect(eqTarget(ctx)).toBe("faixa");
      vi.advanceTimersByTime(1);
      expect(eqTarget(ctx)).toBe("limitador");
    });

    it("sair do plano durante a espera cancela a saída das faixas", async () => {
      const { engine, ctx } = await playing();
      engine.setEq([0, 0, 3, 0, 0, 0]);
      engine.setEq([0, 0, 0, 0, 0, 0]);
      engine.setEq([-2, 0, 0, 0, 0, 0]);
      vi.advanceTimersByTime(EQ_BYPASS_AFTER_MS * 2);
      expect(eqTarget(ctx)).toBe("faixa");
    });

    it("equalizador já ajustado antes do primeiro play começa com as faixas", async () => {
      vi.useFakeTimers();
      vi.stubGlobal("window", globalThis);
      vi.stubGlobal("AudioContext", FakeAudioContext);
      vi.stubGlobal("Audio", FakeAudio);
      vi.stubGlobal("navigator", { userAgent: "Android", platform: "Linux", maxTouchPoints: 5 });
      const engine = new AudioEngine(events);
      engine.setEq([4, 0, 0, 0, 0, -1]);
      engine.load("/api/library/audio/x", null, null, false);
      await engine.play();
      expect(eqTarget(contexts[0])).toBe("faixa");
    });
  });

  describe("crossfade", () => {
    // Os MP3 baixados têm de 3 a 6 s mudos depois do som; contado do fim do arquivo, o crossfade só misturava silêncio.
    it("começa antes do fim do SOM, não do fim do arquivo", async () => {
      const { engine, a, b, at } = await fading(5);
      engine.setEdges("/a", { head: 0, tail: 6 });
      at(188.5); // faltam 11,5 s de arquivo e 5,5 s de som
      expect(b.paused).toBe(true);
      at(189.25); // faltam 4,75 s de som
      expect(b.paused).toBe(false);
      expect(a.paused).toBe(false); // as duas juntas durante a troca
    });

    it("a próxima entra onde o som dela começa", async () => {
      const { engine, b, at } = await fading(5);
      engine.setEdges("/a", { head: 0, tail: 6 });
      engine.setEdges("/b", { head: 0.7, tail: 0 });
      at(189.25);
      expect(b.currentTime).toBe(0.7);
    });

    it("sem medição, conta do fim do arquivo (como antes)", async () => {
      const { b, at } = await fading(5);
      at(194.5);
      expect(b.paused).toBe(true);
      at(195.25);
      expect(b.paused).toBe(false);
      expect(b.currentTime).toBe(0);
    });

    it("medição sem sentido é ignorada", async () => {
      const { engine, b, at } = await fading(5);
      engine.setEdges("/a", { head: 0, tail: 400 });
      engine.setEdges("/b", { head: 90, tail: 0 });
      at(194.5);
      expect(b.paused).toBe(true);
      at(195.25);
      expect(b.paused).toBe(false);
      expect(b.currentTime).toBe(0);
    });

    it("volume de potência constante: a troca não afunda no meio", async () => {
      const { engine, at } = await fading(5);
      engine.setEdges("/a", { head: 0, tail: 6 });
      at(189.25);
      const [out] = gainOf(engine, 0).curves;
      const [inn] = gainOf(engine, 1).curves;
      expect(out[2]).toBeCloseTo(5, 5); // começou em 189 s: faltavam 5 s de som
      expect(inn[2]).toBeCloseTo(5, 5);
      expect(out[0][0]).toBeCloseTo(1);
      expect(out[0][out[0].length - 1]).toBeCloseTo(0);
      expect(inn[0][0]).toBeCloseTo(0);
      expect(inn[0][inn[0].length - 1]).toBeCloseTo(1);
      for (let i = 0; i < out[0].length; i++) expect(out[0][i] ** 2 + inn[0][i] ** 2).toBeCloseTo(1, 5);
    });

    it("carrega a próxima a tempo de a troca começar cedo", async () => {
      const { engine, b, at } = await fading(12);
      engine.setEdges("/a", { head: 0, tail: 6 });
      at(171); // faltam 29 s de arquivo e 23 s de som: a troca começa em 11 s
      expect(b.loads).toBe(0);
      at(172.5); // a troca começa em 9,5 s
      expect(b.loads).toBe(1);
    });

    it("pular no meio da troca corta a que saía na hora, e o fim velho da troca não mexe em nada", async () => {
      const playing: boolean[] = [];
      const { engine, a, b, at } = await fading(5);
      (engine as unknown as { events: object }).events = { ...events, playing: (p: boolean) => playing.push(p) };
      engine.setEdges("/a", { head: 0, tail: 6 });
      at(189.25);
      expect(a.paused).toBe(false);
      engine.load("/c", null, null, true); // a pessoa escolheu outra música
      await Promise.resolve();
      expect(a.paused).toBe(true);
      expect(b.paused).toBe(false); // "/c" toca no <audio> que estava entrando
      engine.preload("/d", null, null);
      await vi.advanceTimersByTimeAsync(6000);
      expect(b.paused).toBe(false);
      expect(playing).not.toContain(false);
      // a próxima troca ainda acontece: o fim da troca velha não a atrapalhou
      b.duration = 100;
      b.currentTime = 96;
      b.emit("timeupdate");
      expect(a.paused).toBe(false);
    });

    // A próxima pedida no meio da troca ficava de fora: o <audio> que saía continuava com a música que acabou
    // de tocar, e a troca seguinte voltava a tocar ela por alguns segundos antes de cortar para a certa.
    it("a próxima pedida durante a troca entra quando a troca acaba (a que saiu não volta)", async () => {
      const { engine, a, b, at } = await fading(5);
      at(195.25); // começa a troca: a /b entra
      expect(b.paused).toBe(false);
      engine.load("/b", null, null, true); // o app passa para a música que entrou (já tocando)
      engine.preload("/c", null, null); // e pede a próxima, ainda no meio da troca
      expect(a.getAttribute("src")).toBe("/a"); // a que sai continua até o fim da troca
      await vi.advanceTimersByTimeAsync(6000);
      expect(a.paused).toBe(true);
      expect(a.getAttribute("src")).toBe("/c");
      // fim da /b: a troca leva para a /c
      b.duration = 100;
      for (let t = 80; t <= 96; t += 0.25) {
        b.currentTime = t;
        b.emit("timeupdate");
      }
      expect(a.paused).toBe(false);
      expect(a.getAttribute("src")).toBe("/c");
    });

    describe("pedir a medição", () => {
      it("trocar 4 músicas em 3 s não pede nada", async () => {
        const asked: string[] = [];
        const { engine, a } = await fading(5, asked);
        for (const url of ["/c", "/d", "/e", "/f"]) {
          engine.load(url, null, null, true);
          await Promise.resolve();
          for (let t = 0; t <= 0.75; t += 0.25) {
            a.currentTime = t;
            a.emit("timeupdate");
            decksOf(engine)[1].currentTime = t;
            decksOf(engine)[1].emit("timeupdate");
          }
        }
        expect(asked).toEqual([]);
      });

      it("pede a atual e a próxima uma vez, perto do fim e depois de 8 s tocando", async () => {
        const asked: string[] = [];
        const { at } = await fading(5, asked);
        at(120); // faltam 80 s: ainda não
        expect(asked).toEqual([]);
        at(140); // faltam 60 s (+5 do crossfade) e tocou mais de 8 s
        expect(asked).toEqual(["/a", "/b"]);
        at(150);
        expect(asked).toEqual(["/a", "/b"]);
      });

      it("pular para perto do fim espera 8 s tocando antes de pedir", async () => {
        const asked: string[] = [];
        const { a } = await fading(5, asked);
        a.currentTime = 170;
        a.emit("timeupdate");
        for (let t = 170; t < 177.9; t += 0.25) {
          a.currentTime = t;
          a.emit("timeupdate");
        }
        expect(asked).toEqual([]);
        for (let t = 178; t < 178.6; t += 0.25) {
          a.currentTime = t;
          a.emit("timeupdate");
        }
        expect(asked).toEqual(["/a", "/b"]);
      });

      it("sem crossfade não pede nada", async () => {
        const asked: string[] = [];
        const { at } = await fading(0, asked);
        at(199);
        expect(asked).toEqual([]);
      });
    });
  });
});
