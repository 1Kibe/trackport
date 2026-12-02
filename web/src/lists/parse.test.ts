import { describe, expect, it } from "vitest";
import raw from "../../../tests/fixtures/spotify_list_cases.json?raw";
import rawPage from "../../../tests/fixtures/spotify_page_text_cases.json?raw";
import { ListTooLong, looksLikePageText, MAX_BYTES, MAX_TRACKS, parseList, trackId } from "./parse";

interface Case {
  name: string;
  text: string;
  ids: string[];
  duplicates: number;
  invalid: string[];
}

const { cases } = JSON.parse(raw) as { cases: Case[] };
const pageCases = (JSON.parse(rawPage) as { cases: { name: string; text: string; page_text: boolean }[] }).cases;

describe("looksLikePageText: os mesmos exemplos do servidor", () => {
  it("tem exemplos para testar", () => {
    expect(pageCases.length).toBeGreaterThan(10);
  });

  for (const c of pageCases) {
    it(c.name, () => {
      expect(parseList(c.text).ids).toEqual([]); // exemplos de texto sem links de música
      expect(looksLikePageText(c.text)).toBe(c.page_text);
    });
  }
});

describe("parseList: os mesmos exemplos do servidor", () => {
  it("tem exemplos para testar", () => {
    expect(cases.length).toBeGreaterThan(20);
  });

  for (const c of cases) {
    it(c.name, () => {
      const got = parseList(c.text);
      expect(got.ids).toEqual(c.ids);
      expect(got.duplicates).toBe(c.duplicates);
      expect(got.invalid).toEqual(c.invalid);
    });
  }
});

describe("parseList: limites", () => {
  const id = (n: number) => String(n).padStart(22, "0");

  it("recusa mais de 1 MB de texto", () => {
    expect(() => parseList("x".repeat(MAX_BYTES + 1))).toThrow(ListTooLong);
    // conta bytes, e não caracteres: "é" ocupa 2
    expect(() => parseList("é".repeat(MAX_BYTES / 2 + 1))).toThrow(ListTooLong);
    expect(() => parseList("x".repeat(MAX_BYTES))).not.toThrow();
  });

  it("recusa mais músicas do que o limite, só quando pedido", () => {
    const text = Array.from({ length: MAX_TRACKS + 1 }, (_, i) => `spotify:track:${id(i)}`).join("\n");
    expect(() => parseList(text, MAX_TRACKS)).toThrow(ListTooLong);
    expect(parseList(text).ids).toHaveLength(MAX_TRACKS + 1);
  });

  it("lê o id só de links de música", () => {
    expect(trackId(`https://open.spotify.com/intl-pt/track/${id(7)}?si=abc`)).toBe(id(7));
    expect(trackId(`https://open.spotify.com/playlist/${id(7)}`)).toBeNull();
    expect(trackId(`https://open.spotify.com/track/${id(7)}?x=https://outro.test`)).toBeNull();
  });
});
