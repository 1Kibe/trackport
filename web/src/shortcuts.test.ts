// @ts-expect-error: o web/ não traz os tipos do Node, mas o Vitest roda no Node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { keyAction, type KeyPress, keyPress, type KeyTarget, layerOpen, targetKind } from "./shortcuts";

const press = (key: string, target: KeyTarget = "page", extra: Partial<KeyPress> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, target, ...extra });

/** o que a tecla pede em cada foco: página, botão, controle deslizante, escolha (rádio, caixa) e texto */
const row = (key: string, extra?: Partial<KeyPress>) => (["page", "button", "range", "choice", "text"] as const).map((target) => keyAction(press(key, target, extra)));

describe("keyAction: cada tecla em cada foco", () => {
  it("Ctrl+K abre a busca, menos num campo de texto", () => {
    expect(row("k", { ctrlKey: true })).toEqual(["palette", "palette", "palette", "palette", null]);
  });
  it("Esc fecha, menos num campo de texto", () => {
    expect(row("Escape")).toEqual(["close", "close", "close", "close", null]);
  });
  it("espaço pausa; no botão e na escolha ele é do próprio controle", () => {
    expect(row(" ")).toEqual(["toggle", null, "toggle", null, null]);
  });
  it("← e → trocam de música", () => {
    expect(row("ArrowLeft")).toEqual(["prev", "prev", null, null, null]);
    expect(row("ArrowRight")).toEqual(["next", "next", null, null, null]);
  });
  it("Shift+← e Shift+→ andam na música", () => {
    expect(row("ArrowLeft", { shiftKey: true })).toEqual(["back", "back", null, null, null]);
    expect(row("ArrowRight", { shiftKey: true })).toEqual(["forward", "forward", null, null, null]);
  });
  it("↑ e ↓ mudam o volume", () => {
    expect(row("ArrowUp")).toEqual(["volumeUp", "volumeUp", null, null, null]);
    expect(row("ArrowDown")).toEqual(["volumeDown", "volumeDown", null, null, null]);
  });
  it("m e M silenciam, menos num campo de texto", () => {
    expect(row("m")).toEqual(["mute", "mute", "mute", "mute", null]);
    expect(row("M", { shiftKey: true })).toEqual(["mute", "mute", "mute", "mute", null]);
  });
});

describe("keyAction: modificadores e tecla segurada", () => {
  it("Alt+seta fica com o navegador", () => expect(keyAction(press("ArrowLeft", "page", { altKey: true }))).toBeNull());
  it("Ctrl+Shift+K e Ctrl+C não abrem a busca", () => {
    expect(keyAction(press("K", "page", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(keyAction(press("c", "page", { ctrlKey: true }))).toBeNull();
  });
  it("⌘K abre a busca no Mac", () => expect(keyAction(press("k", "page", { metaKey: true }))).toBe("palette"));
  it("tecla segurada não pula várias músicas", () => {
    expect(keyAction(press("ArrowRight", "page", { repeat: true }))).toBeNull();
    expect(keyAction(press("ArrowRight", "page", { repeat: true, shiftKey: true }))).toBe("forward");
  });
  it("segurar o espaço, o M ou o Ctrl+K não repete; o volume continua", () => {
    expect(keyAction(press(" ", "page", { repeat: true }))).toBeNull();
    expect(keyAction(press("m", "page", { repeat: true }))).toBeNull();
    expect(keyAction(press("M", "page", { repeat: true, shiftKey: true }))).toBeNull();
    expect(keyAction(press("k", "page", { repeat: true, ctrlKey: true }))).toBeNull();
    expect(keyAction(press("ArrowUp", "page", { repeat: true }))).toBe("volumeUp");
  });
});

describe("onde está o foco e o que há por cima", () => {
  it("targetKind", () => {
    const el = (tagName: string, extra: Record<string, unknown> = {}, role?: string) =>
      ({ tagName, getAttribute: (n: string) => (n === "role" ? (role ?? null) : null), ...extra }) as unknown as EventTarget;
    expect(targetKind(el("TEXTAREA"))).toBe("text");
    expect(targetKind(el("DIV", { isContentEditable: true }))).toBe("text");
    expect(targetKind(el("INPUT", { type: "search" }))).toBe("text");
    expect(targetKind(el("INPUT", { type: "range" }))).toBe("range");
    expect(targetKind(el("INPUT", { type: "radio" }))).toBe("choice");
    expect(targetKind(el("BUTTON"))).toBe("button");
    expect(targetKind(el("LI", {}, "button"))).toBe("button");
    expect(targetKind(el("BODY"))).toBe("page");
    expect(targetKind(null)).toBe("page");
  });
  it("keyPress copia a tecla e classifica o alvo", () => {
    const keys = { key: "k", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false };
    expect(keyPress({ ...keys, target: null } as unknown as KeyboardEvent)).toEqual({ ...keys, target: "page" });
  });
  it("layerOpen pergunta por janela ou menu, sem contar o Tocando agora", () => {
    let asked = "";
    const root = (found: unknown) => ({ querySelector: (s: string) => ((asked = s), found) }) as unknown as ParentNode;
    expect(layerOpen(root(null))).toBe(false);
    expect(layerOpen(root({}))).toBe(true);
    expect(asked).toBe('[aria-modal="true"]:not(.np-overlay), [role="menu"]');
  });
});

// o ambiente é `node`, sem DOM: estas duas ligações são conferidas no código-fonte
describe("atalhos ligados na tela", () => {
  const player: string = readFileSync(new URL("./player.tsx", import.meta.url), "utf8");
  const songMenu: string = readFileSync(new URL("./components/SongMenu.tsx", import.meta.url), "utf8");

  it("o atalho global não age sobre tecla que a tela já tratou (espaço na linha da música)", () => {
    expect(player).toContain("if (e.defaultPrevented) return;");
  });
  it("o Esc do menu da música é consumido na captura (o Tocando agora não fecha junto)", () => {
    expect(songMenu).toContain("e.stopImmediatePropagation();");
    expect(songMenu).toMatch(/addEventListener\("keydown", onKey, true\)/);
  });
});
