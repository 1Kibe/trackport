import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, EQ_BYPASS_AFTER_MS, SUSPEND_AFTER_MS } from "./engine";

// Web Audio e <audio> de mentira: o ambiente dos testes é o Node, sem navegador.
class FakeParam {
  value = 0;
  setValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
  linearRampToValueAtTime() {}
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
  load() {}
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
});
