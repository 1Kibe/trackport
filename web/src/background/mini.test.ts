import { describe, expect, it } from "vitest";
import { hexToRgb, luminance, rgbToHex } from "./color";
import { type Four, miniGradient, MINI_TODAY, miniVeil, PRESETS, resolve, type ThemeColors } from "./palette";
import { createBackgroundStore, type RootLike } from "./store";

// O Vitest entrega CSS vazio até com `?raw`, e o projeto não tem os tipos do Node: o arquivo é lido
// por um import dinâmico do módulo `node:fs`.
const { readFileSync } = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as {
  readFileSync(path: URL, encoding: "utf8"): string;
};
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

// O mini player tinha um degradê fixo (azul-marinho no escuro, lilás no claro) que destoava do
// fundo novo. Agora ele usa as cores da escolha ativa, cada parada no papel de hoje: no escuro,
// Transição (canto de cima), Onda (meio) e Base (fim); no claro, branco, Transição e Onda. Na Original
// nada é gravado no <html>, e o CSS usa os mesmos valores de sempre.

const custom = (...codes: Four<string>): ThemeColors => ({ choice: "custom", custom: codes });
const dark = (pref: ThemeColors) => resolve(pref, "dark").colors;
const light = (pref: ThemeColors) => resolve(pref, "light").colors;
const lum = (code: string) => luminance(hexToRgb(code));
const EPS = 1e-6;

describe("degradê do mini player", () => {
  it("os valores de hoje são os do CSS de antes", () => {
    expect(MINI_TODAY.dark).toEqual(["#2a2470", "#0b0d2a", "#05061a"]);
    expect(MINI_TODAY.light).toEqual(["#ffffff", "#e2dcf5", "#d6cdf0"]);
  });

  describe("no tema escuro", () => {
    it("nenhuma parada fica mais clara que a de hoje, para o texto ler como sempre", () => {
      const caps = MINI_TODAY.dark.map(lum);
      const palettes = [
        ...PRESETS.map((p) => dark({ choice: p.id, custom: null })),
        dark(custom("#ffffff", "#ffffff", "#ffffff", "#ffffff")),
        dark(custom("#fff1a8", "#ffd24a", "#ff9e4a", "#ffffff")),
      ];
      for (const colors of palettes) {
        miniGradient(colors, "dark").forEach((stop, i) => expect(luminance(stop)).toBeLessThanOrEqual(caps[i] + EPS));
      }
    });

    it("usa Transição, Onda e Base, nesta ordem, sem mudar o matiz", () => {
      const colors = dark({ choice: "sunset", custom: null });
      const [start, mid, end] = miniGradient(colors, "dark");
      // o matiz fica (o canal dominante é o mesmo da cor de origem)
      const dominant = (rgb: readonly number[]) => rgb.indexOf(Math.max(...rgb));
      expect(dominant(start)).toBe(dominant(colors[2]));
      expect(dominant(mid)).toBe(dominant(colors[1]));
      expect(dominant(end)).toBe(dominant(colors[0]));
      // e cada uma sai da sua cor: o Brilho não entra
      const withOtherGlow = dark(custom("#10040c", "#4a0f33", "#a33a3a", "#00ff00"));
      expect(miniGradient(withOtherGlow, "dark")).toEqual([start, mid, end]);
    });

    it("não clareia o que já é mais escuro que a parada de hoje", () => {
      const [start, mid, end] = miniGradient(dark(custom("#000000", "#000000", "#000000", "#ffffff")), "dark");
      for (const stop of [start, mid, end]) expect(rgbToHex(stop)).toBe("#000000");
    });

    it("cada combinação pronta dá um degradê próprio", () => {
      const grads = PRESETS.map((p) => miniGradient(dark({ choice: p.id, custom: null }), "dark").map(rgbToHex).join(" "));
      expect(new Set(grads).size).toBe(PRESETS.length);
    });
  });

  describe("no tema claro", () => {
    it("começa no branco de sempre e segue com Transição e Onda", () => {
      const colors = light({ choice: "ocean", custom: null });
      const [start, mid, end] = miniGradient(colors, "light");
      expect(rgbToHex(start)).toBe("#ffffff");
      expect(rgbToHex(mid)).toBe(rgbToHex(colors[2]));
      expect(rgbToHex(end)).toBe(rgbToHex(colors[1]));
    });

    it("nenhuma parada fica mais escura que a de hoje, para o texto escuro ler como sempre", () => {
      const floors = MINI_TODAY.light.map(lum);
      const palettes = [
        ...PRESETS.map((p) => light({ choice: p.id, custom: null })),
        light(custom("#000000", "#000000", "#000000", "#000000")),
        light(custom("#202020", "#404040", "#606060", "#808080")),
      ];
      for (const colors of palettes) {
        miniGradient(colors, "light").forEach((stop, i) => expect(luminance(stop)).toBeGreaterThanOrEqual(floors[i] - 1e-3));
      }
    });

    it("não escurece nada nas combinações prontas do claro (a Original usa o CSS de sempre, não estas contas)", () => {
      for (const p of PRESETS.filter((preset) => preset.id !== "original")) {
        const colors = light({ choice: p.id, custom: null });
        const [, mid, end] = miniGradient(colors, "light");
        expect(rgbToHex(mid)).toBe(rgbToHex(colors[2]));
        expect(rgbToHex(end)).toBe(rgbToHex(colors[1]));
      }
    });
  });
});

