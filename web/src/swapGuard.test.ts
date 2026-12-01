import { describe, expect, it } from "vitest";
import { BLOCKED_MESSAGE, audioSrc, decksToRelease, isBlocked, releasePlan, songIdOfUrl } from "./swapGuard";

describe("trava do player durante a troca", () => {
  it("lê o id da música no endereço do áudio, com ou sem versão e com endereço completo", () => {
    expect(songIdOfUrl("/api/library/audio/abc123")).toBe("abc123");
    expect(songIdOfUrl("/api/library/audio/abc123?v=10-2")).toBe("abc123");
    expect(songIdOfUrl("http://127.0.0.1:8765/api/library/audio/abc123?v=1")).toBe("abc123");
    expect(songIdOfUrl("")).toBeNull();
    expect(songIdOfUrl("blob:http://x/uuid")).toBeNull();
  });

  it("solta só os decks da música trocada e os que não dá para identificar (blob)", () => {
    const decks = [{ url: "/api/library/audio/aaa?v=1-0" }, { url: "/api/library/audio/bbb?v=1-0" }];
    expect(decksToRelease(decks, "aaa")).toEqual([0]);
    expect(decksToRelease(decks, "bbb")).toEqual([1]);
    expect(decksToRelease(decks, "ccc")).toEqual([]);
    expect(decksToRelease([{ url: "" }, { url: "/api/library/audio/bbb" }], "aaa")).toEqual([]);
    expect(decksToRelease([{ url: "blob:x" }, { url: "/api/library/audio/bbb" }], "aaa")).toEqual([0]);
  });

  it("o endereço muda depois da troca (versão local), sem cache velho", () => {
    const before = audioSrc("aaa", 1000, 0);
    const after = audioSrc("aaa", 1000, 1);
    expect(before).not.toBe(after);
    expect(after).toBe("/api/library/audio/aaa?v=1000-1");
    expect(audioSrc("aaa", undefined, 0)).toBe("/api/library/audio/aaa?v=0-0");
    expect(audioSrc("a/../b", 1, 0)).toBe("/api/library/audio/a%2F..%2Fb?v=1-0");
  });

  it("bloqueio por música; as outras seguem normais", () => {
    const blocked = new Set(["aaa"]);
    expect(isBlocked(blocked, "aaa")).toBe(true);
    expect(isBlocked(blocked, "bbb")).toBe(false);
    expect(isBlocked(blocked, undefined)).toBe(false);
    expect(BLOCKED_MESSAGE).toMatch(/sendo trocada/);
  });
});

describe("soltar a música durante a transição", () => {
  const url = (id: string) => audioSrc(id, 1, 0);
  const decks = [{ url: url("a") }, { url: url("b") }];

  it("a que termina é solta e a outra, que já é a atual, continua tocando", () => {
    expect(releasePlan(decks, 1, true, "a")).toEqual({ release: [0], current: false, pauseAll: false, finishFade: true, dropNext: true });
  });

  it("a atual é solta e as duas param", () => {
    expect(releasePlan(decks, 1, true, "b")).toEqual({ release: [1], current: true, pauseAll: true, finishFade: false, dropNext: false });
  });

  it("sem transição, só a pré-carregada é descartada e a atual continua", () => {
    expect(releasePlan(decks, 0, false, "b")).toEqual({ release: [1], current: false, pauseAll: false, finishFade: false, dropNext: true });
  });

  it("outra música: nada muda", () => {
    expect(releasePlan(decks, 0, true, "c")).toEqual({ release: [], current: false, pauseAll: false, finishFade: false, dropNext: false });
  });
});
