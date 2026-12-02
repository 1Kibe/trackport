import { describe, expect, it } from "vitest";
import { fadeEdges } from "./scrollFade";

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
