import { afterEach, describe, expect, it, vi } from "vitest";

async function load(search?: string, win?: object) {
  vi.resetModules();
  if (search !== undefined) vi.stubGlobal("location", { search });
  if (win) vi.stubGlobal("window", win);
  return import("./android");
}

afterEach(() => vi.unstubAllGlobals());

describe("modo Android", () => {
  it("isAndroid só aceita ?android=1", async () => {
    const m = await load("");
    expect(m.isAndroid("?android=1")).toBe(true);
    expect(m.isAndroid("?desktop=1&android=1")).toBe(true);
    expect(m.isAndroid("?android=0")).toBe(false);
    expect(m.isAndroid("")).toBe(false);
  });

  it("deviceWord diz celular com ?android=1", async () => {
    const m = await load("?android=1");
    expect(m.ANDROID).toBe(true);
    expect(m.deviceWord()).toBe("celular");
  });

  it("deviceWord diz computador sem o parâmetro", async () => {
    const m = await load("");
    expect(m.ANDROID).toBe(false);
    expect(m.deviceWord()).toBe("computador");
  });

  it("sem location (node) não é Android", async () => {
    vi.unstubAllGlobals();
    const m = await load();
    expect(m.ANDROID).toBe(false);
  });

  it("bridge() é null sem o objeto e devolve a ponte quando existe", async () => {
    const m = await load("?android=1", {});
    expect(m.bridge()).toBeNull();
    const fake = { theme: vi.fn() };
    vi.stubGlobal("window", { TrackPortAndroid: fake });
    expect(m.bridge()).toBe(fake);
  });

  it("extractLink pega o primeiro link de Spotify, Deezer ou YouTube", async () => {
    const m = await load("");
    expect(m.extractLink("Ouça Rock no Spotify: https://open.spotify.com/playlist/abc?si=1")).toBe(
      "https://open.spotify.com/playlist/abc?si=1",
    );
    expect(m.extractLink("https://deezer.page.link/xyz")).toBe("https://deezer.page.link/xyz");
    expect(m.extractLink("olha https://music.youtube.com/playlist?list=PL1 e https://youtu.be/x")).toBe(
      "https://music.youtube.com/playlist?list=PL1",
    );
    expect(m.extractLink("sem link")).toBeNull();
    expect(m.extractLink("https://exemplo.com")).toBeNull();
  });
});

describe("parseUpdate", () => {
  it("lê a versão, o em dia e rejeita o resto", async () => {
    const m = await load("");
    expect(m.parseUpdate('{"latest":"1.2.0","url":"u"}')).toEqual({ latest: "1.2.0" });
    expect(m.parseUpdate('{"latest":null}')).toEqual({ latest: null });
    expect(m.parseUpdate("lixo")).toBeNull();
    expect(m.parseUpdate("{}")).toBeNull();
  });
});
