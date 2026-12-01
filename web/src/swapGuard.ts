// Regras do player durante a troca de áudio. No Windows um MP3 que está tocando (ou pré-carregado)
// não pode ser substituído: antes de pedir a troca o player para a música e solta o arquivo em
// TODOS os <audio> que podem segurá-lo, e só volta a tocá-la depois que a troca termina.
// Funções puras: testadas em swapGuard.test.ts. Quem as usa é o player (player.tsx) e o motor.

export const AUDIO_PATH = "/api/library/audio/";

export const BLOCKED_MESSAGE = "Esta música está sendo trocada. Espere terminar para tocar.";

/** Endereço do áudio de uma música. A versão (tamanho do arquivo + contador local) muda depois de
 * uma troca: sem isso o navegador reaproveitaria o arquivo antigo do cache (max-age de 1 hora). */
export function audioSrc(id: string, size: number | undefined, counter: number): string {
  return `${AUDIO_PATH}${encodeURIComponent(id)}?v=${size ?? 0}-${counter}`;
}

/** O id da música de um endereço de áudio; null se não for do TrackPort (blob, vazio...). */
export function songIdOfUrl(url: string): string | null {
  if (!url) return null;
  let path = url;
  try {
    path = new URL(url, "http://local.invalid").pathname;
  } catch {
    return null;
  }
  if (!path.startsWith(AUDIO_PATH)) return null;
  const id = path.slice(AUDIO_PATH.length);
  try {
    return id ? decodeURIComponent(id) : null;
  } catch {
    return null;
  }
}

/**
 * Quais decks soltar para a troca de `songId`: os que tocam ou pré-carregam essa música e também
 * os que seguram um endereço que não dá para identificar (blob ou outro), por segurança.
 */
export function decksToRelease(decks: { url: string }[], songId: string): number[] {
  const out: number[] = [];
  decks.forEach((d, i) => {
    if (!d.url) return;
    const id = songIdOfUrl(d.url);
    if (id === null || id === songId) out.push(i);
  });
  return out;
}

/**
 * O que fazer com os dois decks ao soltar `songId`. Se ela só estava terminando numa transição, a outra
 * (que já é a atual) continua tocando e a transição acaba na hora; se ela é a atual, tudo para.
 */
export function releasePlan(decks: { url: string }[], cur: number, fading: boolean, songId: string) {
  const release = decksToRelease(decks, songId);
  const current = release.includes(cur);
  const any = release.length > 0;
  return {
    release,
    current,
    pauseAll: fading && current,
    finishFade: fading && any && !current,
    dropNext: release.some((i) => i !== cur),
  };
}

export function isBlocked(blocked: ReadonlySet<string>, id: string | undefined | null): boolean {
  return !!id && blocked.has(id);
}
