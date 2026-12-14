import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LyricRoll, nextJump } from "./LyricRoll";

const LINES = ["a", "b", "c", "d", "e", "f"];
const song = { id: 1 };

describe("nextJump: o que rola e o que troca com fade", () => {
  const seen = { of: song, at: 2, jumps: 0 };
  it("a linha vizinha rola, para a frente e para trás", () => {
    expect(nextJump(seen, song, 3)).toEqual({ of: song, at: 3, jumps: 0 });
    expect(nextJump(seen, song, 1)).toEqual({ of: song, at: 1, jumps: 0 });
  });
  it("sem mudança, é o mesmo objeto (o tempo muda várias vezes por segundo)", () => {
    expect(nextJump(seen, song, 2)).toBe(seen);
  });
  it("um ponto distante ou outra letra troca o conjunto", () => {
    expect(nextJump(seen, song, 5).jumps).toBe(1);
    expect(nextJump(seen, { id: 2 }, 2).jumps).toBe(1);
  });
});

describe("LyricRoll", () => {
  const rows = (at: number, count: number, before = 0) => {
    const html = renderToStaticMarkup(<LyricRoll className="x" of={song} lines={LINES} at={at} rows={count} before={before} />);
    return [...html.matchAll(/class="lyric-row([^"]*)"[^>]*--slot:(-?\d+)">([^<]*)</g)].map(([, c, slot, t]) => `${slot}${t}${c.includes("is-now") ? "*" : ""}${c.includes("is-off") ? "-" : ""}`);
  };
  it("uma linha pronta de cada lado das visíveis, transparente", () => {
    expect(rows(2, 3, 1)).toEqual(["-1a-", "0b", "1c*", "2d", "3e-"]);
    expect(rows(2, 2)).toEqual(["-1b-", "0c*", "1d", "2e-"]);
  });
  it("no começo e no fim não inventa linhas", () => {
    expect(rows(0, 3, 1)).toEqual(["1a*", "2b", "3c-"]);
    expect(rows(5, 2)).toEqual(["-1e-", "0f*"]);
    expect(rows(-1, 3, 1)).toEqual(["0a", "1b", "2c", "3d-"]);
  });
  it("as transparentes não são lidas pelo leitor de tela", () => {
    const html = renderToStaticMarkup(<LyricRoll className="x" of={song} lines={LINES} at={2} rows={2} />);
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(2);
  });
  it("com aviso, só o aviso", () => {
    const html = renderToStaticMarkup(<LyricRoll className="x" of={song} lines={LINES} at={2} rows={2} note="Instrumental." />);
    expect(html).toContain('class="lyric-note">Instrumental.');
    expect(html).not.toContain("lyric-row");
  });
});
