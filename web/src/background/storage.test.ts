import { describe, expect, it } from "vitest";
import { loadPrefs, saveThemeColors } from "./storage";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const defaults = { dark: { choice: "original", custom: null }, light: { choice: "original", custom: null } };
const mine = '["#111111","#222222","#333333","#444444"]';

describe("loadPrefs", () => {
  it("sem nada guardado, os dois temas ficam na Original", () => {
    expect(loadPrefs(memory())).toEqual(defaults);
  });

  it("lê a opção e as cores próprias de cada tema em separado", () => {
    const s = memory({
      "trackport-bg-choice-dark": "custom",
      "trackport-bg-custom-dark": mine,
      "trackport-bg-choice-light": "sunset",
    });
    expect(loadPrefs(s)).toEqual({
      dark: { choice: "custom", custom: ["#111111", "#222222", "#333333", "#444444"] },
      light: { choice: "sunset", custom: null },
    });
  });

  it("opção desconhecida volta para a Original, sem perder as cores próprias", () => {
    const s = memory({ "trackport-bg-choice-dark": "neon", "trackport-bg-custom-dark": mine });
    expect(loadPrefs(s).dark).toEqual({ choice: "original", custom: ["#111111", "#222222", "#333333", "#444444"] });
  });

  it.each([
    ["texto solto", "azul"],
    ["não é lista", '{"0":"#111111"}'],
    ["só três cores", '["#111111","#222222","#333333"]'],
    ["cinco cores", '["#111111","#222222","#333333","#444444","#555555"]'],
    ["um código errado", '["#111111","#222222","#333333","vermelho"]'],
    ["código curto", '["#111","#222222","#333333","#444444"]'],
    ["número no meio", '["#111111",2,"#333333","#444444"]'],
    ["tentativa de CSS", '["#111111","#222222","#333333","#444444;} body{display:none"]'],
    ["null", "null"],
  ])("cores próprias inválidas (%s) com Personalizada voltam para a Original", (_name, raw) => {
    const s = memory({ "trackport-bg-choice-dark": "custom", "trackport-bg-custom-dark": raw });
    expect(loadPrefs(s).dark).toEqual({ choice: "original", custom: null });
  });

  it("aceita maiúsculas e guarda em minúsculas", () => {
    const s = memory({ "trackport-bg-custom-light": '["#AABBCC","#222222","#333333","#444444"]' });
    expect(loadPrefs(s).light.custom?.[0]).toBe("#aabbcc");
  });

  it("um tema com dado ruim não atrapalha o outro", () => {
    const s = memory({ "trackport-bg-custom-dark": "{{{", "trackport-bg-choice-light": "forest" });
    expect(loadPrefs(s)).toEqual({ dark: { choice: "original", custom: null }, light: { choice: "forest", custom: null } });
  });

  it("não escreve nada ao ler, nem quando o dado é ruim", () => {
    const s = memory({ "trackport-bg-custom-dark": "{{{" });
    loadPrefs(s);
    expect([...s.data]).toEqual([["trackport-bg-custom-dark", "{{{"]]);
  });

  it("armazenamento bloqueado ou ausente não derruba o app", () => {
    const blocked = {
      getItem: (): string | null => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(loadPrefs(blocked)).toEqual(defaults);
    expect(loadPrefs(null)).toEqual(defaults);
    expect(() => saveThemeColors(blocked, "dark", { choice: "ocean", custom: null })).not.toThrow();
    expect(() => saveThemeColors(null, "dark", { choice: "ocean", custom: null })).not.toThrow();
  });
});

describe("saveThemeColors", () => {
  it("grava a opção e as cores próprias em chaves separadas, só do tema escolhido", () => {
    const s = memory();
    saveThemeColors(s, "light", { choice: "custom", custom: ["#111111", "#222222", "#333333", "#444444"] });
    expect(Object.fromEntries(s.data)).toEqual({
      "trackport-bg-choice-light": "custom",
      "trackport-bg-custom-light": mine,
    });
  });

  it("sem cores próprias, não apaga o que estava guardado", () => {
    const s = memory({ "trackport-bg-custom-dark": mine });
    saveThemeColors(s, "dark", { choice: "original", custom: null });
    expect(s.data.get("trackport-bg-custom-dark")).toBe(mine);
    expect(s.data.get("trackport-bg-choice-dark")).toBe("original");
  });
});
