import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReviewContext, type ReviewCtx } from "../review/context";
import type { ReviewItem } from "../types";
import { renderPhone } from "./phoneTest";
import { SwapNotices } from "./SwapNotices";

const item = (over: Partial<ReviewItem>): ReviewItem => ({
  type: "swap",
  id: "a",
  title: "Música Falsa",
  artist: "Artista",
  album: "",
  duration: 200,
  cover_url: "",
  origin: null,
  playlists: [],
  options: [],
  state: "downloading",
  progress: 0.46,
  error: "",
  ...over,
});

function render(items: ReviewItem[], draw: (node: React.ReactElement) => string) {
  const value = { items, local: true, swapDialogFor: null, hiddenNotices: new Set<string>() } as unknown as ReviewCtx;
  vi.stubGlobal("location", { hash: "#/inicio" });
  try {
    return draw(
      <ReviewContext.Provider value={value}>
        <SwapNotices />
      </ReviewContext.Provider>,
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("avisos de troca", () => {
  it("no desktop, o andamento tem barra e o resultado é dispensado por um X com nome", () => {
    expect(render([item({})], renderToStaticMarkup)).toContain("swap-notice-bar");
    const done = render([item({ state: "done" })], renderToStaticMarkup);
    expect(done).toMatch(/class="link-btn swap-notice-x" aria-label="Dispensar"/);
    expect(done).toContain("swap-notice glass");
  });
  it("no celular continua igual: sem o vidro do desktop", () => {
    const html = render([item({})], renderPhone);
    expect(html).toContain("swap-notice-bar");
    expect(html).not.toContain("glass");
  });
});
