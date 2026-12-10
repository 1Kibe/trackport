import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import { minimal2023Preset } from "@vite-pwa/assets-generator/presets";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { VitePWA } from "vite-plugin-pwa";
import { preloadMain } from "./vite-plugins/preloadMain";

// Ícones que o próprio sistema corta: o fundo é o da logo (o padrão do gerador é branco). No
// "maskable", que pode virar um círculo, a margem deixa o desenho inteiro na área sempre visível
// (40% da largura a partir do centro; o plugue vai até 46,8%). O iPhone só arredonda os cantos.
const tile = { fit: "contain", background: "#0c0c12" } as const;
const icons = {
  ...minimal2023Preset,
  maskable: { ...minimal2023Preset.maskable, padding: 0.15, resizeOptions: tile },
  apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: tile },
};

// O build vai direto para dentro do pacote Python: o servidor do TrackPort serve esses arquivos.
export default defineConfig({
  plugins: [
    react(),
    wgslVitePlugin(),
    // a interface baixa junto com o boot.ts, sem esperar as preferências (ver vite-plugins/preloadMain.ts)
    preloadMain(),
    VitePWA({
      registerType: "autoUpdate",
      pwaAssets: { image: "public/icon.svg", preset: icons, overrideManifestIcons: true },
      manifest: {
        name: "TrackPort",
        short_name: "TrackPort",
        description: "Baixe playlists do Spotify, Deezer e YouTube Music em MP3 com tags e capa.",
        lang: "pt-BR",
        theme_color: "#0B0D2E",
        background_color: "#05061A",
        display: "standalone",
        start_url: "/",
        scope: "/",
      },
      workbox: {
        // só guarda os arquivos da interface (globPatterns). Nada de /api entra no cache do service worker,
        // nem o áudio das músicas: trocar o áudio de uma música nunca esbarra num arquivo velho dele.
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
      },
    }),
  ],
  // o worker de desenho (draw/worker.ts: seda e CD) carrega o desenho sob demanda, como a página: módulo ES,
  // com o shader WGSL lido pelo mesmo plugin
  worker: {
    format: "es",
    plugins: () => [wgslVitePlugin()],
  },
  build: {
    outDir: "../src/trackport/web/static",
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:8765" },
  },
  test: {
    environment: "node",
  },
});
