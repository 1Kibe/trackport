import { describe, expect, it } from "vitest";
import { createBackgroundStore, type RootLike } from "./store";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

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

/** Os 4 números de uma cor dentro dos vetores que vão para o shader. */
const rgbAt = (arr: Float32Array, i: number) => [arr[i * 4], arr[i * 4 + 1], arr[i * 4 + 2]];
const f32 = (...v: number[]) => v.map(Math.fround);

describe("cores que vão para o shader", () => {
  it("na Original, são os mesmos números do shader, com os tons extras ligados", () => {
    const s = createBackgroundStore(memory());
    const { dark, light, tint } = s.shader();
    expect(rgbAt(dark, 0)).toEqual(f32(0.008, 0.01, 0.06));
    expect(rgbAt(dark, 3)).toEqual(f32(0.92, 0.7, 0.22));
    expect(rgbAt(light, 1)).toEqual(f32(0.85, 0.81, 0.99));
    expect([...tint]).toEqual([1, 1]);
    expect(dark).toHaveLength(16);
    expect(light).toHaveLength(16);
  });

  it("outra opção desliga os tons extras só do tema dela", () => {
    const s = createBackgroundStore(memory({ "trackport-bg-choice-light": "ocean" }));
    expect([...s.shader().tint]).toEqual([1, 0]);
    expect(rgbAt(s.shader().light, 0)).toEqual(f32(0xb7 / 255, 0xd9 / 255, 0xee / 255));
    expect(rgbAt(s.shader().dark, 0)).toEqual(f32(0.008, 0.01, 0.06));
  });

  it("o objeto só muda quando as cores mudam", () => {
    const s = createBackgroundStore(memory());
    const before = s.shader();
    expect(s.shader()).toBe(before);
    s.select("dark", "forest");
    expect(s.shader()).not.toBe(before);
  });
});

describe("mudanças", () => {
  it("grava, avisa quem ouve e não toca no outro tema", () => {
    const storage = memory();
    const s = createBackgroundStore(storage);
    let calls = 0;
    const stop = s.subscribe(() => calls++);
    s.select("dark", "sunset");
    expect(calls).toBe(1);
    expect(s.get().dark.choice).toBe("sunset");
    expect(s.get().light).toEqual({ choice: "original", custom: null });
    expect(storage.data.get("trackport-bg-choice-dark")).toBe("sunset");
    expect(storage.data.has("trackport-bg-choice-light")).toBe(false);
    stop();
    s.select("dark", "ocean");
    expect(calls).toBe(1);
  });

  it("o que não muda nada não avisa ninguém", () => {
    const s = createBackgroundStore(memory());
    let calls = 0;
    s.subscribe(() => calls++);
    s.select("dark", "original");
    s.setColor("dark", 0, "azul");
    s.restore("light");
    expect(calls).toBe(0);
  });

  it("Personalizada, trocar uma cor, restaurar e voltar mantêm as cores próprias", () => {
    const storage = memory();
    const s = createBackgroundStore(storage);
    s.select("light", "custom");
    s.setColor("light", 1, "#102030");
    s.restore("light");
    expect(s.get().light.choice).toBe("original");
    s.select("light", "custom");
    expect(s.get().light.custom).toEqual(["#bdc4f7", "#102030", "#e8d6f5", "#ffe394"]);
    expect(createBackgroundStore(storage).get()).toEqual(s.get()); // sobrevive a recarregar
  });

  it("com o armazenamento bloqueado, a escolha vale enquanto o app está aberto", () => {
    const s = createBackgroundStore(null);
    s.select("dark", "ocean");
    expect(s.get().dark.choice).toBe("ocean");
  });
});

describe("fundo reserva (CSS)", () => {
  it("na Original não deixa nada no <html>: vale o CSS de sempre", () => {
    const { root, vars, dataset } = fakeRoot();
    createBackgroundStore(memory()).bind(root);
    expect(vars.size).toBe(0);
    expect(dataset).toEqual({});
  });

  it("aplica de uma vez as cores guardadas dos dois temas", () => {
    const { root, vars, dataset } = fakeRoot();
    createBackgroundStore(
      memory({
        "trackport-bg-choice-dark": "ocean",
        "trackport-bg-choice-light": "custom",
        "trackport-bg-custom-light": '["#111111","#222222","#333333","#444444"]',
      }),
    ).bind(root);
    expect(dataset).toEqual({ bgDark: "ocean", bgLight: "custom" });
    expect([0, 1, 2, 3].map((i) => vars.get(`--bg-dark-${i}`))).toEqual(["#020a12", "#06304a", "#0f6e7a", "#8fe3d0"]);
    expect(vars.get("--bg-light-3")).toBe("#444444");
  });

  it("acompanha as mudanças e limpa tudo ao restaurar", () => {
    const { root, vars, dataset } = fakeRoot();
    const s = createBackgroundStore(memory());
    s.bind(root);
    s.select("dark", "forest");
    expect(vars.get("--bg-dark-3")).toBe("#e0c35a");
    s.restore("dark");
    expect(vars.size).toBe(0);
    expect(dataset).toEqual({});
  });
});
