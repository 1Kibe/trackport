import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import "./layout.css";
import "./scroll.css";
import "./background/background.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { ANDROID } from "./android";
import { musicBackground } from "./background/music";
import { background } from "./background/store";
import { DESKTOP } from "./desktop";
import { revealAfterTimeout } from "./reveal";
import { initialTheme } from "./theme";

// tema e cores do fundo valem antes do primeiro desenho da interface, para as cores antigas não
// piscarem (a seda já nasce com elas: ver silk/scene.ts)
document.documentElement.dataset.theme = initialTheme();
document.documentElement.toggleAttribute("data-music-bg", musicBackground.get().mode !== "off");
background.bind(document.documentElement);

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
