/**
 * Lista colada de músicas do Spotify: as mesmas regras do servidor (src/trackport/sources/spotify_list.py),
 * só para a contagem ao vivo. Quem decide é o servidor; os dois testam os mesmos exemplos
 * (tests/fixtures/spotify_list_cases.json).
 *
 * Só vale `https://open.spotify.com/[intl-xx/]track/<id>` e `spotify:track:<id>`, com id de 22 letras ou
 * números. Nada do que foi colado é acessado: o servidor monta o endereço só com o id.
 */

export const MAX_BYTES = 1_048_576; // tamanho do texto, em bytes UTF-8
export const MAX_TRACKS = 10_000; // músicas diferentes

const ID = "[A-Za-z0-9]{22}";
const TRACK = new RegExp(`^https://open\\.spotify\\.com/(?:intl-[a-z]{2}/)?track/(${ID})([?#][\\s\\S]*)?$`);
const URI = new RegExp(`^spotify:track:(${ID})$`);
const LINES = /\r\n|\r|\n/;
const SPLIT = /[ \t 　]+/;
const SEPARATORS = " \t 　";

export class ListTooLong extends Error {}

export interface ParsedList {
  /** em ordem, sem repetir */
  ids: string[];
  /** ocorrências a mais (as repetidas ignoradas) */
  duplicates: number;
  /** o texto de cada linha que não é música */
  invalid: string[];
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function strip(line: string): string {
  let start = 0;
  let end = line.length;
  while (start < end && SEPARATORS.includes(line[start])) start++;
  while (end > start && SEPARATORS.includes(line[end - 1])) end--;
  return line.slice(start, end);
}

function looksLikeAddress(token: string): boolean {
  const low = token.toLowerCase();
  return token.includes("://") || low.startsWith("spotify:") || low.startsWith("mailto:") || low.includes("open.spotify.com");
}

/** O id da música do pedaço, ou null. Depois de ? ou #, outro endereço colado invalida o pedaço todo. */
export function trackId(token: string): string | null {
  const m = token.match(TRACK);
  if (m) {
    const tail = (m[2] ?? "").toLowerCase();
    return tail.includes("://") || tail.includes("spotify:") ? null : m[1];
  }
  const u = token.match(URI);
  return u ? u[1] : null;
}

/**
 * Os ids das músicas do texto, em ordem e sem repetir, quantas eram repetidas e as linhas que não servem.
 * ListTooLong se o texto passar de 1 MB ou (com maxTracks) se houver mais músicas diferentes que isso.
 */
export function parseList(text: string, maxTracks?: number): ParsedList {
  if (text.length > MAX_BYTES || byteLength(text) > MAX_BYTES) throw new ListTooLong();
  if (text.startsWith("﻿")) text = text.slice(1);
  const result: ParsedList = { ids: [], duplicates: 0, invalid: [] };
  const seen = new Set<string>();
  for (const line of text.split(LINES)) {
    const found: string[] = [];
    let foreign = false;
    for (const token of line.split(SPLIT)) {
      if (!token) continue;
      const id = trackId(token);
      if (id) found.push(id);
      else if (looksLikeAddress(token)) foreign = true;
    }
    if (foreign || found.length === 0) {
      const stripped = strip(line);
      if (stripped) result.invalid.push(stripped); // linha em branco não conta
      continue;
    }
    for (const id of found) {
      if (seen.has(id)) {
        result.duplicates++;
        continue;
      }
      seen.add(id);
      result.ids.push(id);
      if (maxTracks !== undefined && result.ids.length > maxTracks) throw new ListTooLong();
    }
  }
  return result;
}

// texto de página: palavras do menu do Spotify (cada grupo conta uma vez) e durações como 3:41
const PAGE_WORDS = [["spotify"], ["premium"], ["início", "inicio"], ["buscar"], ["sua biblioteca", "your library", "tu biblioteca"]];
const DURATION = /\b\d{1,2}:[0-5]\d\b/g;
const PAGE_MIN_LINES = 3;
const PAGE_MIN_DURATIONS = 3;

/**
 * O texto parece o da página do Spotify (o que o Ctrl+A copia no navegador) e não uma lista de links: 3 ou mais
 * linhas com texto e sinais da página (pelo menos 2 palavras do menu diferentes, ou 3 durações de música, ou 1
 * palavra do menu e 1 duração). Só se pergunta quando o texto não tem música nenhuma. As mesmas regras do
 * servidor, com os mesmos exemplos (tests/fixtures/spotify_page_text_cases.json).
 */
export function looksLikePageText(text: string): boolean {
  let lines = 0;
  for (const line of text.split(LINES)) if (strip(line)) lines++;
  if (lines < PAGE_MIN_LINES) return false;
  const low = text.toLowerCase();
  const words = PAGE_WORDS.filter((group) => group.some((word) => low.includes(word))).length;
  const durations = (low.match(DURATION) ?? []).length;
  return words >= 2 || durations >= PAGE_MIN_DURATIONS || (words >= 1 && durations >= 1);
}

/** O link público da música, montado só com o id. */
export function trackUrl(id: string): string {
  return `https://open.spotify.com/track/${id}`;
}
