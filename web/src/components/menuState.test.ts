import { describe, expect, it } from "vitest";
import { focusTarget, parseMode, readMode, SIDE_MODE_KEY, showAgain, toggleCompact, writeMode } from "./menuState";

describe("menu lateral: estados", () => {
  it("valor desconhecido ou ausente vira completo", () => {
    expect(parseMode(null)).toBe("full");
    expect(parseMode("lixo")).toBe("full");
    expect(parseMode("compact")).toBe("compact");
    expect(parseMode("hidden")).toBe("hidden");
  });

  it("recolher alterna entre completo e compacto", () => {
    expect(toggleCompact("full")).toBe("compact");
    expect(toggleCompact("compact")).toBe("full");
    expect(toggleCompact("hidden")).toBe("full");
  });

  it("mostrar de novo volta ao último estado à vista", () => {
    expect(showAgain("compact")).toBe("compact");
    expect(showAgain("full")).toBe("full");
    expect(showAgain("hidden")).toBe("full");
  });

  it("o foco vai ao botão certo", () => {
    expect(focusTarget("full", "hidden")).toBe("show");
    expect(focusTarget("compact", "hidden")).toBe("show");
    expect(focusTarget("hidden", "full")).toBe("toggle");
    expect(focusTarget("full", "compact")).toBeNull();
  });
});

describe("menu lateral: armazenamento", () => {
  it("guarda e lê o estado", () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    writeMode("compact", store);
    expect(data.get(SIDE_MODE_KEY)).toBe("compact");
    expect(readMode(store)).toBe("compact");
  });

  it("com o armazenamento bloqueado, nada quebra", () => {
    const boom = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(readMode(boom)).toBe("full");
    expect(() => writeMode("hidden", boom)).not.toThrow();
    expect(readMode(null)).toBe("full");
  });
});
