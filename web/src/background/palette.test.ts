import { describe, expect, it } from "vitest";
import { hexToRgb, rgbToHex } from "./color";
import { CHOICES, ORIGINAL_RGB, PRESETS, resolve, restore, ROLES, select, setCustomColor, type ThemeColors } from "./palette";

const untouched: ThemeColors = { choice: "original", custom: null };

describe("combinações prontas", () => {
  it("são as quatro do pedido, nesta ordem, mais a Personalizada", () => {
    expect(PRESETS.map((p) => p.name)).toEqual(["Original", "Oceano", "Floresta", "Pôr do sol"]);
    expect(CHOICES).toEqual(["original", "ocean", "forest", "sunset", "custom"]);
    expect(ROLES).toEqual(["Base", "Onda", "Transição", "Brilho"]);
  });

  it("têm exatamente as cores aprovadas", () => {
    const table = Object.fromEntries(PRESETS.map((p) => [p.id, { dark: p.hex.dark.join(" "), light: p.hex.light.join(" ") }]));
    expect(table).toEqual({
      original: { dark: "#02030f #0d0f4f #5c268a #ebb338", light: "#bdc4f7 #d9cffc #e8d6f5 #ffe394" },
      ocean: { dark: "#020a12 #06304a #0f6e7a #8fe3d0", light: "#b7d9ee #cdeaf5 #d3f1ec #b9f0dc" },
      forest: { dark: "#030c08 #0b3322 #3f6b2c #e0c35a", light: "#c3dfc9 #d9efd6 #e8f2cf #ffe9a0" },
      sunset: { dark: "#10040c #4a0f33 #a33a3a #ffb35c", light: "#f2c3cf #fbd6d6 #fde3cf #ffdc96" },
    });
  });

  it("a Original usa os números do shader, sem passar por hexadecimal", () => {
    expect(ORIGINAL_RGB.dark).toEqual([
      [0.008, 0.01, 0.06],
      [0.05, 0.06, 0.31],
      [0.36, 0.15, 0.54],
      [0.92, 0.7, 0.22],
    ]);
    expect(ORIGINAL_RGB.light).toEqual([
      [0.74, 0.77, 0.97],
      [0.85, 0.81, 0.99],
      [0.91, 0.84, 0.96],
      [1.0, 0.89, 0.58],
    ]);
  });
});

describe("resolve", () => {
  it("na Original, devolve os números do shader e liga os tons extras", () => {
    const r = resolve(untouched, "dark");
    expect(r.original).toBe(true);
    expect(r.colors).toBe(ORIGINAL_RGB.dark);
    expect(r.hex).toEqual(["#02030f", "#0d0f4f", "#5c268a", "#ebb338"]);
  });

  it("numa combinação pronta, converte o hexadecimal e desliga os tons extras", () => {
    const r = resolve({ choice: "ocean", custom: null }, "light");
    expect(r.original).toBe(false);
    expect(r.hex).toEqual(["#b7d9ee", "#cdeaf5", "#d3f1ec", "#b9f0dc"]);
    expect(r.colors[0]).toEqual(hexToRgb("#b7d9ee"));
  });

  it("na Personalizada, usa as cores da pessoa", () => {
    const r = resolve({ choice: "custom", custom: ["#111111", "#222222", "#333333", "#444444"] }, "dark");
    expect(r.original).toBe(false);
    expect(r.colors.map(rgbToHex)).toEqual(["#111111", "#222222", "#333333", "#444444"]);
  });

  it("Personalizada sem cores guardadas volta para a Original", () => {
    expect(resolve({ choice: "custom", custom: null }, "dark").original).toBe(true);
  });

  it("só a Personalizada com cores guardadas é custom (é a única que avisa sobre a leitura)", () => {
    expect(resolve(untouched, "dark").custom).toBe(false);
    for (const p of PRESETS) {
      expect(resolve({ choice: p.id, custom: null }, "dark").custom).toBe(false);
      expect(resolve({ choice: p.id, custom: ["#111111", "#222222", "#333333", "#444444"] }, "light").custom).toBe(false);
    }
    expect(resolve({ choice: "custom", custom: null }, "dark").custom).toBe(false);
    expect(resolve({ choice: "custom", custom: ["#111111", "#222222", "#333333", "#444444"] }, "dark").custom).toBe(true);
  });
});

describe("select", () => {
  it("na primeira vez, a Personalizada começa com as cores em uso", () => {
    const next = select({ choice: "forest", custom: null }, "dark", "custom");
    expect(next).toEqual({ choice: "custom", custom: ["#030c08", "#0b3322", "#3f6b2c", "#e0c35a"] });
  });

  it("partindo da Original, começa com os códigos próximos dela", () => {
    expect(select(untouched, "light", "custom").custom).toEqual(["#bdc4f7", "#d9cffc", "#e8d6f5", "#ffe394"]);
  });

  it("depois, mostra as cores guardadas, sem trocar pelas que estão em uso", () => {
    const mine = ["#111111", "#222222", "#333333", "#444444"] as const;
    expect(select({ choice: "sunset", custom: mine }, "dark", "custom").custom).toEqual(mine);
  });

  it("escolher uma pronta não apaga as cores próprias", () => {
    const mine = ["#111111", "#222222", "#333333", "#444444"] as const;
    expect(select({ choice: "custom", custom: mine }, "dark", "ocean")).toEqual({ choice: "ocean", custom: mine });
  });
});

describe("setCustomColor", () => {
  const mine = ["#111111", "#222222", "#333333", "#444444"] as const;

  it("muda uma cor sem mexer nas outras três", () => {
    const next = setCustomColor({ choice: "custom", custom: mine }, "dark", 2, "#ABCDEF");
    expect(next).toEqual({ choice: "custom", custom: ["#111111", "#222222", "#abcdef", "#444444"] });
  });

  it("código inválido não muda nada", () => {
    const pref: ThemeColors = { choice: "custom", custom: mine };
    expect(setCustomColor(pref, "dark", 0, "azul")).toBe(pref);
    expect(setCustomColor(pref, "dark", 7, "#000000")).toBe(pref);
  });
});

describe("restore", () => {
  it("volta para a Original e guarda as cores próprias", () => {
    const mine = ["#111111", "#222222", "#333333", "#444444"] as const;
    expect(restore({ choice: "custom", custom: mine })).toEqual({ choice: "original", custom: mine });
  });
});