// No app do Windows o mini player é a própria janela, com um véu escuro por cima do fundo (nos dois
// temas, como sempre). O véu usa o canto de cima e o fim do degradê escuro; no tema claro ele continua
// escuro, mas com o matiz da escolha do tema claro (e não a do escuro).
describe("véu do mini player do app", () => {
  it("é o canto de cima e o fim do degradê escuro", () => {
    const colors = dark({ choice: "forest", custom: null });
    const [top, , end] = miniGradient(colors, "dark");
    expect(miniVeil(colors)).toEqual([top, end]);
  });

  it("no claro, fica escuro como o de hoje (nunca mais claro que as paradas escuras de hoje)", () => {
    const caps = [lum(MINI_TODAY.dark[0]), lum(MINI_TODAY.dark[2])];
    for (const p of PRESETS) {
      miniVeil(light({ choice: p.id, custom: null })).forEach((stop, i) => expect(luminance(stop)).toBeLessThanOrEqual(caps[i] + EPS));
    }
    for (const stop of miniVeil(light(custom("#ffffff", "#ffffff", "#ffffff", "#ffffff")))) {
      expect(luminance(stop)).toBeLessThanOrEqual(caps[0] + EPS);
    }
  });

  it("no claro, segue o matiz da escolha do tema claro", () => {
    const [top] = miniVeil(light({ choice: "sunset", custom: null }));
    // Pôr do sol claro: a Transição é um pêssego (vermelho dominante, azul abaixo do verde)
    expect(top[0]).toBeGreaterThan(top[2]);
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

const miniVars = (vars: Map<string, string>) => [...vars.keys()].filter((k) => k.startsWith("--mini-")).sort();
const stops = (vars: Map<string, string>, theme: "dark" | "light") => [0, 1, 2].map((i) => vars.get(`--mini-${theme}-${i}`));

describe("o mini player no <html>", () => {
  it("na Original não deixa nada: vale o CSS de sempre", () => {
    const { root, vars } = fakeRoot();
    createBackgroundStore(memory()).bind(root);
    expect(miniVars(vars)).toEqual([]);
  });

  it("fora da Original, o tema recebe as 3 paradas; o outro tema não ganha nada", () => {
    const { root, vars } = fakeRoot();
    createBackgroundStore(memory({ "trackport-bg-choice-dark": "ocean" })).bind(root);
    expect(miniVars(vars)).toEqual(["--mini-dark-0", "--mini-dark-1", "--mini-dark-2"]);
    expect(stops(vars, "dark")).toEqual(miniGradient(dark({ choice: "ocean", custom: null }), "dark").map(rgbToHex));
  });

  it("os dois temas, cada um com as suas (o claro também guarda o véu, com as cores do tema claro)", () => {
    const { root, vars } = fakeRoot();
    createBackgroundStore(memory({ "trackport-bg-choice-dark": "forest", "trackport-bg-choice-light": "sunset" })).bind(root);
    expect(miniVars(vars)).toEqual([
      "--mini-dark-0",
      "--mini-dark-1",
      "--mini-dark-2",
      "--mini-light-0",
      "--mini-light-1",
      "--mini-light-2",
      "--mini-veil-light-0",
      "--mini-veil-light-1",
    ]);
    expect(stops(vars, "light")).toEqual(miniGradient(light({ choice: "sunset", custom: null }), "light").map(rgbToHex));
    expect([vars.get("--mini-veil-light-0"), vars.get("--mini-veil-light-1")]).toEqual(
      miniVeil(light({ choice: "sunset", custom: null })).map(rgbToHex),
    );
    for (const v of vars.values()) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("o véu do claro não usa a escolha do escuro (e vice-versa)", () => {
    const { root, vars } = fakeRoot();
    const s = createBackgroundStore(memory({ "trackport-bg-choice-dark": "ocean" }));
    s.bind(root);
    expect(vars.has("--mini-veil-light-0")).toBe(false); // claro na Original: o véu de sempre
    s.select("light", "sunset");
    const sunsetVeil = vars.get("--mini-veil-light-0");
    s.select("dark", "forest");
    expect(vars.get("--mini-veil-light-0")).toBe(sunsetVeil);
    s.restore("light");
    expect(vars.has("--mini-veil-light-0")).toBe(false);
    expect(vars.has("--mini-veil-light-1")).toBe(false);
  });

  it("acompanha a troca de combinação, a Personalizada e o Restaurar", () => {
    const { root, vars } = fakeRoot();
    const s = createBackgroundStore(memory());
    s.bind(root);
    s.select("dark", "forest");
    const forest = stops(vars, "dark");
    s.select("dark", "sunset");
    expect(stops(vars, "dark")).not.toEqual(forest);
    s.setColor("dark", 2, "#112233"); // a Transição é o canto de cima
    expect(vars.get("--mini-dark-0")).toBe(rgbToHex(miniGradient(dark({ choice: "custom", custom: ["#10040c", "#4a0f33", "#112233", "#ffb35c"] }), "dark")[0]));
    s.restore("dark");
    expect(miniVars(vars)).toEqual([]);
  });

  it("o Brilho não mexe no mini player", () => {
    const { root, vars } = fakeRoot();
    const s = createBackgroundStore(memory());
    s.bind(root);
    s.select("dark", "custom");
    const before = stops(vars, "dark");
    s.setColor("dark", 3, "#00ff88");
    expect(stops(vars, "dark")).toEqual(before);
  });
});

// O mini player do Chrome e do Edge é outra janela (Picture-in-Picture): o <html> dela não herda
// as variáveis do <html> da janela principal. A janela de lá é ligada ao fundo e acompanha as trocas.
describe("a janela do mini player (Picture-in-Picture)", () => {
  const styleOnly = () => {
    const vars = new Map<string, string>();
    return {
      vars,
      target: {
        style: {
          setProperty: (k: string, v: string) => void vars.set(k, v),
          removeProperty: (k: string) => {
            vars.delete(k);
            return "";
          },
        },
      },
    };
  };

  it("recebe os valores na hora em que é ligada", () => {
    const s = createBackgroundStore(memory({ "trackport-bg-choice-dark": "ocean" }));
    const pip = styleOnly();
    s.bindMini(pip.target);
    expect(miniVars(pip.vars)).toEqual(["--mini-dark-0", "--mini-dark-1", "--mini-dark-2"]);
  });

  it("acompanha as trocas enquanto está aberta e limpa ao voltar para a Original", () => {
    const s = createBackgroundStore(memory());
    const pip = styleOnly();
    s.bindMini(pip.target);
    expect(miniVars(pip.vars)).toEqual([]);
    s.select("dark", "forest");
    const forest = stops(pip.vars, "dark");
    expect(forest.every(Boolean)).toBe(true);
    s.select("dark", "sunset");
    expect(stops(pip.vars, "dark")).not.toEqual(forest);
    s.select("light", "ocean");
    expect(miniVars(pip.vars)).toHaveLength(8);
    s.restore("dark");
    s.restore("light");
    expect(miniVars(pip.vars)).toEqual([]);
  });

  it("depois de fechada, não recebe mais nada", () => {
    const s = createBackgroundStore(memory());
    const pip = styleOnly();
    const stop = s.bindMini(pip.target);
    stop();
    s.select("dark", "forest");
    expect(miniVars(pip.vars)).toEqual([]);
  });

  it("não mexe em mais nada da janela: só nas variáveis do mini player", () => {
    const s = createBackgroundStore(memory({ "trackport-bg-choice-dark": "ocean" }));
    const pip = styleOnly();
    s.bindMini(pip.target);
    expect([...pip.vars.keys()].every((k) => k.startsWith("--mini-"))).toBe(true);
  });

  it("a janela principal e a do mini player recebem os mesmos valores", () => {
    const s = createBackgroundStore(memory({ "trackport-bg-choice-dark": "sunset" }));
    const main = fakeRoot();
    s.bind(main.root);
    const pip = styleOnly();
    s.bindMini(pip.target);
    s.select("dark", "forest");
    for (const k of ["--mini-dark-0", "--mini-dark-1", "--mini-dark-2"]) expect(pip.vars.get(k)).toBe(main.vars.get(k));
  });
});

describe("regras de CSS do mini player", () => {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const rule = (selector: string) => {
    const start = styles.indexOf(`\n${selector} {`);
    expect(start, `regra ${selector}`).toBeGreaterThanOrEqual(0);
    return flat(styles.slice(start, styles.indexOf("}", start)));
  };
  const [d0, d1, d2] = MINI_TODAY.dark;
  const [l0, l1, l2] = MINI_TODAY.light;

  it("o fundo escuro usa as variáveis, com os valores de sempre como reserva", () => {
    expect(rule(".mini-body")).toContain(
      `background: radial-gradient(120% 90% at 20% 0%, var(--mini-dark-0, ${d0}) 0%, var(--mini-dark-1, ${d1}) 55%, var(--mini-dark-2, ${d2}) 100%);`,
    );
  });

  it("o fundo claro usa as variáveis, com os valores de sempre como reserva", () => {
    expect(rule(':root[data-theme="light"] .mini-body')).toContain(
      `background: radial-gradient(120% 90% at 20% 0%, var(--mini-light-0, ${l0}) 0%, var(--mini-light-1, ${l1}) 60%, var(--mini-light-2, ${l2}) 100%);`,
    );
  });

  it("o véu do mini player do app do Windows segue as mesmas cores, com a mesma opacidade", () => {
    // antes: rgba(42, 36, 112, 0.6) e rgba(5, 6, 26, 0.2)
    expect(rule(".mini-desktop .mini")).toContain(
      `background: radial-gradient( 120% 90% at 20% 0%, color-mix(in srgb, var(--mini-dark-0, ${d0}) 60%, transparent) 0%, color-mix(in srgb, var(--mini-dark-2, ${d2}) 20%, transparent) 100% );`,
    );
    expect(hexToRgb(d0).map((v) => Math.round(v * 255))).toEqual([42, 36, 112]);
    expect(hexToRgb(d2).map((v) => Math.round(v * 255))).toEqual([5, 6, 26]);
  });

  it("no tema claro o véu continua escuro (a reserva é a mesma) e segue a escolha do tema claro", () => {
    expect(rule(':root[data-theme="light"] .mini-desktop .mini')).toContain(
      `background: radial-gradient( 120% 90% at 20% 0%, color-mix(in srgb, var(--mini-veil-light-0, ${d0}) 60%, transparent) 0%, color-mix(in srgb, var(--mini-veil-light-1, ${d2}) 20%, transparent) 100% );`,
    );
  });

  it("as cores fixas do degradê só aparecem como reserva das variáveis", () => {
    for (const code of [d0, d1, d2, l1, l2]) {
      const uses = [...styles.matchAll(new RegExp(code, "g"))];
      expect(uses.length, code).toBeGreaterThan(0);
      for (const m of uses) {
        const before = styles.slice(Math.max(0, m.index - 30), m.index);
        // #05061a também é o --bg do tema escuro (o fundo enquanto a interface carrega)
        const reserve = "var\\(--mini-(dark|light|veil-light)-\\d,";
        expect(before, code).toMatch(new RegExp(`${code === d2 ? `(${reserve}|--bg:)` : reserve} $`));
        // (o recorte de 30 caracteres cobre o maior prefixo, `var(--mini-veil-light-0, `)
      }
    }
  });
});
