// Primeiro arquivo da página. Os estilos globais entram aqui para continuar no <head>, como antes;
// a interface (main.tsx) só começa depois que as preferências guardadas no servidor voltaram para o
// localStorage, porque ela lê o tema, o fundo e o volume logo ao carregar (ver prefsSync.ts).
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import "./layout.css";
import "./playlists.css";
import "./scroll.css";
import "./background/background.css";
// por último: o desktop vale sobre as folhas de cima
import "./desk.css";

import { startPrefsSync } from "./prefsSync";

void startPrefsSync().finally(() => import("./main"));
