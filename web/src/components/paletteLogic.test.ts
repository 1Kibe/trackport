import { describe, expect, it, vi } from "vitest";
import type { LibrarySong } from "../types";
import { paletteResults, stepActive, type PaletteData, type PaletteGroup } from "./paletteLogic";

const song = (id: string, title: string, artist = "", album = ""): LibrarySong => ({
  id,
  title,
  artist,
  album,
  file: "",
  duration: 0,
  size: 0,
  added: 0,
  has_cover: false,
});

const playlist = (name: string, count = 1) => ({ name, label: name, count, covers: [] as string[] });

const data: PaletteData = {
  songs: [song("1", "Noite Sem Fim"), song("2", "Manhã")],
  playlists: [playlist("Noites de Galeria", 3)],
  folder: true,
};

const keys = (groups: PaletteGroup[]) => groups.flatMap((g) => g.items.map((i) => i.key));
const ids = (groups: PaletteGroup[]) => groups.map((g) => g.id);

describe("paletteResults", () => {
  it("busca vazia mostra telas e ações", () => {
    expect(ids(paletteResults("", data))).toEqual(["screens", "actions"]);
    expect(ids(paletteResults("   ", data))).toEqual(["screens", "actions"]);
    expect(keys(paletteResults("", data))).toEqual([
      "screen:inicio",
      "screen:downloads",
      "screen:biblioteca",
      "screen:config",
      "action:paste",
      "action:theme",
      "action:folder",
    ]);
  });

  it("sem a pasta, a ação de abrir some", () => {
    expect(keys(paletteResults("", { ...data, folder: false }))).not.toContain("action:folder");
    expect(paletteResults("arquivos", { ...data, folder: false })).toEqual([]);
  });

  it("os quatro grupos, na ordem", () => {
    expect(ids(paletteResults("noite", data))).toEqual(["songs", "playlists"]);
    expect(ids(paletteResults("o", data))).toEqual(["songs", "playlists", "screens", "actions"]);
    expect(paletteResults("o", data).map((g) => g.title)).toEqual(["Músicas", "Playlists", "Telas", "Ações"]);
  });

  it("acha sem acento", () => {
    expect(keys(paletteResults("manha", data))).toContain("song:2");
    expect(keys(paletteResults("MANHÃ", data))).toContain("song:2");
    expect(keys(paletteResults("musicas", data))).toContain("action:folder");
    expect(keys(paletteResults("configuracoes", data))).toContain("screen:config");
  });

  it("os outros nomes das ações também acham", () => {
    expect(keys(paletteResults("spotify", data))).toEqual(["action:paste"]);
    expect(keys(paletteResults("escuro", data))).toEqual(["action:theme"]);
    expect(keys(paletteResults("arquivos", data))).toEqual(["action:folder"]);
  });

  it("todas as palavras, em qualquer campo", () => {
    const d = { ...data, songs: [song("3", "Mesa Para Dois", "Aurora", "Varanda")] };
    expect(keys(paletteResults("aurora mesa", d))).toEqual(["song:3"]);
    expect(keys(paletteResults("varanda dois", d))).toEqual(["song:3"]);
    expect(paletteResults("aurora noite", d)).toEqual([]);
  });

  it("começo do título vem primeiro", () => {
    const d = { ...data, songs: [song("a", "Sem Noite"), song("b", "Noite Sem Fim")] };
    expect(paletteResults("noite", d)[0].items[0].label).toBe("Noite Sem Fim");
  });

  it("ordena por começo do título, começo de palavra, título e o resto; empate na ordem da biblioteca", () => {
    const d = {
      ...data,
      songs: [
        song("artista", "Outra", "Noite"),
        song("meio", "Anoitecer"),
        song("palavra", "Sem (Noite)"),
        song("comeco", "Noite Sem Fim"),
        song("artista2", "Mais Uma", "Noite"),
        song("comeco2", "Noite Alta"),
      ],
    };
    expect(keys(paletteResults("noite", d).slice(0, 1))).toEqual([
      "song:comeco",
      "song:comeco2",
      "song:palavra",
      "song:meio",
      "song:artista",
      "song:artista2",
    ]);
  });

  it("busca de várias palavras conta o começo de palavra do título", () => {
    const d = { ...data, songs: [song("meio", "Bossem Fim"), song("palavra", "Noite Sem Fim")] };
    expect(keys(paletteResults("  sem   fim ", d))).toEqual(["song:palavra", "song:meio"]);
  });

  it("no máximo 6 músicas e 4 playlists", () => {
    const many: PaletteData = {
      songs: [...Array.from({ length: 10 }, (_, i) => song(`${i}`, `Anoitecer ${i}`)), song("melhor", "Noite")],
      playlists: Array.from({ length: 8 }, (_, i) => playlist(`Noite ${i}`)),
      folder: true,
    };
    const [songs, playlists] = paletteResults("noite", many);
    // o corte vem depois da ordem: a melhor está no fim da biblioteca
    expect(songs.items.map((i) => i.key)).toEqual(["song:melhor", "song:0", "song:1", "song:2", "song:3", "song:4"]);
    expect(playlists.items.map((i) => i.key)).toEqual(["playlist:Noite 0", "playlist:Noite 1", "playlist:Noite 2", "playlist:Noite 3"]);
  });

  it("leva o que a tela precisa para desenhar e agir", () => {
    const aurora = song("3", "Mesa Para Dois", "Aurora");
    const covers = ["a", "b"];
    const d: PaletteData = {
      songs: [aurora, song("4", "Mesa Vazia")],
      playlists: [{ name: "Mesa", label: "Mesa de bar", count: 1, covers }],
      folder: true,
    };
    const [songs, playlists] = paletteResults("mesa", d);
    expect(songs.items).toEqual([
      { key: "song:3", kind: "song", label: "Mesa Para Dois", sub: "Aurora", song: aurora },
      { key: "song:4", kind: "song", label: "Mesa Vazia", sub: "Artista desconhecido", song: d.songs[1] },
    ]);
    expect(playlists.items).toEqual([{ key: "playlist:Mesa", kind: "playlist", label: "Mesa de bar", sub: "1 música", name: "Mesa", covers }]);
    expect(paletteResults("baixar", d)[0].items).toEqual([
      { key: "action:paste", kind: "action", label: "Colar um link e baixar", action: "paste", icon: "link" },
    ]);
    expect(paletteResults("ajustes", d)[0].items).toEqual([{ key: "screen:config", kind: "screen", label: "Ajustes", view: "config", icon: "settings" }]);
  });

  it("nada achado devolve lista vazia", () => {
    expect(paletteResults("xyzw", data)).toEqual([]);
  });

  it("o texto sem acento de cada música é calculado uma vez só", () => {
    const d = { ...data, songs: [song("9", "Água de Março")] };
    const normalize = vi.spyOn(String.prototype, "normalize");
    paletteResults("agua", d);
    const first = normalize.mock.calls.length;
    normalize.mockClear();
    expect(keys(paletteResults("agua", d))).toEqual(["song:9"]);
    // título + artista + álbum e o título sozinho já estão guardados
    expect(normalize.mock.calls.length).toBe(first - 2);
    normalize.mockRestore();
  });
});

describe("stepActive", () => {
  it("stepActive dá a volta", () => {
    expect(stepActive(0, -1, 3)).toBe(2);
    expect(stepActive(2, 1, 3)).toBe(0);
    expect(stepActive(1, 1, 3)).toBe(2);
    expect(stepActive(0, 1, 0)).toBe(0);
  });
});
