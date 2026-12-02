import { describe, expect, it } from "vitest";
import {
  classifyPaste,
  defaultDevice,
  guideFor,
  looksCut,
  modKeys,
  pasteAnswer,
  readEstimate,
  reminderText,
  reminders,
  remindsFor,
  spotifyPlaylistId,
} from "./logic";

const id = (n: number) => String(n).padStart(22, "0");
const track = (n: number) => `https://open.spotify.com/track/${id(n)}`;
const playlist = (n: number) => `https://open.spotify.com/playlist/${id(n)}?si=abc&pt=segredo`;

describe("classifyPaste: o campo do Início entende o que foi colado", () => {
  it("vazio não faz nada", () => {
    expect(classifyPaste("  \n ")).toEqual({ kind: "empty" });
  });

  it("um link segue como hoje", () => {
    expect(classifyPaste(` ${playlist(1)} `)).toEqual({ kind: "link", link: playlist(1) });
    expect(classifyPaste("https://www.deezer.com/br/playlist/123")).toEqual({
      kind: "link",
      link: "https://www.deezer.com/br/playlist/123",
    });
    expect(classifyPaste("liked")).toEqual({ kind: "link", link: "liked" });
  });

  it("uma música só segue como link", () => {
    expect(classifyPaste(`${track(1)}?si=x`)).toEqual({ kind: "link", link: `${track(1)}?si=x` });
    expect(classifyPaste(`${track(1)}\n${track(1)}`)).toEqual({ kind: "link", link: track(1) });
  });

  it("duas ou mais músicas viram lista", () => {
    const got = classifyPaste(`${track(1)}\n${track(2)}\n${track(1)}\nMinha playlist`);
    expect(got.kind).toBe("tracks");
    if (got.kind === "tracks") {
      expect(got.parsed.ids).toEqual([id(1), id(2)]);
      expect(got.parsed.duplicates).toBe(1);
      expect(got.parsed.invalid).toEqual(["Minha playlist"]);
    }
  });

  it("playlist com músicas, ou várias playlists: uma por vez, sem começar nada", () => {
    expect(classifyPaste(`${playlist(1)}\n${track(2)}`)).toEqual({ kind: "mixed" });
    expect(classifyPaste(`${playlist(1)}\n${playlist(2)}`)).toEqual({ kind: "mixed" });
    expect(classifyPaste(`${track(1)}\n${track(2)}\nhttps://www.deezer.com/br/album/3`)).toEqual({ kind: "mixed" });
  });

  it("links grudados de música não contam como outra playlist", () => {
    const got = classifyPaste(`${track(1)}?si=1${track(2)}\n${track(3)}\n${track(4)}`);
    expect(got.kind).toBe("tracks");
  });

  it("texto grande demais", () => {
    expect(classifyPaste("x".repeat(1_048_577))).toEqual({ kind: "too_long" });
  });
});

describe("pasteAnswer: a resposta do guia logo depois de colar", () => {
  it("várias músicas", () => {
    const a = pasteAnswer(`${track(1)}\n${track(2)}\n${track(3)}`);
    expect(a.kind).toBe("ok");
    expect(a.message).toBe("3 músicas encontradas. Confira se esse número bate com o do Spotify.");
  });

  it("uma música só, com a tecla do sistema", () => {
    expect(pasteAnswer(track(1), "Ctrl").message).toBe(
      "Só veio 1 música. Clique em um espaço vazio da linha, aperte Ctrl+A e só depois Ctrl+C.",
    );
    expect(pasteAnswer(track(1), "⌘").message).toContain("⌘A e só depois ⌘C");
    expect(pasteAnswer(track(1)).kind).toBe("one");
  });

  it("link de playlist", () => {
    const a = pasteAnswer(playlist(1));
    expect(a.kind).toBe("playlist");
    expect(a.link).toBe(playlist(1));
    expect(a.message).toBe(
      "Esse é o link da playlist. Ele traz até 100 músicas. Para trazer todas, copie a lista como mostramos acima.",
    );
  });

  it("outro texto", () => {
    const a = pasteAnswer("olá");
    expect(a.kind).toBe("none");
    expect(a.message).toBe("Não encontramos músicas do Spotify. Copie de novo, seguindo os passos acima.");
  });

  it("nada colado: sem resposta", () => {
    expect(pasteAnswer(" ").kind).toBe("empty");
  });

  it("grande demais", () => {
    expect(pasteAnswer("x".repeat(1_048_577)).kind).toBe("too_long");
  });
});

describe("looksCut: a lista parece cortada", () => {
  it("última linha é um link de música pela metade", () => {
    expect(looksCut(`${track(1)}\n${track(2)}\nhttps://open.spotify.com/tr`)).toBe(true);
    expect(looksCut(`${track(1)}\nhttps://open.spotify.com/track/${id(2).slice(0, 10)}`)).toBe(true);
    expect(looksCut(`${track(1)}\nspotify:tra`)).toBe(true);
  });

  it("lista inteira ou texto comum no fim", () => {
    expect(looksCut(`${track(1)}\n${track(2)}\n`)).toBe(false);
    expect(looksCut(`${track(1)}\nfim da lista`)).toBe(false);
    expect(looksCut("")).toBe(false);
  });
});

