import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderPhone } from "../components/phoneTest";
import type { LibraryPlaylist, LibrarySong, LibraryStats } from "../types";
import { Library, SongList } from "./Library";
import source from "./Library.tsx?raw";

const fake = vi.hoisted(() => ({ lib: {} as Record<string, unknown> }));
vi.mock("../library", () => ({ FAVORITES: "__favoritas__", useLibrary: () => fake.lib }));
vi.mock("../player", () => ({ usePlayer: () => ({ current: null, playing: false, playList: () => {}, playNext: () => {} }), shuffled: (x: unknown) => x }));
vi.mock("../review/context", () => ({ useReview: () => ({ byPlaylist: new Map(), waiting: [], total: 0 }) }));
vi.mock("../refresh/useRefresh", () => ({ useRefresh: () => ({ state: { state: "idle" }, busy: "", hidden: false }) }));
vi.mock("../components/PlaylistUpdate", () => ({ usePlaylistUpdate: () => ({ busy: "", error: "", dialog: null, run: () => {}, openList: () => {} }) }));
vi.mock("../components/SongMenu", () => ({ useSongMenu: () => ({ openAt: () => {}, element: null }) }));
// o menu ⋯ usa um portal, que o render de servidor não aceita
vi.mock("react-dom", () => ({ createPortal: () => null }));
vi.stubGlobal("document", { body: {} });

const song = (id: string, title: string): LibrarySong => ({ id, file: `${id}.mp3`, title, artist: "Kaio", album: "", duration: 600, size: 1024 ** 2, added: 0, has_cover: false });
const SONGS = [song("a", "Manhã"), song("b", "Noite")];
const playlist = (name: string, songs: string[]): LibraryPlaylist => ({ name, songs, source: "", updated_at: 1, failed: [] });

function library({ songs = SONGS, playlists = [playlist("Galeria", ["a"])], favorites = [] as string[], stats = null as LibraryStats | null, open = null as string | null } = {}) {
  const byId = new Map(songs.map((s) => [s.id, s]));
  fake.lib = {
    data: { root: "", all_songs_dir: "", songs, playlists, favorites },
    error: "",
    byId,
    favorites: new Set(favorites),
    stats,
    open,
    setOpen: () => {},
    reload: async () => {},
    reloadStats: async () => {},
    toggleFavorite: async () => {},
    songsOf: (name: string) => (playlists.find((p) => p.name === name)?.songs ?? []).map((id) => byId.get(id)!),
    playlist: (name: string) => playlists.find((p) => p.name === name),
    byFile: () => undefined,
  };
}
const screen = <Library local trash onCreated={() => {}} />;
const desktop = () => renderToStaticMarkup(screen);
/** Os textos dos elementos, na ordem, entre os marcadores pedidos. */
const order = (html: string, marks: string[]) => marks.map((m) => html.indexOf(m));
const sorted = (n: number[]) => [...n].sort((a, b) => a - b);

beforeEach(() => library());

