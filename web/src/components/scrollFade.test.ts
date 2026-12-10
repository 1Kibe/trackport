import { describe, expect, it } from "vitest";
import { fadeEdges, markEdge } from "./scrollFade";

describe("fadeEdges", () => {
  it("não esmaece nada quando tudo cabe", () => {
    expect(fadeEdges(0, 400, 400)).toEqual({ start: false, end: false });
    expect(fadeEdges(0, 400, 401)).toEqual({ start: false, end: false });
  });
  it("só embaixo no topo", () => {
    expect(fadeEdges(0, 400, 1000)).toEqual({ start: false, end: true });
    expect(fadeEdges(1, 400, 1000)).toEqual({ start: false, end: true });
  });
  it("os dois lados no meio", () => {
    expect(fadeEdges(300, 400, 1000)).toEqual({ start: true, end: true });
  });
  it("só em cima na base, com folga de 1 px", () => {
    expect(fadeEdges(600, 400, 1000)).toEqual({ start: true, end: false });
    expect(fadeEdges(599.5, 400, 1000)).toEqual({ start: true, end: false });
    expect(fadeEdges(598, 400, 1000)).toEqual({ start: true, end: true });
  });
});

describe("markEdge", () => {
  const fake = () => {
    const on = new Set<string>();
    const writes: string[] = [];
    return {
      writes,
      hasAttribute: (n: string) => on.has(n),
      setAttribute: (n: string) => (on.add(n), writes.push(`+${n}`)),
      removeAttribute: (n: string) => (on.delete(n), writes.push(`-${n}`)),
    };
  };
  it("só escreve quando muda (regravar o mesmo valor já invalidava o estilo da área)", () => {
    const el = fake();
    markEdge(el, "data-fade-end", true);
    markEdge(el, "data-fade-end", true);
    markEdge(el, "data-fade-start", false);
    markEdge(el, "data-fade-end", false);
    markEdge(el, "data-fade-end", false);
    expect(el.writes).toEqual(["+data-fade-end", "-data-fade-end"]);
  });
});
