import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { LibrarySong } from "../types";
import { SongRow, type RowProps } from "./Library";

const SONG: LibrarySong = { id: "a1", file: "a.mp3", title: "Manhã Vermelha", artist: "Kaio Nami", album: "", duration: 199, size: 510_000, added: 0, has_cover: false };
const props: RowProps = { song: SONG, n: 3, state: 0, favorite: false, extra: undefined, onPlay: () => {}, onMenu: () => {} };

it("sem coluna de número; capa com play por cima", () => {
  const html = renderToStaticMarkup(<SongRow {...props} />);
  expect(html).not.toContain("track-n");
  expect(html).toMatch(/class="track-cover"[^]*class="cover-play"/);
});
it("tocando: barras sobre a capa", () => {
  const html = renderToStaticMarkup(<SongRow {...props} state={2} />);
  expect(html).toMatch(/class="track-cover is-current"[^]*class="eq"[^]*<i><\/i><i><\/i><i><\/i>/);
});
it("pausada: barras paradas", () => {
  const html = renderToStaticMarkup(<SongRow {...props} state={1} />);
  expect(html).toContain("is-paused");
});
it("teclado e acessibilidade continuam", () => {
  const html = renderToStaticMarkup(<SongRow {...props} />);
  expect(html).toContain('role="button"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain(`aria-label="Tocar ${SONG.title}, de ${SONG.artist}"`);
});

import { renderPhone } from "../components/phoneTest";

it("celular com onNext: a linha leva data-swipe e o fundo da ação", () => {
  const html = renderPhone(<SongRow {...props} onNext={() => {}} />);
  expect(html).toContain("data-swipe");
  expect(html).toContain("track-action");
  expect(html).toContain("Tocar a seguir");
});
it("desktop: nenhuma marcação a mais", () => {
  const html = renderToStaticMarkup(<SongRow {...props} onNext={() => {}} />);
  expect(html).not.toContain("data-swipe");
  expect(html).not.toContain("track-action");
});
