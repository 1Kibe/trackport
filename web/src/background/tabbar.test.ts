import { describe, expect, it } from "vitest";
import { contrast, hexToRgb, luminance, type Rgb } from "./color";
import { BAR_ALPHA, BAR_TINT_LUMINANCE, barTint, type Four, PRESETS, resolve, type ThemeColors } from "./palette";
import { createBackgroundStore, type RootLike } from "./store";

// O Vitest entrega CSS vazio até com `?raw`, e o projeto não tem os tipos do Node: o arquivo é lido
// por um import dinâmico do módulo `node:fs`.
const { readFileSync } = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as {
  readFileSync(path: URL, encoding: "utf8"): string;
};
const css = readFileSync(new URL("./background.css", import.meta.url), "utf8");

// A barra de baixo (a .mobile-dock do celular) tem o vidro de CSS por baixo do painel do shader: no escuro ela
// pintava sempre o azul da Original por cima da seda e não acompanhava a combinação escolhida.
// No claro o vidro é branco e já acompanha. Aqui: a tinta do escuro sai da cor Onda, com a claridade
// do azul de sempre, e a Original não ganha nada.

const NAVY: Rgb = hexToRgb("#0a0c22"); // --glass do tema escuro, em styles.css
const MUTED: Rgb = hexToRgb("#cac7d7"); // --muted do tema escuro: o texto das abas
const custom = (...codes: Four<string>): ThemeColors => ({ choice: "custom", custom: codes });
const dark = (pref: ThemeColors) => resolve(pref, "dark").colors;

/** O que o olho vê: a tinta com o fundo da seda borrado passando por baixo (mistura em sRGB, como o CSS). */
function onBar(tint: Rgb, backdrop: Rgb): Rgb {
  return [0, 1, 2].map((k) => tint[k] * BAR_ALPHA + backdrop[k] * (1 - BAR_ALPHA)) as unknown as Rgb;
}

describe("tinta da barra de baixo no tema escuro", () => {
  it("cada combinação pronta dá à barra o matiz da sua Onda", () => {
    const dominant = (rgb: Rgb) => rgb.indexOf(Math.max(...rgb));
    const byId = Object.fromEntries(PRESETS.map((p) => [p.id, barTint(dark({ choice: p.id, custom: null }))]));
    expect(dominant(byId.forest)).toBe(1); // verde
    expect(dominant(byId.ocean)).toBe(2); // azul-petróleo
    expect(dominant(byId.sunset)).toBe(0); // vinho
    expect(byId.forest).not.toEqual(byId.ocean);
  });

  it("nunca fica mais clara que a tinta azul de sempre, nem com cores claras na Personalizada", () => {
    expect(BAR_TINT_LUMINANCE).toBeCloseTo(luminance(NAVY), 6);
    const palettes = [
      ...PRESETS.map((p) => dark({ choice: p.id, custom: null })),
      dark(custom("#fff1a8", "#ffd24a", "#ff9e4a", "#ffffff")), // clara
      dark(custom("#ffffff", "#ffffff", "#ffffff", "#ffffff")), // branco puro
      dark(custom("#1a0030", "#3b0a6b", "#7a1fa2", "#ff4fd8")), // escura
      dark(custom("#000000", "#000000", "#000000", "#000000")), // preto puro
    ];
    for (const colors of palettes) {
      expect(luminance(barTint(colors))).toBeLessThanOrEqual(BAR_TINT_LUMINANCE + 1e-9);
    }
  });

  it("a leitura das abas não piora: o contraste do texto sobre a barra fica igual ao de hoje", () => {
    const backdrops: Rgb[] = [[0.1, 0.1, 0.1], [0.4, 0.4, 0.4], [0.7, 0.7, 0.7], [0.92, 0.7, 0.22], hexToRgb("#e0c35a"), [1, 1, 1]];
    const palettes = [
      ...PRESETS.map((p) => dark({ choice: p.id, custom: null })),
      dark(custom("#fff1a8", "#ffd24a", "#ff9e4a", "#ffffff")),
      dark(custom("#1a0030", "#3b0a6b", "#7a1fa2", "#ff4fd8")),
    ];
    for (const colors of palettes) {
      for (const backdrop of backdrops) {
        const today = contrast(MUTED, onBar(NAVY, backdrop));
        const now = contrast(MUTED, onBar(barTint(colors), backdrop));
        expect(now).toBeGreaterThanOrEqual(today * 0.95);
      }
    }
  });
});

function fakeRoot() {
  const vars = new Map<string, string>();
  const dataset: Record<string, string | undefined> = {};
  const root: RootLike = {
    dataset,
    style: {
      setProperty: (k: string, v: string) => void vars.set(k, v),
      removeProperty: (k: string) => {
        vars.delete(k);
        return "";
      },
    },
  };
  return { root, vars, dataset };
}

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("a barra no <html>", () => {
  it("fora da Original, o tema escuro recebe --bar-dark; a Original não ganha nada", () => {
    const original = fakeRoot();
    createBackgroundStore(memory()).bind(original.root);
    expect(original.vars.has("--bar-dark")).toBe(false);

    const forest = fakeRoot();
    createBackgroundStore(memory({ "trackport-bg-choice-dark": "forest" })).bind(forest.root);
    expect(forest.vars.get("--bar-dark")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("acompanha a troca de combinação e some ao restaurar", () => {
    const { root, vars } = fakeRoot();
    const s = createBackgroundStore(memory());
    s.bind(root);
    s.select("dark", "forest");
    const forest = vars.get("--bar-dark");
    s.select("dark", "sunset");
    expect(vars.get("--bar-dark")).not.toBe(forest);
    s.restore("dark");
    expect(vars.has("--bar-dark")).toBe(false);
  });

  it("o tema claro não mexe na tinta do escuro", () => {
    const { root, vars } = fakeRoot();
    const s = createBackgroundStore(memory());
    s.bind(root);
    s.select("light", "ocean");
    expect(vars.has("--bar-dark")).toBe(false);
  });

  it("Personalizada clara também fica escura na barra", () => {
    const { root, vars } = fakeRoot();
    createBackgroundStore(
      memory({
        "trackport-bg-choice-dark": "custom",
        "trackport-bg-custom-dark": '["#fff1a8","#ffd24a","#ff9e4a","#ffffff"]',
      }),
    ).bind(root);
    expect(luminance(hexToRgb(vars.get("--bar-dark") ?? "#ffffff"))).toBeLessThanOrEqual(BAR_TINT_LUMINANCE + 0.0005);
  });
});

describe("regra de CSS da barra", () => {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, ""); // sem comentários
  // um bloco `seletor { ... }` do background.css
  const block = (selector: RegExp) => code.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

  it("só vale no tema escuro, fora da Original, e só na .mobile-dock", () => {
    const body = block(/:root\[data-theme="dark"\]\[data-bg-dark\]\s+\.mobile-dock/);
    expect(body).toContain("var(--bar-dark");
    expect(body).toContain("background");
  });

  it("usa a mesma opacidade do vidro de sempre (66%)", () => {
    expect(BAR_ALPHA).toBe(0.66);
    expect(block(/:root\[data-theme="dark"\]\[data-bg-dark\]\s+\.mobile-dock/)).toContain("66%");
  });

  it("não troca o vidro de nada além da barra", () => {
    const rules = [...code.matchAll(/([^{}]+)\{[^}]*var\(--bar-dark/g)].map((m) => m[1].trim());
    expect(rules).toEqual([':root[data-theme="dark"][data-bg-dark] .mobile-dock']);
  });
});
