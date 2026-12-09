// O link solto na janela: o que vale do que foi arrastado e a entrega ao campo do Início, que segue o
// mesmo caminho de quem colou e apertou Continuar. Sem React, para testar.
import { extractLink } from "./android";
import { classifyPaste } from "./lists/logic";

/** evento no `window`: há um texto esperando o campo do Início (ver `takeLink`) */
export const LINK_EVENT = "tp:link";

/** o texto pronto para o campo do Início (link sozinho, ou a lista como veio); null se não veio texto */
export function linkText(plain: string, uriList = ""): string | null {
  const text = plain.trim();
  const kind = classifyPaste(text).kind;
  // lista e casos que o campo explica: o texto vai inteiro
  if (kind === "tracks" || kind === "mixed" || kind === "page_text" || kind === "too_long") return text;
  // no uri-list, as linhas com # são comentários
  const uri = uriList.split(/\r\n|\r|\n/).find((line) => line.trim() && !line.startsWith("#"))?.trim() ?? "";
  return extractLink(text) ?? extractLink(uri) ?? (text || uri || null);
}

/** há um link reconhecido ou uma lista de músicas (o que pode começar sozinho) */
export function startsDownload(text: string): boolean {
  return extractLink(text) !== null || classifyPaste(text).kind === "tracks";
}

/** arraste de link ou de texto; arquivos ficam como o navegador trata */
export function acceptsDrag(types: readonly string[]): boolean {
  return (types.includes("text/uri-list") || types.includes("text/plain")) && !types.includes("Files");
}

let pending: string | null = null;

/** guarda o texto e avisa; "" só pede o foco no campo */
export function sendLink(text: string): void {
  pending = text; // o campo pode não estar montado ainda: ele pega ao montar
  window.dispatchEvent(new Event(LINK_EVENT));
}

/** pega o que está guardado, uma vez; null se não há nada */
export function takeLink(): string | null {
  const text = pending;
  pending = null;
  return text;
}
