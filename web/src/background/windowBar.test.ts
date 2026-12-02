import { describe, expect, it } from "vitest";
import { createBackgroundStore } from "./store";
import { createLatestSender, titleBarBase } from "./windowBar";

// No app do Windows, a barra de título acompanha a cor Base no tema escuro. A Original não manda cor
// (o Python usa a barra de sempre, que é diferente da Base), e no claro a barra continua branca.

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}
const prefs = (initial: Record<string, string> = {}) => createBackgroundStore(memory(initial)).get();

describe("o que a interface envia para a barra de título", () => {
  it("na Original, nada: o Python usa a barra de sempre", () => {
    expect(titleBarBase("dark", prefs())).toBeNull();
    expect(titleBarBase("light", prefs())).toBeNull();
  });

  it.each([
    ["ocean", "#020a12"],
    ["forest", "#030c08"],
    ["sunset", "#10040c"],
  ])("no escuro, %s manda a Base %s", (choice, base) => {
    expect(titleBarBase("dark", prefs({ "trackport-bg-choice-dark": choice }))).toBe(base);
  });

  it("na Personalizada, manda a Base escolhida", () => {
    const p = prefs({
      "trackport-bg-choice-dark": "custom",
      "trackport-bg-custom-dark": '["#112233","#445566","#778899","#aabbcc"]',
    });
    expect(titleBarBase("dark", p)).toBe("#112233");
  });

  it("no claro, nunca manda cor: a barra continua branca", () => {
    const p = prefs({ "trackport-bg-choice-light": "ocean", "trackport-bg-choice-dark": "forest" });
    expect(titleBarBase("light", p)).toBeNull();
  });

  it("a escolha do tema claro não muda a barra do escuro", () => {
    expect(titleBarBase("dark", prefs({ "trackport-bg-choice-light": "sunset" }))).toBeNull();
  });

  it("só manda um código #rrggbb", () => {
    const choices = ["original", "ocean", "forest", "sunset", "custom"];
    for (const choice of choices) {
      const base = titleBarBase("dark", prefs({ "trackport-bg-choice-dark": choice }));
      if (base !== null) expect(base).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("segue a escolha enquanto ela muda", () => {
    const s = createBackgroundStore(memory());
    expect(titleBarBase("dark", s.get())).toBeNull();
    s.select("dark", "ocean");
    expect(titleBarBase("dark", s.get())).toBe("#020a12");
    s.setColor("dark", 0, "#123456"); // vira Personalizada
    expect(titleBarBase("dark", s.get())).toBe("#123456");
    s.restore("dark");
    expect(titleBarBase("dark", s.get())).toBeNull();
  });
});

type Call = { theme: string; base: string | null; done: (ok: boolean) => void };

/** Uma ponte que só responde quando o teste manda, como a do pywebview (cada chamada numa thread). */
function manualBridge() {
  const calls: Call[] = [];
  let open = 0;
  let overlap = 0;
  const send = (theme: string, base: string | null) =>
    new Promise<boolean>((resolve) => {
      open++;
      overlap = Math.max(overlap, open);
      calls.push({
        theme,
        base,
        done: (ok) => {
          open--;
          resolve(ok);
        },
      });
    });
  return { calls, send, overlap: () => overlap };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("envio da barra de título", () => {
  it("manda uma chamada por vez, e a última escolha vence", async () => {
    const bridge = manualBridge();
    const push = createLatestSender(bridge.send);
    push("dark", "#020a12");
    push("dark", "#030c08");
    push("dark", "#10040c");
    await tick();
    expect(bridge.calls).toHaveLength(1); // as outras esperam
    expect(bridge.calls[0].base).toBe("#020a12");
    bridge.calls[0].done(true);
    await tick();
    expect(bridge.calls).toHaveLength(2); // a do meio nunca vai: só a mais nova
    expect(bridge.calls[1].base).toBe("#10040c");
    bridge.calls[1].done(true);
    await tick();
    expect(bridge.calls).toHaveLength(2);
    expect(bridge.overlap()).toBe(1);
  });

  it("não repete o que a janela já tem", async () => {
    const bridge = manualBridge();
    const push = createLatestSender(bridge.send);
    push("dark", "#020a12");
    await tick();
    bridge.calls[0].done(true);
    await tick();
    push("dark", "#020a12");
    await tick();
    expect(bridge.calls).toHaveLength(1);
    push("dark", null);
    await tick();
    expect(bridge.calls).toHaveLength(2);
    expect(bridge.calls[1]).toMatchObject({ theme: "dark", base: null });
  });

  it("o tema também conta: o mesmo valor em outro tema é enviado", async () => {
    const bridge = manualBridge();
    const push = createLatestSender(bridge.send);
    push("dark", null);
    await tick();
    bridge.calls[0].done(true);
    await tick();
    push("light", null);
    await tick();
    expect(bridge.calls).toHaveLength(2);
    expect(bridge.calls[1].theme).toBe("light");
  });

  it("se a ponte ainda não chegou (false), manda de novo na próxima vez", async () => {
    const bridge = manualBridge();
    const push = createLatestSender(bridge.send);
    push("dark", "#020a12");
    await tick();
    bridge.calls[0].done(false);
    await tick();
    push("dark", "#020a12"); // por exemplo, quando o pywebview avisa que ficou pronto
    await tick();
    expect(bridge.calls).toHaveLength(2);
  });

  it("uma chamada que falha não trava as próximas", async () => {
    const calls: string[] = [];
    let first = true;
    const push = createLatestSender(async (_theme, base) => {
      calls.push(String(base));
      if (first) {
        first = false;
        throw new Error("ponte fora do ar");
      }
      return true;
    });
    push("dark", "#020a12");
    await tick();
    push("dark", "#030c08");
    await tick();
    expect(calls).toEqual(["#020a12", "#030c08"]);
  });

  it("sem a ponte (send lança na hora), nada quebra", async () => {
    const push = createLatestSender(() => {
      throw new Error("sem pywebview");
    });
    expect(() => push("dark", null)).not.toThrow();
    await tick();
    expect(() => push("dark", "#020a12")).not.toThrow();
  });
});
