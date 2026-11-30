import { describe, expect, it } from "vitest";
import { BLOCKED_MESSAGE, audioSrc, decksToRelease, isBlocked, songIdOfUrl } from "./swapGuard";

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
