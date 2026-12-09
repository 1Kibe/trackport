// Atalhos de teclado numa função pura: o que a tecla pede, conforme onde está o foco. O player.tsx age;
// janelas e menus cuidam do próprio Esc.

/** evento no `window` que pede a busca (Ctrl+K); quem a abre chama `preventDefault` */
export const OPEN_PALETTE = "tp:open-palette";
/** evento no `window` que fecha o Tocando agora (quem navega por cima dele dispara) */
export const CLOSE_FULLSCREEN = "tp:close-fullscreen";

export type Action = "toggle" | "prev" | "next" | "back" | "forward" | "volumeUp" | "volumeDown" | "mute" | "palette" | "close";
/** onde está o foco: campo de texto, controle deslizante, botão, escolha (rádio, caixa) ou a página */
export type KeyTarget = "text" | "range" | "button" | "choice" | "page";
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  target: KeyTarget;
}

export function keyAction(e: KeyPress): Action | null {
  const { key, target } = e;
  // num campo de texto as teclas são dele; Alt é do navegador (Alt+← volta a página)
  if (target === "text" || e.altKey) return null;
  if (e.ctrlKey || e.metaKey) return key.toLowerCase() === "k" && !e.shiftKey && !e.repeat ? "palette" : null;
  if (key === "Escape") return "close";
  if (key === "m" || key === "M") return e.repeat ? null : "mute";
  // o botão e a escolha em foco já usam o espaço
  if (key === " ") return e.repeat || target === "button" || target === "choice" ? null : "toggle";
  // as setas são do controle deslizante e da escolha em foco
  if (target !== "page" && target !== "button") return null;
  switch (key) {
    case "ArrowLeft":
      return e.shiftKey ? "back" : e.repeat ? null : "prev";
    case "ArrowRight":
      return e.shiftKey ? "forward" : e.repeat ? null : "next";
    case "ArrowUp":
      return "volumeUp";
    case "ArrowDown":
      return "volumeDown";
    default:
      return null;
  }
}

export function targetKind(el: EventTarget | null): KeyTarget {
  const e = el as HTMLInputElement | null;
  if (!e) return "page";
  if (e.isContentEditable || e.tagName === "TEXTAREA" || e.tagName === "SELECT") return "text";
  if (e.tagName === "INPUT") {
    if (e.type === "range") return "range";
    if (e.type === "radio" || e.type === "checkbox") return "choice";
    return ["button", "submit", "reset"].includes(e.type) ? "button" : "text";
  }
  const role = e.getAttribute("role") ?? "";
  if (role === "slider") return "range";
  if (role === "radio") return "choice";
  return ["BUTTON", "A", "SUMMARY"].includes(e.tagName) || ["button", "menuitem", "option", "tab"].includes(role) ? "button" : "page";
}

export function keyPress(e: KeyboardEvent): KeyPress {
  const { key, ctrlKey, metaKey, altKey, shiftKey, repeat } = e;
  return { key, ctrlKey, metaKey, altKey, shiftKey, repeat, target: targetKind(e.target) };
}

/** há janela ou menu por cima (o Tocando agora não conta) */
export function layerOpen(root: ParentNode = document): boolean {
  return root.querySelector('[aria-modal="true"]:not(.np-overlay), [role="menu"]') !== null;
}
