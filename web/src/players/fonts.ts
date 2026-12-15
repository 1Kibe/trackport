// As fontes das letras impressas nos players (título no CD, etiqueta da fita...). São desenhadas num
// OffscreenCanvas, no worker de desenho ou na página: cada lado carrega as suas, uma vez, e só quando um
// player precisa delas (este módulo só entra junto com o player).
import archivo700 from "@fontsource/archivo-narrow/files/archivo-narrow-latin-700-normal.woff2?url";
import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import geistLatinExt from "@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2?url";
import caveat500 from "@fontsource/caveat/files/caveat-latin-500-normal.woff2?url";
import caveat700 from "@fontsource/caveat/files/caveat-latin-700-normal.woff2?url";
import spaceMono400 from "@fontsource/space-mono/files/space-mono-latin-400-normal.woff2?url";
import spaceMono700 from "@fontsource/space-mono/files/space-mono-latin-700-normal.woff2?url";
import yellowtail from "@fontsource/yellowtail/files/yellowtail-latin-400-normal.woff2?url";

export interface FontSpec {
  family: string;
  url: string;
  weight?: string;
  unicodeRange?: string;
}

// os mesmos intervalos do @fontsource (latin e latin-ext)
const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/**
 * Geist (o texto do app) e Archivo Narrow (as letras pequenas e as circulares). Do Archivo, só o peso 700,
 * como nos mockups: os pedidos de 500, 600 ou 800 saem nele.
 */
export const DISC_FONTS: readonly FontSpec[] = [
  { family: "Geist Variable", url: geistLatin, weight: "100 900", unicodeRange: LATIN },
  { family: "Geist Variable", url: geistLatinExt, weight: "100 900", unicodeRange: LATIN_EXT },
  { family: "Archivo Narrow", url: archivo700, weight: "700" },
];

/**
 * As da fita, além dessas: Yellowtail (o título da Cristal), Caveat (a letra de mão da Gravada em casa; os pedidos
 * de 600 saem no 700, como nos mockups) e Space Mono (os números pequenos). Só o alfabeto latino, como nos mockups.
 */
export const TAPE_FONTS: readonly FontSpec[] = [
  ...DISC_FONTS,
  { family: "Yellowtail", url: yellowtail, weight: "400" },
  { family: "Caveat", url: caveat500, weight: "500" },
  { family: "Caveat", url: caveat700, weight: "600 700" },
  { family: "Space Mono", url: spaceMono400, weight: "400" },
  { family: "Space Mono", url: spaceMono700, weight: "700" },
];

type FontHost = { fonts?: FontFaceSet };

/** Onde as fontes valem: na página, `document.fonts`; no worker, `self.fonts`. */
export function fontHost(scope: { document?: FontHost; fonts?: FontFaceSet } = globalThis as { document?: FontHost }): FontHost {
  return scope.document?.fonts ? scope.document : scope;
}

const loaded = new Map<string, Promise<void>>();

/**
 * Carrega as fontes no lugar onde o canvas desenha (worker ou página). Fonte que não chega (sem rede,
 * navegador sem FontFace) não impede nada: o texto sai na fonte de reserva.
 */
export function loadFonts(specs: readonly FontSpec[], scope: FontHost = fontHost()): Promise<void> {
  const set = scope.fonts;
  if (!set || typeof FontFace !== "function") return Promise.resolve();
  return Promise.all(
    specs.map((s) => {
      const key = `${s.family}|${s.url}|${s.weight ?? ""}`;
      let p = loaded.get(key);
      if (!p) {
        const face = new FontFace(s.family, `url(${new URL(s.url, location.href).href})`, { weight: s.weight ?? "400", unicodeRange: s.unicodeRange });
        p = face.load().then(
          (f) => void set.add(f),
          () => undefined,
        );
        loaded.set(key, p);
      }
      return p;
    }),
  ).then(() => undefined);
}
