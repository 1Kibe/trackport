import { useMemo, useState } from "react";
import { detectSource } from "../api";
import { classifyPaste, modKeys, type Paste, pageTextMessage } from "../lists/logic";
import type { usePlaylistUpdate } from "./PlaylistUpdate";

export const SPOTIFY = { name: "Spotify", color: "#1ED760" };
const MIXED = "Uma playlist por vez: cole o link de uma playlist ou a lista de músicas de uma playlist.";
const TOO_LONG = "A lista é grande demais: o limite é de 10.000 músicas e 1 MB de texto.";
const KEY = modKeys(typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent).main;

export type PasteStep = { kind: "link"; link: string } | { kind: "list" } | { kind: "notice"; message: string } | { kind: "none" };

/** O que Continuar (ou Importar) faz com o texto colado. `key`: a tecla do sistema (Ctrl ou ⌘). */
export function pasteStep(paste: Paste, key = KEY): PasteStep {
  if (paste.kind === "link") return { kind: "link", link: paste.link };
  if (paste.kind === "tracks") return { kind: "list" };
  if (paste.kind === "mixed") return { kind: "notice", message: MIXED };
  if (paste.kind === "page_text") return { kind: "notice", message: pageTextMessage(key) };
  if (paste.kind === "too_long") return { kind: "notice", message: TOO_LONG };
  return { kind: "none" };
}

/**
 * O que os campos de link (Início e Downloads) fazem com o texto: um link segue como sempre; duas ou
 * mais músicas do Spotify abrem a confirmação da lista; playlist com músicas (ou várias playlists) só
 * explica. O campo precisa ser um textarea: um input juntaria as linhas da lista ao colar.
 */
export function usePasteField(update: ReturnType<typeof usePlaylistUpdate>) {
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const paste = useMemo(() => classifyPaste(text), [text]);
  const source = paste.kind === "link" ? detectSource(paste.link) : paste.kind === "tracks" ? SPOTIFY : null;
  const busy = !!update.busy;

  function change(value: string) {
    setText(value);
    setNotice("");
    if (update.error) update.clearError();
  }

  /** `value`: o texto que acabou de chegar (link solto na janela), antes de o campo redesenhar */
  async function submit(value?: string) {
    if (busy) return;
    setNotice("");
    const step = pasteStep(value === undefined ? paste : classifyPaste(value));
    if (step.kind === "link") await update.run({ link: step.link });
    else if (step.kind === "list") update.openList({ text: value ?? text });
    else if (step.kind === "notice") setNotice(step.message);
  }

  return { text, setText, change, paste, source, busy, error: notice || update.error, submit };
}
