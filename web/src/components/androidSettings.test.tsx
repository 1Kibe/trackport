import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "../types";
import { Favorites } from "./Favorites";
import { FolderSetting } from "./FolderSetting";
import type { usePlaylistUpdate } from "./PlaylistUpdate";

// No celular não há linha de comando, seletor de pastas nem navegador de onde ler a sessão do
// YouTube: os textos e as opções do computador não podem aparecer lá.

const device = vi.hoisted(() => ({ android: false }));
vi.mock("../android", () => ({
  get ANDROID() {
    return device.android;
  },
}));

afterEach(() => {
  device.android = false;
});

const settings: Settings = {
  output_dir: "/storage/emulated/0/Music/TrackPort",
  output_locked: false,
  output_editable: false,
  default_output_dir: "",
  all_songs_dir: "/storage/emulated/0/Music/TrackPort/Todas as músicas",
  can_pick_folder: false,
  bitrate: "0",
  workers: 4,
  youtube: { browser: "", editable: false, locked: false, browsers: {} },
};

const update = { busy: null } as unknown as ReturnType<typeof usePlaylistUpdate>;
const noop = () => undefined;

describe("pasta das músicas", () => {
  it("no celular, diz que a pasta é fixa e como ficam as playlists", () => {
    device.android = true;
    const html = renderToStaticMarkup(<FolderSetting settings={settings} onChange={noop} />);
    expect(html).toContain("No celular, a pasta das músicas é fixa.");
    expect(html).toContain(".m3u8");
    expect(html).not.toContain("computador");
    expect(html).not.toContain("<input");
  });

  it("o caminho só quebra de linha depois das barras", () => {
    device.android = true;
    const dir = "/storage/emulated/0/Android/data/app.trackport/files/Music/TrackPort";
    const html = renderToStaticMarkup(
      <FolderSetting settings={{ ...settings, output_dir: dir }} onChange={noop} />,
    );
    expect(html).toContain("app.trackport/<wbr/></span>");
    expect(html).toContain("/<wbr/>");
    expect(html.replace(/<\/?(span|wbr)[^>]*>/g, "")).toContain(dir);
  });

  it("no computador, sem poder editar, manda abrir o TrackPort onde ele roda", () => {
    const html = renderToStaticMarkup(<FolderSetting settings={settings} onChange={noop} />);
    expect(html).toContain("Para mudar, abra o TrackPort no computador onde ele está rodando.");
  });
});

describe("Não tem um link?", () => {
  const render = () =>
    renderToStaticMarkup(<Favorites settings={settings} update={update} onConfigure={noop} onFocusLink={noop} />);

  it("no celular, sem a opção das Curtidas do YouTube Music (a aba da sessão não existe lá)", () => {
    device.android = true;
    const html = render();
    expect(html).not.toContain("Curtidas do YouTube Music");
    expect(html).toContain("Curtidas do Spotify");
    expect(html).toContain("Favoritas do Deezer");
  });

  it("no computador, as quatro opções", () => {
    expect(render()).toContain("Curtidas do YouTube Music");
  });
});
