// Link do YouTube que aponta para um vídeo DENTRO de uma lista (`watch?v=X&list=...` ou
// `youtu.be/X?list=...`): antes de importar, a pessoa escolhe entre só a música e a lista toda.
// O servidor não decide isso: ele importaria a lista inteira (ou o Mix sem fim).

export interface ListChoice {
  /** Mix = rádio automática do YouTube (RD..., menos RDCLAK); playlist = qualquer outra lista */
  kind: "mix" | "playlist";
  /** o link só do vídeo, para o botão "Só esta música" */
  single: string;
}

const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);

/** A escolha a oferecer para esse link, ou null se ele não é de um vídeo dentro de uma lista. */
export function listChoice(link: string): ListChoice | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!HOSTS.has(host) || !["http:", "https:"].includes(url.protocol)) return null;
  const list = url.searchParams.get("list") ?? "";
  if (!list) return null;
  const video = host === "youtu.be" ? url.pathname.split("/")[1] : url.pathname === "/watch" ? (url.searchParams.get("v") ?? "") : "";
  if (!video || !/^[\w-]+$/.test(video)) return null;
  // Curtidas (LM no YouTube Music, LL no YouTube): o servidor tem o próprio fluxo
  if (list === "LM" || list === "LL") return null;
  const mix = list.startsWith("RD") && !list.startsWith("RDCLAK");
  return { kind: mix ? "mix" : "playlist", single: `https://www.youtube.com/watch?v=${video}` };
}
