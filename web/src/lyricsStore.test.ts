import { describe, expect, it, vi } from "vitest";
import { getLyrics, setLyrics, sourceLabel, subscribeLyrics, switchError, switchLabel } from "./lyricsStore";
import type { Lyrics } from "./types";

const lyrics = (origin: Lyrics["origin"]): Lyrics => ({
  synced: true,
  instrumental: false,
  source: "arquivo",
  origin,
  other: null,
  lines: [{ time: 1, text: "oi" }],
});

describe("letra: de onde veio e a troca de fonte", () => {
  it("rótulo da fonte", () => {
    expect(sourceLabel("lrclib")).toBe("Letra: LRCLIB");
    expect(sourceLabel("youtube_music")).toBe("Letra: YouTube Music");
    expect(sourceLabel(null)).toBe("Letra salva");
  });

  it("botão da outra fonte", () => {
    expect(switchLabel("lrclib")).toBe("Buscar na LRCLIB");
    expect(switchLabel("youtube_music")).toBe("Buscar no YouTube Music");
  });

  it("erro da troca: 404 diz qual fonte não tem, o resto é conexão", () => {
    expect(switchError("lrclib", 404)).toBe("A LRCLIB não tem esta letra.");
    expect(switchError("youtube_music", 404)).toBe("O YouTube Music não tem esta letra.");
    expect(switchError("lrclib", 502)).toBe("Sem conexão com o serviço de letras.");
    expect(switchError("youtube_music", 0)).toBe("Sem conexão com o serviço de letras.");
  });
});

describe("letra: cache compartilhado", () => {
  it("trocar a letra avisa quem mostra aquela música, e só ela", () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = subscribeLyrics("a", a);
    const stopB = subscribeLyrics("b", b);
    const next = { status: "ok" as const, lyrics: lyrics("lrclib") };
    setLyrics("a", next);
    expect(getLyrics("a")).toBe(next);
    expect(a).toHaveBeenCalledWith(next);
    expect(b).not.toHaveBeenCalled();
    stopA();
    setLyrics("a", { status: "ok", lyrics: lyrics("youtube_music") });
    expect(a).toHaveBeenCalledTimes(1);
    stopB();
  });
});
