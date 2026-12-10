import { createContext, useContext } from "react";

/** Até esta largura o app tem a estrutura de celular. */
export const PHONE_QUERY = "(max-width: 860px)";

/** `true` quando a tela está na estrutura de celular (o `App` decide, pela media query). */
export const PhoneContext = createContext(false);
export const usePhone = (): boolean => useContext(PhoneContext);

/**
 * Classes do fundo de um card. Card não é vidro: no desktop os vidros são os três painéis (lateral, área
 * principal e painel da direita) e no celular, só a barra de baixo. Dentro deles o card vira `soft-card`
 * (tinta no desktop, translúcido no celular, sem desfoque) ou nada, quando o conteúdo fica solto.
 */
export function glass(_phone: boolean, card?: "soft"): string {
  return card === "soft" ? "soft-card" : "";
}
