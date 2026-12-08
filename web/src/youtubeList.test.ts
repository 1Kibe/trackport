import { describe, expect, it } from "vitest";
import { listChoice } from "./youtubeList";

const single = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("listChoice", () => {
  it("RD... é um Mix", () => {
    expect(listChoice("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1")).toEqual({ kind: "mix", single });
    expect(listChoice("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ")?.kind).toBe("mix");
    expect(listChoice("https://youtu.be/dQw4w9WgXcQ?list=RDdQw4w9WgXcQ")).toEqual({ kind: "mix", single });
  });

  it("RDCLAK (playlist curada) não é Mix", () => {
    expect(listChoice("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDCLAK5uy_kmPRjHDECIcuVwnKsx")?.kind).toBe("playlist");
  });

  it("outras listas são playlist", () => {
    expect(listChoice("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrWwRoT5xxkW0b&index=3")).toEqual({ kind: "playlist", single });
    expect(listChoice("https://youtu.be/dQw4w9WgXcQ?list=PLabc&t=30")).toEqual({ kind: "playlist", single });
    expect(listChoice("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=OLAK5uy_abc")?.kind).toBe("playlist");
  });

  it("Curtidas (LM e LL) seguem o fluxo próprio", () => {
    expect(listChoice("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=LM")).toBeNull();
    expect(listChoice("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=LL")).toBeNull();
  });

  it("sem pergunta quando não há vídeo dentro de uma lista", () => {
    expect(listChoice("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(listChoice("https://youtu.be/dQw4w9WgXcQ")).toBeNull();
    expect(listChoice("https://www.youtube.com/playlist?list=PLabc")).toBeNull();
    expect(listChoice("https://www.youtube.com/playlist?list=RDabc")).toBeNull();
  });

  it("ignora o que não é YouTube ou não é link", () => {
    expect(listChoice("https://open.spotify.com/playlist/x?list=PLabc&v=abc")).toBeNull();
    expect(listChoice("https://evil.example/watch?v=abc&list=PLabc")).toBeNull();
    expect(listChoice("liked")).toBeNull();
    expect(listChoice("")).toBeNull();
  });
});
