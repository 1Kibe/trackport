import { createContext, useContext } from "react";

/** Até esta largura o app tem a estrutura de celular. */
export const PHONE_QUERY = "(max-width: 860px)";

/** `true` quando a tela está na estrutura de celular (o `App` decide, pela media query). */
export const PhoneContext = createContext(false);
export const usePhone = (): boolean => useContext(PhoneContext);

/**
 * Classes do fundo de um card. No desktop é o vidro do shader. No celular o vidro fica só na barra de
 * baixo: o card vira `soft-card` (translúcido, sem desfoque) ou nada, quando o conteúdo fica solto na seda.
 */
export function glass(phone: boolean, card?: "soft"): string {
  if (!phone) return "glass pane";
  return card === "soft" ? "soft-card" : "";
}
