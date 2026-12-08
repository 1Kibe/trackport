import { describe, expect, it } from "vitest";
import { classifyPaste } from "../lists/logic";
import { pasteStep } from "./pasteField";

const id = (n: number) => String(n).padStart(22, "0");
const track = (n: number) => `https://open.spotify.com/track/${id(n)}`;
const tracks = (n: number) => Array.from({ length: n }, (_, i) => track(i + 1));

describe("pasteStep: o que os campos de link fazem com o texto colado", () => {
  it("a lista de uma mensagem, um link por linha, abre a confirmação da lista", () => {
    const paste = classifyPaste(tracks(270).join("\n"));
    expect(paste.kind === "tracks" && paste.parsed.ids.length).toBe(270);
    expect(pasteStep(paste)).toEqual({ kind: "list" });
  });

  it("também com quebras do Windows e com data e nome antes de cada link (várias mensagens copiadas)", () => {
    expect(pasteStep(classifyPaste(tracks(3).join("\r\n")))).toEqual({ kind: "list" });
    const chat = tracks(3)
      .map((link) => `[19:58, 08/12/2026] Ana: ${link}`)
      .join("\n");
    const paste = classifyPaste(chat);
    expect(paste.kind === "tracks" && paste.parsed.ids.length).toBe(3);
  });

  it("um link segue como link", () => {
    const link = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
    expect(pasteStep(classifyPaste(link))).toEqual({ kind: "link", link });
    expect(pasteStep(classifyPaste(` ${track(1)} \n`))).toEqual({ kind: "link", link: track(1) });
  });

  it("playlist com músicas e texto da página só explicam; vazio não faz nada", () => {
    const mixed = pasteStep(classifyPaste(`https://open.spotify.com/playlist/${id(9)}\n${track(1)}`));
    expect(mixed.kind === "notice" && mixed.message).toMatch(/Uma playlist por vez/);
    expect(pasteStep(classifyPaste("  "))).toEqual({ kind: "none" });
  });
});

