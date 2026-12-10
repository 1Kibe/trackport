import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sem DOM nos testes: só o <html> com o atributo de carregamento, que é o que o reveal() mexe.
let root: { dataset: Record<string, string> };

beforeEach(() => {
  root = { dataset: { loading: "" } };
  vi.stubGlobal("document", { documentElement: root });
  vi.resetModules(); // cada teste começa com a interface escondida
});
afterEach(() => vi.unstubAllGlobals());

describe("reveal e onReveal", () => {
  it("quem espera é chamado uma vez, quando a interface aparece", async () => {
    const { onReveal, reveal } = await import("./reveal");
    const fn = vi.fn();
    onReveal(fn);
    expect(fn).not.toHaveBeenCalled();
    reveal();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(root.dataset).not.toHaveProperty("loading");
    reveal();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("depois de aparecer, chama na hora", async () => {
    const { onReveal, reveal } = await import("./reveal");
    reveal();
    const fn = vi.fn();
    onReveal(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("o cancelamento tira da espera", async () => {
    const { onReveal, reveal } = await import("./reveal");
    const fn = vi.fn();
    const stop = onReveal(fn);
    stop();
    reveal();
    expect(fn).not.toHaveBeenCalled();
  });

  it("durante o aviso a interface já conta como visível", async () => {
    const { isRevealed, onReveal, reveal } = await import("./reveal");
    const inner = vi.fn();
    let seen: boolean | null = null;
    onReveal(() => {
      seen = isRevealed();
      onReveal(inner);
    });
    reveal();
    expect(seen).toBe(true);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("o atributo de carregamento só sai no reveal()", async () => {
    const { isRevealed, onReveal, reveal } = await import("./reveal");
    onReveal(() => {});
    expect(isRevealed()).toBe(false);
    expect(root.dataset).toHaveProperty("loading");
    reveal();
    expect(isRevealed()).toBe(true);
  });
});

describe("afterFirstPaint", () => {
  let watchers: { cb: (list: { getEntriesByName: (n: string) => unknown[] }) => void; off: boolean }[];

  beforeEach(() => {
    vi.useFakeTimers();
    watchers = [];
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        w: (typeof watchers)[number];
        constructor(cb: (typeof watchers)[number]["cb"]) {
          this.w = { cb, off: false };
          watchers.push(this.w);
        }
        observe() {}
        disconnect() {
          this.w.off = true;
        }
      },
    );
  });
  afterEach(() => vi.useRealTimers());

  const paint = (name: string) => {
    for (const w of watchers) if (!w.off) w.cb({ getEntriesByName: (n) => (n === name ? [{}] : []) });
  };

  it("chama uma vez, na primeira pintura com conteúdo", async () => {
    const { afterFirstPaint } = await import("./reveal");
    const fn = vi.fn();
    afterFirstPaint(fn);
    paint("first-paint");
    expect(fn).not.toHaveBeenCalled();
    paint("first-contentful-paint");
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(watchers[0].off).toBe(true);
  });

  it("sem aviso do navegador, chama no tempo limite", async () => {
    const { afterFirstPaint } = await import("./reveal");
    const fn = vi.fn();
    afterFirstPaint(fn, 1000);
    vi.advanceTimersByTime(999);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("cancelado, não chama nunca", async () => {
    const { afterFirstPaint } = await import("./reveal");
    const fn = vi.fn();
    const cancel = afterFirstPaint(fn, 1000);
    cancel();
    paint("first-contentful-paint");
    vi.advanceTimersByTime(2000);
    expect(fn).not.toHaveBeenCalled();
  });

  it("sem PerformanceObserver, fica só o tempo limite", async () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const { afterFirstPaint } = await import("./reveal");
    const fn = vi.fn();
    afterFirstPaint(fn, 500);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
