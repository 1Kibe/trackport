import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { ANDROID } from "./android";
import { DESKTOP } from "./desktop";
import { revealAfterTimeout } from "./reveal";

if (DESKTOP || ANDROID) {
  // no app (janela ou celular), a interface vem junto com o programa: sem cache de service worker,
  // que poderia mostrar a versão antiga depois de atualizar o app
  navigator.serviceWorker?.getRegistrations().then((regs) => regs.forEach((r) => r.unregister()));
} else {
  registerSW({ immediate: true });
}
revealAfterTimeout();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
