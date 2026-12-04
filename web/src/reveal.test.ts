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
