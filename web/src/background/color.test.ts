import { describe, expect, it } from "vitest";
import { contrast, hexDraftError, hexToRgb, luminance, normalizeHex, rgbToHex } from "./color";

describe("normalizeHex", () => {
  it("aceita só #rrggbb e devolve em minúsculas", () => {
    expect(normalizeHex("#0A1b2C")).toBe("#0a1b2c");
    expect(normalizeHex("  #ffffff ")).toBe("#ffffff");
  });

  it("recusa qualquer outro formato", () => {
    for (const bad of ["ffffff", "#fff", "#ffffff00", "#gggggg", "red", "", "#12345", "rgb(0,0,0)", null, undefined, 12, ["#ffffff"]]) {
      expect(normalizeHex(bad)).toBeNull();
    }
  });
});

describe("conversão de cores", () => {
  it("converte hexadecimal para números de 0 a 1", () => {
    expect(hexToRgb("#000000")).toEqual([0, 0, 0]);
    expect(hexToRgb("#ff8000")).toEqual([1, 128 / 255, 0]);
  });

  it("volta para hexadecimal, arredondando e limitando ao intervalo", () => {
    expect(rgbToHex([1, 128 / 255, 0])).toBe("#ff8000");
    expect(rgbToHex([-0.5, 1.5, 0.5])).toBe("#00ff80");
  });
});

describe("contraste (WCAG 2)", () => {
  it("preto e branco dão 21:1, em qualquer ordem", () => {
    expect(contrast([0, 0, 0], [1, 1, 1])).toBeCloseTo(21, 5);
    expect(contrast([1, 1, 1], [0, 0, 0])).toBeCloseTo(21, 5);
  });

  it("uma cor com ela mesma dá 1:1", () => {
    expect(contrast([0.3, 0.4, 0.5], [0.3, 0.4, 0.5])).toBeCloseTo(1, 5);
  });

  it("confere um par conhecido: #767676 sobre branco passa raspando em 4,5:1", () => {
    expect(contrast(hexToRgb("#767676"), [1, 1, 1])).toBeCloseTo(4.54, 2);
    expect(luminance([1, 1, 1])).toBeCloseTo(1, 5);
  });
});

describe("hexDraftError (código digitado)", () => {
  it("não reclama enquanto o que foi digitado ainda pode virar um código", () => {
    for (const draft of ["", "#", "#1", "#1a2", "#1a2b3", "#1a2b3c", "#1A2B3C"]) {
      expect(hexDraftError(draft, false)).toBeNull();
    }
  });

  it("avisa na hora quando já não tem como virar um código", () => {
    for (const draft of ["1a2b3c", "#xyz", "#1a2b3c4", "azul"]) {
      expect(hexDraftError(draft, false)).toContain("#rrggbb");
    }
  });

  it("ao sair do campo, código incompleto também é erro", () => {
    for (const draft of ["", "#", "#1a2b3"]) {
      expect(hexDraftError(draft, true)).toContain("#rrggbb");
    }
    expect(hexDraftError("#1a2b3c", true)).toBeNull();
  });
});
