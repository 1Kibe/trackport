import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine } from "./engine";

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
  connect<T>(next: T): T {
    return next;
  }
}

const contexts: { options?: unknown }[] = [];

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = new FakeNode();
  constructor(public options?: unknown) {
    contexts.push(this);
  }
  createBiquadFilter = () => new FakeNode();
  createDynamicsCompressor = () => new FakeNode();
  createGain = () => new FakeNode();
  createAnalyser = () => new FakeNode();
  createMediaElementSource = () => new FakeNode();
  resume = async () => undefined;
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
  addEventListener() {}
  removeEventListener() {}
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
  pause() {}
  async play() {
    this.paused = false;
  }
}

const events = { time() {}, playing() {}, ended() {}, advanced() {}, error() {} };

afterEach(() => {
  vi.unstubAllGlobals();
  contexts.length = 0;
});

describe("motor de áudio", () => {
  it("cria o Web Audio para música: blocos grandes, não o atraso mínimo", async () => {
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
});
