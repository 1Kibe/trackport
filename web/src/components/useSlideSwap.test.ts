import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINI_SLIDE_MS } from "./miniLogic";
import { type SlideSwapOptions, slideValues, startSlide, type SwapPhase } from "./useSlideSwap";

describe("slideValues", () => {
  it("próxima sai para a esquerda e volta pela direita", () => {
    expect(slideValues("next", { out: 280, inFrom: 120, unit: "px" })).toEqual({ exit: "translateX(-280px)", enter: "translateX(120px)" });
  });
  it("anterior sai para a direita e volta pela esquerda", () => {
    expect(slideValues("prev", { out: 280, inFrom: 120, unit: "px" })).toEqual({ exit: "translateX(280px)", enter: "translateX(-120px)" });
  });
  it("em porcentagem, para o CD", () => {
    expect(slideValues("next", { out: 120, inFrom: 120, unit: "%" })).toEqual({ exit: "translateX(-120%)", enter: "translateX(120%)" });
  });
});

// A troca por gesto do CD: ele sai, a música troca com ele fora da tela e ele só volta quando a capa nova já
// está no disco (ou o prazo acaba), para não aparecer com a capa velha e dar a volta de 360° na frente de todos.
describe("troca deslizando", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(extra: Partial<SlideSwapOptions> = {}) {
    const el = { style: { transition: "", transform: "", opacity: "" }, offsetWidth: 100 };
    let options: SlideSwapOptions = { out: 120, inFrom: 120, unit: "%", songId: "a", hold: 300, ...extra };
    const phase = { current: "idle" as SwapPhase };
    const seen: SwapPhase[] = [];
    const go = vi.fn(() => {
      seen.push(phase.current); // a fase que a tela vê ao renderizar a música nova
      options = { ...options, songId: "b" };
    });
    const done = vi.fn();
    const run = startSlide(el, "next", { go, latest: () => options, phase, done });
    return { el, phase, go, done, run, seen, setSong: (id: string) => (options = { ...options, songId: id }) };
  }

  it("troca a música com o elemento fora da tela e volta assim que a capa está pronta", async () => {
    let shown: () => void = () => {};
    const ready = new Promise<void>((r) => (shown = r));
    const t = setup({ ready: () => ready });
    expect(t.el.style.transform).toBe("translateX(-120%)");
    expect(t.el.style.opacity).toBe("0");
    expect(t.phase.current).toBe("out");
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS);
    expect(t.go).toHaveBeenCalledTimes(1);
    expect(t.seen).toEqual(["hidden"]); // a capa nova é pedida com o CD escondido: entra seca
    expect(t.el.style.transform).toBe("translateX(120%)"); // espera do lado de onde volta, invisível
    expect(t.el.style.opacity).toBe("0");
    await vi.advanceTimersByTimeAsync(50);
    expect(t.phase.current).toBe("hidden");
    shown();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.phase.current).toBe("in");
    expect(t.el.style.transform).toBe("");
    expect(t.el.style.opacity).toBe("");
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS);
    expect(t.phase.current).toBe("idle");
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("capa atrasada: volta no prazo, uma vez só", async () => {
    const t = setup({ ready: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS + 299);
    expect(t.phase.current).toBe("hidden");
    await vi.advanceTimersByTimeAsync(1);
    expect(t.phase.current).toBe("in");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("nada a esperar (mesma música, sem capa): volta na hora", async () => {
    const t = setup({ ready: () => undefined });
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS);
    expect(t.phase.current).toBe("in");
  });

  it("arraste novo no meio: conclui a troca uma vez, sem voltar de novo depois", async () => {
    let shown: () => void = () => {};
    const t = setup({ ready: () => new Promise<void>((r) => (shown = r)) });
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS + 50);
    t.run.finish();
    expect(t.phase.current).toBe("idle");
    expect(t.el.style.transform).toBe("");
    shown();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.go).toHaveBeenCalledTimes(1);
    expect(t.phase.current).toBe("idle"); // a capa que chegou depois não refaz a volta
    expect(t.el.style.transform).toBe("");
  });

  it("concluir ainda na saída troca na hora; a música que mudou por fora não pula mais uma", async () => {
    const a = setup();
    a.run.finish();
    expect(a.go).toHaveBeenCalledTimes(1);
    const b = setup();
    b.setSong("outra");
    await vi.advanceTimersByTimeAsync(MINI_SLIDE_MS);
    expect(b.go).not.toHaveBeenCalled();
  });

  it("desmontar cancela sem trocar", async () => {
    const t = setup();
    t.run.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.go).not.toHaveBeenCalled();
    expect(t.el.style.transform).toBe("");
  });
});