describe("Biblioteca no desktop", () => {
  it("cabeçalho: contagem inteira e as ações na ordem do mockup, sem campo de busca", () => {
    const html = desktop();
    expect(html).toContain("2 músicas · 1 playlist · 20 min · 2 MB");
    const at = order(html, ['aria-label="Atualizar tudo"', 'aria-label="Abrir pasta"', 'aria-label="Tocar em ordem aleatória"', 'aria-label="Tocar"']);
    expect(at).not.toContain(-1);
    expect(at).toEqual(sorted(at));
    expect(html).not.toContain("search-field");
    expect(html).not.toContain("<input");
  });

  it("chips à mostra e a ordenação à direita", () => {
    const html = desktop();
    const chips = html.slice(html.indexOf('class="library-filters"'), html.indexOf('class="library-sort"'));
    const labels = [...chips.matchAll(/class="chip-text">([^<]*)/g)].map((m) => m[1].trim());
    expect(labels).toEqual(["Todas", "Galeria", "Favoritas", "Recentes", "Mais tocadas"]);
    expect(chips).not.toContain("chip-select");
    expect(html).toContain('aria-label="Ordenar as músicas: Recentes"');
  });

  it("estante de playlists, título “Músicas”, tabela e rodapé, nessa ordem", () => {
    const html = desktop();
    const at = order(html, ['class="shelf-section"', "Ver todas", "<h2>Músicas</h2>", "track-head", 'aria-label="Músicas"', "library-foot"]);
    expect(at).not.toContain(-1);
    expect(at).toEqual(sorted(at));
    const head = html.match(/class="track track-head[^]*?<\/div>/)![0];
    const words = `<div ${head}`.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean);
    expect(words).toEqual(["Título", "Playlist", "Adicionada", "Duração"]);
    // os títulos das colunas ordenam (a Playlist não)
    expect([...head.matchAll(/aria-label="(Ordenar por [^"]*)"/g)].map((m) => m[1])).toEqual(["Ordenar por título", "Ordenar por adicionada", "Ordenar por duração"]);
    // cada música com a playlist dela; sem playlist e sem data, traço
    expect([...html.matchAll(/class="track-playlist"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(["Playlist", "Galeria", "—"]);
    expect([...html.matchAll(/class="track-added num">([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(["—", "—"]);
    expect(html).toContain('class="library-foot small faint num">2 músicas · 20 min · 2 MB<');
  });

  it("a tabela não usa as classes do cartão que rola sozinho (e que esconde o cabeçalho)", () => {
    expect(desktop()).toContain('class="list-card library-list"');
  });

  it("playlist aberta: sem chips nem estante; o menu ⋯ vem antes do aleatório e do tocar", () => {
    library({ open: "Galeria" });
    const html = desktop();
    expect(html).not.toContain("library-filters");
    expect(html).not.toContain("shelf-section");
    expect(html).toContain("<h2>Músicas</h2>");
    const at = order(html, ['aria-label="Mais opções de Galeria"', 'aria-label="Tocar em ordem aleatória"', 'aria-label="Tocar"']);
    expect(at).not.toContain(-1);
    expect(at).toEqual(sorted(at));
  });

  it("sem favoritas e sem estatísticas: a estante não quebra nem mostra mosaico vazio", () => {
    library({ playlists: [playlist("Vazia", [])] });
    const html = desktop();
    expect(html).toContain('aria-label="Favoritas, 0 músicas"');
    expect(html).not.toContain('aria-label="Recentes, ');
    expect(html).not.toContain('aria-label="Mais tocadas, ');
    expect(html).toMatch(/aria-label="Vazia, 0 músicas"[^>]*><span class="shelf-art shelf-mosaic shelf-one"[^>]*><i class="shelf-cover-tile"/);
  });

  it("biblioteca vazia: só o aviso", () => {
    library({ songs: [], playlists: [] });
    const html = desktop();
    expect(html).toContain("Nenhuma música ainda");
    expect(html).not.toContain("shelf-section");
    expect(html).not.toContain("track-head");
    expect(html).not.toContain("library-foot");
    expect(html).not.toContain('aria-label="Tocar"');
  });

  it("nas mais tocadas, a coluna da data conta as vezes", () => {
    const html = renderToStaticMarkup(<SongList songs={SONGS} extra={(s) => (s.id === "a" ? "7" : "2")} context="Mais tocadas" />);
    expect(html).toContain(">Vezes</span>");
    // a marca que segura a coluna na área estreita (desk.css); sem a contagem, não há
    expect(html).toContain('class="song-list has-count"');
    expect(desktop()).toContain('class="song-list"');
    expect(html).not.toContain(">Adicionada</span>");
    expect([...html.matchAll(/class="track-added num">([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(["7", "2"]);
  });

  it("trocar de playlist ou de aba volta a área ao topo; no celular não", () => {
    expect(source).toMatch(/useLayoutEffect\(\(\) => \{\s*if \(!phone\) resetViewScroll\(root\.current\);\s*\}, \[open, tab, phone\]\)/);
  });
});

describe("Biblioteca no celular: nada do desktop", () => {
  it("o cartão, o filtro e o rodapé de hoje", () => {
    const html = renderPhone(screen);
    expect(html).toContain('class="panel list-card  job library-list"');
    expect(html).toContain("Filtrar a biblioteca");
    expect(html).not.toContain("library-filters");
    expect(html).not.toContain("Ordenar as músicas");
    expect(html).not.toContain("track-playlist");
    expect(html).toContain("Tamanho</span>");
  });
});
