import { expect, it } from "vitest";
import type { LibrarySong } from "../types";
import { pasteFromClipboard, recentSongs } from "./pasteLogic";

const song = (id: string, added: number): LibrarySong => ({ id, file: `${id}.mp3`, title: id, artist: "", album: "", duration: 1, size: 1, added, has_cover: false });

it("cola o texto aparado", async () => expect(await pasteFromClipboard(async () => "  https://open.spotify.com/x \n")).toBe("https://open.spotify.com/x"));
it("negado: null, sem lançar", async () =>
  expect(
    await pasteFromClipboard(async () => {
      throw new DOMException("denied", "NotAllowedError");
    }),
  ).toBeNull());
it("leitura que lança de forma síncrona: null", async () =>
  expect(
    await pasteFromClipboard(() => {
      throw new Error("sem API");
    }),
  ).toBeNull());
it("vazio: null", async () => expect(await pasteFromClipboard(async () => "   ")).toBeNull());
it("baixadas há pouco: mais novas primeiro, no máximo n, sem mexer na lista", () => {
  const all = [song("a", 1), song("b", 3), song("c", 2)];
  expect(recentSongs(all, 2).map((s) => s.id)).toEqual(["b", "c"]);
  expect(all.map((s) => s.id)).toEqual(["a", "b", "c"]);
});
