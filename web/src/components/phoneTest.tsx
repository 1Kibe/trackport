import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneContext } from "./phone";

/** Renderiza como no celular (para os testes das telas). */
export const renderPhone = (node: ReactNode): string =>
  renderToStaticMarkup(<PhoneContext.Provider value={true}>{node}</PhoneContext.Provider>);
