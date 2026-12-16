import { describe, expect, it } from "vitest";
import type { LibraryPlaylist, LibrarySong } from "../types";
import { addedLabel, firstPlaylists, LIST_ORDER, nextSort, playlistNameOf, resetViewScroll, sortSongs } from "./libraryTable";

describe("coluna Adicionada", () => {
  // meio-dia local de 20/10; `added` vem em segundos, como no servidor
  const now = new Date(2026, 9, 20, 12, 0).getTime();
  const at = (days: number, hour = 12) => new Date(2026, 9, 20 - days, hour, 0).getTime() / 1000;

  it("hoje, ontem e os dias da primeira semana", () => {
    expect(addedLabel(at(0, 0), now)).toBe("hoje");
    expect(addedLabel(at(1), now)).toBe("ontem");
    expect(addedLabel(at(3), now)).toBe("3 dias");
    expect(addedLabel(at(6), now)).toBe("6 dias");
  });
  it("semanas, meses e anos", () => {
    expect(addedLabel(at(7), now)).toBe("1 semana");
    expect(addedLabel(at(13), now)).toBe("1 semana");
    expect(addedLabel(at(20), now)).toBe("2 semanas");
    expect(addedLabel(at(45), now)).toBe("1 mês");
    expect(addedLabel(at(100), now)).toBe("3 meses");
    expect(addedLabel(at(400), now)).toBe("1 ano");
    expect(addedLabel(at(800), now)).toBe("2 anos");
  });
  it("são dias de calendário local, não de 24 horas", () => {
    const early = new Date(2026, 9, 20, 0, 10).getTime();
    expect(addedLabel(at(1, 23), early)).toBe("ontem");
    expect(addedLabel(at(2, 23), early)).toBe("2 dias");
  });
  it("sem data vira traço (nunca “56 anos”); data no futuro é hoje", () => {
    expect(addedLabel(0, now)).toBe("—");
    expect(addedLabel(at(-3), now)).toBe("hoje");
  });
});

const song = (id: string, title: string, artist = ""): LibrarySong => ({ id, file: `${id}.mp3`, title, artist, album: "", duration: 1, size: 1, added: 0, has_cover: false });

describe("ordenação", () => {
  const songs = [song("1", "Bola", "Zeca"), song("2", "Árvore", "Ana"), song("3", "casa", "Ana")];
  const titles = (list: LibrarySong[]) => list.map((s) => s.title);

  it("por título, em português: o acento não joga para o fim", () => {
    expect(titles(sortSongs(songs, "titulo"))).toEqual(["Árvore", "Bola", "casa"]);
  });
  it("por artista, e pelo título dentro do mesmo artista", () => {
    expect(titles(sortSongs(songs, "artista"))).toEqual(["Árvore", "casa", "Bola"]);
  });
  it("recentes mantém a ordem recebida, e nenhuma ordenação mexe no original", () => {
    expect(titles(sortSongs(songs, "recentes"))).toEqual(["Bola", "Árvore", "casa"]);
    sortSongs(songs, "titulo");
    sortSongs(songs, "artista");
    expect(titles(songs)).toEqual(["Bola", "Árvore", "casa"]);
  });
  it("ao contrário, por data e por duração; números na ordem deles", () => {
    const timed = [
      { ...song("1", "Faixa 10"), added: 300, duration: 200 },
      { ...song("2", "Faixa 2"), added: 100, duration: 90 },
      { ...song("3", "Faixa 1"), added: 200, duration: 400 },
    ];
    expect(titles(sortSongs(timed, "titulo"))).toEqual(["Faixa 1", "Faixa 2", "Faixa 10"]);
    expect(titles(sortSongs(timed, "titulo", true))).toEqual(["Faixa 10", "Faixa 2", "Faixa 1"]);
    expect(titles(sortSongs(timed, "adicionada"))).toEqual(["Faixa 10", "Faixa 1", "Faixa 2"]); // a mais nova primeiro
    expect(titles(sortSongs(timed, "adicionada", true))).toEqual(["Faixa 2", "Faixa 1", "Faixa 10"]);
    expect(titles(sortSongs(timed, "duracao"))).toEqual(["Faixa 2", "Faixa 10", "Faixa 1"]);
    expect(titles(sortSongs(timed, "duracao", true))).toEqual(["Faixa 1", "Faixa 10", "Faixa 2"]);
  });
  it("clicar na coluna: ordena, inverte e volta à ordem da lista", () => {
    const once = nextSort(LIST_ORDER, "duracao");
    expect(once).toEqual({ key: "duracao", desc: false });
    const twice = nextSort(once, "duracao");
    expect(twice).toEqual({ key: "duracao", desc: true });
    expect(nextSort(twice, "duracao")).toEqual(LIST_ORDER);
    expect(nextSort(twice, "titulo")).toEqual({ key: "titulo", desc: false });
  });
});

describe("coluna Playlist", () => {
  const playlist = (name: string, songs: string[]) => ({ name, songs, source: "", updated_at: null, failed: [] }) as LibraryPlaylist;

  it("a primeira playlist que tem a música", () => {
    expect(playlistNameOf("a", [playlist("Um", ["b"]), playlist("Dois", ["a"]), playlist("Três", ["a"])])).toBe("Dois");
  });
  it("sem playlist, traço", () => {
    expect(playlistNameOf("a", [])).toBe("—");
    expect(playlistNameOf("a", [playlist("Um", ["b"])])).toBe("—");
  });
});

describe("playlist de cada música, de uma vez", () => {
  const playlist = (name: string, songs: string[]) => ({ name, songs, source: "", updated_at: null, failed: [] }) as LibraryPlaylist;

  it("dá a mesma resposta que procurar música por música", () => {
    const lists = [playlist("Um", ["b", "c"]), playlist("Dois", ["a", "c"]), playlist("Três", ["a", "d"])];
    const map = firstPlaylists(lists);
    for (const id of ["a", "b", "c", "d", "e"]) expect(map.get(id) ?? "—").toBe(playlistNameOf(id, lists));
  });
  it("sem playlists, vazio", () => {
    expect(firstPlaylists([]).size).toBe(0);
  });
});

describe("volta ao topo da área", () => {
  it("zera a rolagem da `.view` que contém a tela", () => {
    const view = { scrollTop: 420 };
    const from = { closest: (sel: string) => (sel === ".view" ? view : null) } as unknown as Element;
    resetViewScroll(from);
    expect(view.scrollTop).toBe(0);
  });
  it("sem tela ou sem área, não faz nada", () => {
    expect(() => resetViewScroll(null)).not.toThrow();
    expect(() => resetViewScroll({ closest: () => null } as unknown as Element)).not.toThrow();
  });
});
