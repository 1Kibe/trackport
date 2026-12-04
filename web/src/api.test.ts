import { describe, expect, it } from "vitest";
import { detectSource } from "./api";

describe("detectSource", () => {
  it("reconhece os serviços e os subdomínios deles", () => {
    expect(detectSource("https://open.spotify.com/playlist/x")?.name).toBe("Spotify");
    expect(detectSource("https://www.deezer.com/br/playlist/1")?.name).toBe("Deezer");
    expect(detectSource("https://deezer.com/playlist/1")?.name).toBe("Deezer");
    expect(detectSource("https://deezer.page.link/abc")?.name).toBe("Deezer");
    expect(detectSource("https://music.youtube.com/playlist?list=x")?.name).toBe("YouTube Music");
    expect(detectSource("https://youtu.be/abc")?.name).toBe("YouTube Music");
    expect(detectSource("liked")?.name).toBe("Spotify · Curtidas");
  });

  it("não confunde um site que só termina com o mesmo nome", () => {
    expect(detectSource("https://naodeezer.com/playlist/1")).toBeNull();
    expect(detectSource("https://evilyoutube.com/watch?v=x")).toBeNull();
    expect(detectSource("https://deezer.com.exemplo.net/x")).toBeNull();
    expect(detectSource("https://open.spotify.com.exemplo.net/x")).toBeNull();
  });
});
