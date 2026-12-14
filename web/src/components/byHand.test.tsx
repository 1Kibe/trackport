import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Library, LibraryPlaylist, LibrarySong, PlaylistCheck } from "../types";

const lib = vi.hoisted(() => ({ data: null as Library | null }));
vi.mock("../library", () => ({
  useLibrary: () => ({ data: lib.data, byId: new Map((lib.data?.songs ?? []).map((s) => [s.id, s])), reload: async () => {}, setOpen: () => {} }),
}));
// a moldura usa portal, que o renderToStaticMarkup não desenha
vi.mock("./AudioChoice", () => ({
  DialogShell: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
  DialogScroll: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { IgnoredNote } from "./IgnoredNote";
import { PlaylistPicker } from "./PlaylistPicker";
import { songMenuItems } from "./SongMenu";
import { UndoCard } from "./UndoNotice";
import { hideUndo, showUndo, subscribeUndo, UNDO_MS, type UndoView } from "./undo";
import { destOf, WhereToSave } from "./WhereToSave";

const noop = () => {};
const song = { id: "0001", file: "Banda - Uma.mp3", title: "Uma", artist: "Banda", album: "", duration: 60, size: 1, added: 0, has_cover: false } as LibrarySong;
const playlist = (name: string, songs: string[]) => ({ name, songs, source: "", updated_at: null, failed: [] }) as LibraryPlaylist;
const library = (...playlists: LibraryPlaylist[]) => ({ root: "", all_songs_dir: "", songs: [song], playlists, favorites: [] }) as Library;
/** a marca de abertura do primeiro elemento que casa com `re` */
const tag = (html: string, re: RegExp) => html.match(re)?.[0] ?? "";

beforeEach(() => {
  lib.data = library(playlist("Noites", ["0001"]), playlist("Estrada", ["0002", "0003"]));
});

describe("menu da música", () => {
  const items = (removeFromPlaylist?: () => void, openPlaylists: () => void = noop) =>
    songMenuItems({ song, fav: false, canSwap: true, playNext: noop, addToQueue: noop, toggleFavorite: noop, openPlaylists, removeFromPlaylist, openSwap: noop, openDetails: noop });

  it("Adicionar a uma playlist vem depois das favoritas e abre outra tela no próprio menu", () => {
    const open = vi.fn();
    const list = items(undefined, open);
    const at = list.findIndex((i) => i.label === "Adicionar a uma playlist");
    expect(list[at - 1].label).toBe("Adicionar às favoritas");
    expect(list.filter((i) => i.more).map((i) => i.label)).toEqual(["Adicionar a uma playlist"]);
    list[at].run();
    expect(open).toHaveBeenCalledOnce();
  });
  it("Tirar desta playlist só aparece para a música que a pessoa pôs", () => {
    expect(items().map((i) => i.label)).not.toContain("Tirar desta playlist");
    expect(items(noop).map((i) => i.label)).toContain("Tirar desta playlist");
  });
});

describe("lista de playlists do menu", () => {
  const render = (onBack?: () => void) => renderToStaticMarkup(<PlaylistPicker song={song} onBack={onBack} onPick={noop} onCreate={async () => ""} />);
  it("Nova playlist vem primeiro, e a que já tem a música não pode ser escolhida", () => {
    const html = render(noop);
    expect(html.indexOf("Nova playlist")).toBeLessThan(html.indexOf("Noites"));
    const rows = html.split("<li>").slice(1);
    expect(rows[0]).toContain("Noites");
    expect(rows[0]).toContain("Já está nesta playlist");
    expect(tag(rows[0], /<button[^>]*>/)).toContain("disabled");
    expect(rows[1]).toContain("2 músicas");
    expect(tag(rows[1], /<button[^>]*>/)).not.toContain("disabled");
  });
  it("voltar só no computador (no celular a folha fecha arrastando)", () => {
    expect(render(noop)).toContain("pick-back");
    expect(render()).not.toContain("pick-back");
  });
  it("sem nenhuma playlist ainda, só Nova playlist", () => {
    lib.data = library();
    expect(render()).toContain("Nova playlist");
    expect(render()).not.toContain("pick-list");
  });
});

describe("Onde guardar?", () => {
  const check = { link: "x", name: "Uma", exists: false, total: 1, added: [], retry: [], removed: [], kept: 0, truncated: false, single: true, title: "Uma", artist: "Banda", duration: 61 } as PlaylistCheck;
  const render = (over: Partial<Parameters<typeof WhereToSave>[0]> = {}) =>
    renderToStaticMarkup(<WhereToSave check={check} opener={null} busy={false} error="" onClose={noop} onConfirm={noop} {...over} />);

  it("começa em Sem playlist, pronta para baixar", () => {
    const html = render();
    expect(html).toContain("Onde guardar?");
    expect(tag(html, /<input[^>]*value="loose"[^>]*>/)).toContain("checked");
    expect(html).toContain("Fica em Todas as músicas");
    expect(tag(html, /<button[^>]*btn-primary[^>]*>/)).not.toContain("disabled");
    expect(html).toContain("Banda · 1:01");
  });
  it("sem playlists ainda, a opção de escolher uma não aparece", () => {
    expect(render()).toContain("Numa playlist");
    lib.data = library();
    expect(render()).not.toContain("Numa playlist");
  });
  it("o erro do servidor aparece na janela", () => {
    expect(render({ error: "Já existe uma playlist com esse nome." })).toMatch(/role="alert"[^>]*>.*Já existe uma playlist com esse nome\./);
  });
  it("o pedido: solta, numa playlist ou numa nova; nada enquanto falta escolher", () => {
    expect(destOf("loose", "Noites", "Nova")).toEqual({ loose: true });
    expect(destOf("existing", "Noites", "")).toEqual({ playlist: "Noites" });
    expect(destOf("existing", "", "")).toBeNull();
    expect(destOf("new", "", "  Nova  ")).toEqual({ new_playlist: "Nova" });
    expect(destOf("new", "Noites", "   ")).toBeNull();
  });
});

describe("músicas ignoradas na playlist", () => {
  const songs = [{ id: "a", title: "Uma", artist: "Banda" }];
  it("uma linha com a conta; fechada, não lista as músicas", () => {
    const html = renderToStaticMarkup(<IgnoredNote songs={songs} onChoose={noop} />);
    expect(html).toContain("1 música ignorada");
    expect(html).toMatch(/aria-expanded="false"[^>]*>Ver</);
    expect(html).not.toContain("Escolher áudio");
  });
  it("sem nenhuma, nada aparece", () => {
    expect(renderToStaticMarkup(<IgnoredNote songs={[]} onChoose={noop} />)).toBe("");
  });
});

describe("aviso com Desfazer", () => {
  it("dois cliques seguidos desfazem uma vez só", () => {
    const undo = vi.fn();
    let seen: UndoView | null = null;
    const stop = subscribeUndo((v) => {
      seen = v ?? seen;
    });
    showUndo({ text: "Adicionada a Noites", undo });
    const shown = seen as UndoView | null;
    shown?.undo?.();
    shown?.undo?.();
    hideUndo();
    stop();
    expect(undo).toHaveBeenCalledOnce();
  });
  it("mostra Desfazer só quando há o que desfazer", () => {
    const html = (view: UndoView) => renderToStaticMarkup(<UndoCard view={view} from={0} />);
    expect(html({ text: "Adicionada a Noites", undo: noop })).toContain("Desfazer");
    expect(html({ text: "Já está em Noites" })).not.toContain("Desfazer");
  });
  it("some sozinho, e um aviso novo reinicia a contagem", () => {
    vi.useFakeTimers();
    const seen: (string | null)[] = [];
    const stop = subscribeUndo((v) => seen.push(v?.text ?? null));
    showUndo({ text: "um" });
    vi.advanceTimersByTime(UNDO_MS - 1);
    showUndo({ text: "dois" });
    vi.advanceTimersByTime(UNDO_MS - 1);
    expect(seen).toEqual(["um", "dois"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["um", "dois", null]);
    showUndo({ text: "três" });
    hideUndo();
    vi.advanceTimersByTime(UNDO_MS);
    expect(seen).toEqual(["um", "dois", null, "três", null]);
    stop();
    vi.useRealTimers();
  });
});