describe("readEstimate: 0,7 s por música, arredondado para cima", () => {
  it("segundos e minutos", () => {
    expect(readEstimate(1)).toBe("1 segundo");
    expect(readEstimate(10)).toBe("uns 7 segundos"); // sem erro de arredondamento (0,7 × 10)
    expect(readEstimate(84)).toBe("uns 59 segundos");
    expect(readEstimate(85)).toBe("1 minuto");
    expect(readEstimate(86)).toBe("uns 2 minutos");
    expect(readEstimate(238)).toBe("uns 3 minutos");
  });
});

describe("aparelho e teclas", () => {
  it("toque é celular", () => {
    expect(defaultDevice(true)).toBe("phone");
    expect(defaultDevice(false)).toBe("computer");
  });

  it("⌘ no Mac, Ctrl nos outros", () => {
    expect(modKeys("MacIntel")).toEqual({ main: "⌘", other: "Ctrl" });
    expect(modKeys("iPhone")).toEqual({ main: "⌘", other: "Ctrl" });
    expect(modKeys("Win32")).toEqual({ main: "Ctrl", other: "⌘" });
    expect(modKeys("Linux x86_64")).toEqual({ main: "Ctrl", other: "⌘" });
    expect(modKeys("")).toEqual({ main: "Ctrl", other: "⌘" });
  });
});

describe("guideFor: o guia sai do código, nunca do texto", () => {
  it("cada código", () => {
    expect(guideFor("private_playlist")).toBe("private");
    expect(guideFor("liked_needs_list")).toBe("liked");
    expect(guideFor("paste_list_again")).toBe("paste_again");
    expect(guideFor("list_unreadable")).toBeNull();
    expect(guideFor("")).toBeNull();
  });
});

describe("lembrete de voltar a playlist para privada", () => {
  it("só o id da playlist, nunca o link nem o pt=", () => {
    expect(spotifyPlaylistId(playlist(5))).toBe(id(5));
    expect(spotifyPlaylistId(`https://open.spotify.com/intl-pt/playlist/${id(5)}`)).toBe(id(5));
    expect(spotifyPlaylistId(track(5))).toBeNull();
    expect(spotifyPlaylistId("https://evil.test/open.spotify.com/playlist/" + id(5))).toBeNull();
    expect(spotifyPlaylistId("lista:spotify")).toBeNull();
  });

  function memory() {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  }

  it("guarda, confere e esquece", () => {
    const store = memory();
    const r = reminders(store);
    expect(r.has(id(1))).toBe(false);
    r.add(id(1));
    expect(r.has(id(1))).toBe(true);
    expect(reminders(store).has(id(1))).toBe(true); // sobrevive a recarregar a página
    expect([...store.data.values()].join()).not.toContain("http");
    r.remove(id(1));
    expect(r.has(id(1))).toBe(false);
  });

  it("guarda só ids válidos e no máximo 50", () => {
    const store = memory();
    const r = reminders(store);
    r.add("https://open.spotify.com/playlist/x?pt=segredo");
    expect(store.data.size === 0 || !store.data.values().next().value?.includes("pt=")).toBe(true);
    for (let n = 0; n < 60; n++) r.add(id(n));
    expect(r.has(id(59))).toBe(true);
    expect(r.has(id(0))).toBe(false);
  });

  it("sem armazenamento, ou com erro, não quebra", () => {
    const broken = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("cheio");
      },
    };
    expect(() => reminders(broken).add(id(1))).not.toThrow();
    expect(reminders(broken).has(id(1))).toBe(false);
    expect(reminders(null).has(id(1))).toBe(false);
    const garbage = memory();
    garbage.setItem("trackport.private-reminders", "{não é json");
    expect(reminders(garbage).has(id(1))).toBe(false);
  });

  it("só vale para o download que começou depois do aviso, terminou sem falhar e tem músicas", () => {
    const store = memory();
    const r = reminders(store);
    r.add(id(1), 1_000_000); // passou pelo aviso nesse instante (ms)
    const job = (status: string, created: number, total = 5, done = 5) => ({
      link: `https://open.spotify.com/playlist/${id(1)}?pt=x`,
      status,
      created_at: created,
      summary: { total, done },
    });
    expect(remindsFor(job("done", 1_000), r)).toBe(true);
    expect(remindsFor(job("cancelled", 1_000, 5, 2), r)).toBe(true);
    expect(remindsFor(job("failed", 1_000, 0, 0), r)).toBe(false); // o próprio job que falhou por ser privada
    expect(remindsFor(job("done", 1_000, 0, 0), r)).toBe(false);
    expect(remindsFor(job("running", 1_000), r)).toBe(false);
    expect(remindsFor(job("done", 500), r)).toBe(false); // baixada antes do aviso
    expect(remindsFor({ ...job("done", 1_000), link: `https://open.spotify.com/playlist/${id(2)}` }, r)).toBe(false);
  });

  it("texto do fim do download", () => {
    expect(reminderText({ total: 10, done: 10 })).toBe("Tudo baixado! Você já pode deixar a playlist privada de novo.");
    expect(reminderText({ total: 10, done: 7 })).toBe("Faltaram 3 músicas. Tente de novo antes de deixar a playlist privada.");
    expect(reminderText({ total: 10, done: 9 })).toBe("Faltou 1 música. Tente de novo antes de deixar a playlist privada.");
  });
});
