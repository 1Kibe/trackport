import { afterEach, describe, expect, it, vi } from "vitest";
import { LIST_SOURCE, copyText, previousLink, shortLink } from "./previousSourceLogic";

const LINK = "https://open.spotify.com/playlist/abc?si=1";

describe("previousLink", () => {
  it("mostra o link de antes quando a playlist hoje vem da lista colada", () => {
    expect(previousLink({ source: LIST_SOURCE, previous_source: LINK })).toBe(LINK);
  });

  it("não mostra nada sem link guardado ou quando a origem ainda é um link", () => {
    expect(previousLink({ source: LIST_SOURCE })).toBe("");
    expect(previousLink({ source: LIST_SOURCE, previous_source: "  " })).toBe("");
    expect(previousLink({ source: "https://www.deezer.com/playlist/1", previous_source: LINK })).toBe("");
    expect(previousLink({ source: "", previous_source: LINK })).toBe("");
    expect(previousLink(undefined)).toBe("");
  });
});

describe("shortLink", () => {
  it("tira o protocolo e o www, e deixa o resto para as reticências", () => {
    expect(shortLink(LINK)).toBe("open.spotify.com/playlist/abc?si=1");
    expect(shortLink("http://www.deezer.com/br/playlist/1")).toBe("deezer.com/br/playlist/1");
    expect(shortLink("music.youtube.com/playlist?list=X")).toBe("music.youtube.com/playlist?list=X");
  });
});

describe("copyText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("copia pela área de transferência e não faz mais nada com o link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const fetch = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", fetch);
    expect(await copyText(LINK)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("diz que não deu quando a área de transferência recusa e não há outro jeito", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("negado")) } });
    expect(await copyText(LINK)).toBe(false);
  });
});
