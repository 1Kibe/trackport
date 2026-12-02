// O link de antes de uma playlist que hoje vem de uma lista colada: só para mostrar e copiar.
import type { LibraryPlaylist } from "../types";

/** `source` de uma playlist que veio de uma lista colada (o mesmo LIST_SOURCE de `trackport.sources`). */
export const LIST_SOURCE = "lista:spotify";

/** O link de antes, se a playlist hoje vem da lista colada e ele foi guardado; senão, vazio. */
export function previousLink(playlist: Pick<LibraryPlaylist, "source" | "previous_source"> | null | undefined): string {
  if (!playlist || playlist.source.trim() !== LIST_SOURCE) return "";
  return (playlist.previous_source ?? "").trim();
}

/** O link em texto curto, sem "https://" e "www."; o que não couber a tela corta com reticências. */
export function shortLink(link: string): string {
  return link.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
}

/** Copia o texto; false se não deu. Fora de um contexto seguro (a interface aberta pela rede, em http) não
 *  há `navigator.clipboard`, e a cópia usa um campo escondido. Nada abre nem lê o link. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // sem permissão: tenta o campo escondido
  }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
