# Interface polida: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deixar a interface `web/` (navegador, exe e APK) com cara de app profissional no celular e no desktop, na mesma linguagem visual, sem mudar seda, vidro nem CD.

**Architecture:**
- O design tem seis partes independentes, cada uma com o seu PR. Este arquivo traz o roteiro das seis e a parte 1 (base visual) detalhada em tarefas.
- As partes 2 a 6 ganham plano detalhado próprio quando a anterior entrar na `main`, porque cada uma depende do código que a outra deixar.
- A parte 1 cria os tokens de medida e de cor. Também tira a fonte mono, ajusta títulos, linhas de música e chips. Vale para as duas estruturas (celular e desktop) sem mudar o layout de nenhuma.

**Tech Stack:** React 19, TypeScript, Vite 8, vitest 5 (ambiente `node`, componentes testados com `react-dom/server` `renderToStaticMarkup`), CSS puro (`web/src/styles.css`, `web/src/layout.css`), `motion` 15.

**Spec:** `docs/superpowers/specs/2026-12-08-interface-polida-design.md`. Mockups: `docs/superpowers/mockups/interface-polida/celular.html` e `desktop.html` (abrem no navegador), fotos em `fotos-celular/` e `fotos-desktop/`, capturas do app de hoje em `hoje/`.

## Global Constraints

- Até 860 px de largura: estrutura do celular; acima: desktop; de 860 a ~1200 px: desktop estreito.
- Alvos de toque de no mínimo 44×44 px.
- Números com `font-variant-numeric: tabular-nums` na fonte normal; Geist Mono só em código (`code`).
- Seda, vidro e CD sem mudança de shader; o número de elementos `.pane` na tela nunca aumenta.
- Animações só com `transform` e `opacity`; `prefers-reduced-motion` tira quique, impulso e animação decorativa.
- Tema claro: cor de destaque no texto `#8a5a00`.
- MIT: nada de código copiado das referências (várias são GPL).
- Commit, push e PR só com o OK da pessoa (pedir uma vez no começo da execução); branch própria a partir da `main`.
- Versão nova só sai quando celular e desktop estiverem completos (partes 1 a 6).
- Validação visual em 390×844, 360×780, 1440×900, 1280×800 e 1024×700, temas claro e escuro, conferindo os quatro cantos e lados de cada cartão e vidro.

## Review Focus

1. Título longo, ou em dois idiomas (a branch `feat/titulos-bilingues-isrc` traz isso), numa linha a 360 px: uma linha só, com reticências, e o "⋮" continua visível. O teste fica na Tarefa 4.
2. Tema claro: o texto de destaque e o chip selecionado continuam legíveis sobre o vidro claro. O teste fica na Tarefa 1.
3. A lista de Downloads (`TrackList`), sem a coluna do número, ainda mostra os estados: baixando com barra, falha com "Escolher o áudio" e na fila. O teste fica na Tarefa 4.
4. Música pausada: as barras ficam paradas. Com `prefers-reduced-motion`, nada se mexe. O teste fica na Tarefa 4.
5. Teclado na linha da música: Enter, espaço e a tecla de menu continuam funcionando, e o foco aparece. O teste fica na Tarefa 4.

---

## Roteiro das seis partes

| Parte | Entrega | Depende de |
|---|---|---|
| 1 | Base visual: tokens, sem mono, títulos, linhas, chips (detalhada abaixo) | — |
| 2 | Celular: estrutura e telas | 1 |
| 3 | Celular: gestos | 2 |
| 4 | Android: seda atrás das barras e tela cheia | 2 |
| 5 | Desktop: estrutura e telas | 1 |
| 6 | Desktop: Ctrl+K, atalhos e arrastar link | 5 |

As partes 2 e 5 podem andar em paralelo, porque mexem em estruturas diferentes. O que elas compartilham é o que a parte 1 entrega.

### Parte 2: celular, estrutura e telas (plano próprio depois da parte 1)

- **Título grande que vira barra fina:**
  - Função pura `titleCollapsed(scrollTop: number, threshold = 56): boolean` em `components/collapseTitle.ts`, com teste.
  - Hook que liga essa função ao `PageHead` no celular.
- **Barra de baixo num vidro só:**
  - `components/MobileDock.tsx` junta o mini player e as abas num único `.pane` e substitui `nav.tabbar` (`Sidebar.tsx:217`) e o cartão móvel da `PlayerBar`.
  - As abas mostram só o ícone; a ativa vira pílula com ícone e nome, e há um ponto em Downloads.
  - Durante um download, a `ControlBar` ocupa a primeira linha.
- **Folha (bottom sheet):** `components/Sheet.tsx`, uma folha por vez. No celular, `SongMenu`, `QueuePanel`, o timer e os detalhes passam a abrir nela. Cada folha é um `.pane` só enquanto está aberta.
- **Lista que esmaece** antes do vidro de baixo e da barra fina de cima (com `useScrollFade`).
- **Busca:** a lupa abre um campo no topo que filtra a tela atual (o `query` de hoje).
- **Tocando agora:** não usa o vidro do shader; enquanto ele está aberto, a barra de baixo some.
- **Telas:**
  - **Biblioteca:** estante `components/Shelf.tsx` (o cartão chama `onPick(tab)`), chips, lista e rodapé.
  - **Início:** botão Colar (`navigator.clipboard.readText`) e "Baixadas há pouco". As opções sem link viram lista; o texto usa `deviceWord`.
  - **Downloads:** contagens do job e botão "Escolher áudio"; sem download, um estado vazio pequeno.
  - **Ajustes:** grupos, abas em chips, amostras das cores do fundo e o grupo "Sobre".
  - **Tocando agora:** novo layout no celular. O selo usa a função pura `formatBadge(size: number, duration: number): string`, que devolve `"MP3 · 245 kbps"` e tem teste. Entram também o cartão da letra e a linha de baixo. Abaixo de ~820 px de altura útil, o cartão da letra some.
- **Testes:** funções puras com vitest; componentes com `renderToStaticMarkup`.
- **Medir no Redmi** (ferramentas em `plans/ferramentas-perf/`, fora do git): GPU por quadro e quadros perdidos ao rolar a Biblioteca e ao abrir o Tocando agora. Tem que ficar igual ou melhor que hoje.

### Parte 3: gestos (plano próprio)

- **Decisão ao soltar, numa função pura:**
  - `releaseDecision({ dx, dy, vx, vy }, { axis, distance, velocity }): "commit" | "cancel"` em `components/gesture.ts`, com teste.
  - Cobre distância cerca de 30% do percurso (100 px na lista) ou velocidade.
  - Um deslize que começa nos 24 px da borda esquerda é ignorado.
- **Gestos a ligar:**
  - mini player para o lado e para cima;
  - linha para a direita (tocar a seguir) e segurar por 480 ms (menu);
  - Tocando agora para baixo;
  - CD para o lado;
  - folha para baixo.
- **Comportamento:** o elemento segue o dedo 1:1, sem animação. Ao soltar, uma mola que pode ser interrompida termina o movimento. Use `touch-action` no eixo certo, e o clique depois de um arraste é ignorado.
- **"Voltar" do Android:** uma pilha (`components/backStack.ts`, com teste) fecha a folha, depois o Tocando agora e depois volta de aba.

### Parte 4: Android (plano próprio)

- **`MainActivity.kt`:** sai o `setPadding` (linhas 206–214). Os insets (barras, teclado e recorte) passam a ir para a página como `--safe-t/-r/-b/-l`, via `evaluateJavascript`.
- **Tela cheia:** `Bridge.kt` ganha `@JavascriptInterface fun immersive(on: Boolean)`, e `android.ts` ganha `immersive?(on: boolean)`. O Tocando agora chama ao abrir e ao fechar.
- **Testes:** Kotlin em `android/app/src/test/java/app/trackport/`. No aparelho, conferir com navegação por gestos, com 3 botões e com o teclado aberto.

### Parte 5: desktop, estrutura e telas (plano próprio)

- **Três vidros:**
  - a `Sidebar`;
  - um `.pane` só na área principal, que junta o `PageHead` e a lista, hoje dois `.pane`;
  - a `NowSide`, que vira o player inteiro.
- **`PlayerBar`:** some enquanto a `NowSide` está aberta.
- **Janela estreita:** a função pura `deskMode(width: number): "full" | "narrow"` (o limite é 1200) põe a lateral só com ícones e o mini player na base da área principal. O mesmo mini player aparece quando a pessoa fecha o painel.
- **Tabela da Biblioteca:**
  - colunas Título, Playlist, Adicionada, Duração e "⋮" (sai Álbum e Tamanho);
  - ao passar o mouse, aparecem o play sobre a capa, o coração e o "⋮".
- **Lateral:**
  - busca com Ctrl K;
  - progresso do download em Downloads;
  - playlists com capa: clicar abre a Biblioteca filtrada, e o "+" leva ao Início;
  - aviso do ffmpeg com "Ver como instalar".
- **Início:** campo com "Colar Ctrl V" e o botão Continuar ao lado.
- **Downloads:** o job tem Pausar e Cancelar no cartão, e a lista vira tabela com a coluna Situação.
- **Tocando agora em tela cheia:** novo layout, com a letra em três linhas.
- **Ajustes:** duas colunas.
- **Conferir e trocar áudio:** janela de vidro no centro, com as mesmas linhas, selos e botões do celular (parte 2, Task 13). No Conferir, a lista das músicas fica à esquerda e as opções à direita. Os avisos de troca ficam no canto de baixo à direita, na família do aviso de versão, e o cartão de trocas vira o cartão do desktop. Ver a seção "Conferir e trocar áudio" do design e `fotos-desktop/` (`audio-certo`, `audio-estados`, `conferir`, `trocas`).
- **Nome:** "Configurações" vira "Ajustes" na lateral (vem da parte 1).

### Parte 6: Ctrl+K, atalhos e arrastar link (plano próprio)

- **Ctrl+K:**
  - A função pura `paletteResults(query: string, data: PaletteData): PaletteGroup[]` traz os grupos músicas, playlists, telas e ações, com teste.
  - A busca aparece em `components/CommandPalette.tsx`.
- **Atalhos:** a função pura `keyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; target: string }): Action | null` cobre espaço, ←/→, Esc e Ctrl+K, e não age dentro de campos de texto. Tem teste.
- **Arrastar link:** soltar um link na janela reaproveita `extractLink` (`android.ts:34`) e o fluxo do `LinkForm`.

---

## Parte 1: base visual

**Branch:** `feat/interface-polida-base` a partir da `main`, de preferência num worktree (numa sessão na nuvem, a branch `claude/*` da própria sessão). O spec, este plano e os mockups já estão na `main`.

**Antes de começar:** `cd web && npm test` passa na `main`. Anotar quantos testes existem.

### Arquivos

- Modificar:
  - `web/src/styles.css`: tokens (`:root` 2–14, tema escuro 15–34, tema claro 35–54), `.mono` (124–125), `.track*` (820–883, 1639–1671, 2460–2475, 2476, 2623), `.eq`, títulos (1016–1019, 1558–1560, 785), chips (462, 671–692, 1972–1982), `.lg-key` (1339) e `.eq-graph` (2732, 2745).
  - `web/src/layout.css`: tokens do celular (9–14), `.page-head` (176–208), chips (241–375) e `.tab-btn` (1200–1237).
  - `web/src/background/background.css:302`: seletor `.mono` para `.num`.
  - Os 14 arquivos `.tsx` com a classe `mono`: `background/BackgroundColors.tsx`, `background/MusicBackground.tsx`, `components/FolderSetting.tsx`, `MiniPlayer.tsx`, `PlayerBar.tsx`, `PlayerSettings.tsx`, `PreviewControl.tsx`, `ProgressPanel.tsx`, `QueuePanel.tsx`, `Sidebar.tsx`, `TrackList.tsx`, `main.tsx`, `views/Library.tsx` e `views/Settings.tsx`.
  - `web/src/views/Library.tsx` (`SongRow` 72–122), `web/src/components/TrackList.tsx` (`TrackRow` 58–122), `web/src/views/Downloads.tsx:116`, `web/src/views/Settings.tsx:180` e `web/src/components/Sidebar.tsx:22`.
- Criar:
  - `web/src/styles.test.ts`: testes do CSS (tokens, mono, chips, linhas).
  - `web/src/views/SongRow.test.tsx`.
- Testes existentes a atualizar: `web/src/components/TrackList.test.tsx`.

### Task 1: Tokens de medida e de cor

**Files:**
- Modify: `web/src/styles.css:2-54`, `web/src/layout.css:9-14`
- Test: `web/src/styles.test.ts`

**Interfaces:**
- Produces:
  - Variáveis CSS usadas nas tarefas 3 a 5 e nas partes 2 e 5: `--fs-title`, `--fs-section`, `--fs-row`, `--fs-row-sub`, `--fs-caps`, `--row-h`, `--row-cover`, `--row-r`, `--chip-h`, `--hit`, `--chip-on-bg`, `--chip-on-text` e `--row-on`.
  - Funções do arquivo de teste, reaproveitadas pelas tarefas 2, 4 e 5:
    - `block(css: string, selector: string): string`: corpo da primeira regra cujo seletor é exatamente esse (espaços e quebras de linha do seletor são normalizados antes de comparar);
    - `media(css: string, condition: string): string`: conteúdo do primeiro `@media <condition>`, com as chaves balanceadas;
    - `decl(body: string, prop: string): string | undefined`;
    - `selectorsUsing(css: string, needle: string): string[]`;
    - `contrast(a: string, b: string): number`: razão WCAG entre duas cores hex.

- [ ] **Step 1: Write the failing tests** em `web/src/styles.test.ts`. Ler os CSS com `readFileSync(new URL("./styles.css", import.meta.url), "utf8")` e o mesmo para `./layout.css`.

```ts
describe("tokens", () => {
  it("desktop: medidas da base visual", () => {
    const root = block(styles, ":root");
    expect(decl(root, "--fs-title")).toBe("38px");
    expect(decl(root, "--fs-section")).toBe("21px");
    expect(decl(root, "--fs-row")).toBe("15px");
    expect(decl(root, "--fs-row-sub")).toBe("13.5px");
    expect(decl(root, "--fs-caps")).toBe("12px");
    expect(decl(root, "--row-h")).toBe("58px");
    expect(decl(root, "--row-cover")).toBe("40px");
    expect(decl(root, "--chip-h")).toBe("34px");
    expect(decl(root, "--hit")).toBe("44px");
  });
  it("celular (até 860 px): medidas maiores", () => {
    const root = block(media(layout, "(max-width: 860px)"), ":root");
    expect(decl(root, "--fs-title")).toBe("33px");
    expect(decl(root, "--fs-section")).toBe("20px");
    expect(decl(root, "--fs-row")).toBe("16px");
    expect(decl(root, "--fs-row-sub")).toBe("14px");
    expect(decl(root, "--row-h")).toBe("64px");
    expect(decl(root, "--row-cover")).toBe("48px");
  });
  it("tema claro: destaque #8a5a00 e chip escuro", () => {
    const light = block(styles, ':root[data-theme="light"]');
    expect(decl(light, "--accent-text")).toBe("#8a5a00");
    expect(decl(light, "--chip-on-bg")).toBe("#17131f");
    expect(decl(light, "--chip-on-text")).toBe("#fff");
  });
  it("tema claro: destaque legível sobre o vidro claro", () => {
    // #f3eff8 aproxima o vidro claro sobre a seda clara
    expect(contrast("#8a5a00", "#f3eff8")).toBeGreaterThanOrEqual(4.5);
  });
  it("tema escuro: chip claro", () => {
    const dark = block(styles, ':root, :root[data-theme="dark"]');
    expect(decl(dark, "--chip-on-bg")).toBe("rgba(255, 255, 255, .93)");
    expect(decl(dark, "--chip-on-text")).toBe("#14111c");
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Rodar `cd web && npx vitest run src/styles.test.ts`. Esperado: FAIL, com `--fs-title` `undefined`.

- [ ] **Step 3: Implementar.**
  - Em `:root` (`styles.css:2-14`):
    - `--fs-title: 38px`, `--fs-section: 21px`, `--fs-row: 15px`, `--fs-row-sub: 13.5px`, `--fs-caps: 12px`;
    - `--row-h: 58px`, `--row-cover: 40px`, `--row-r: 14px`;
    - `--chip-h: 34px`, `--hit: 44px`.
  - No `:root` do `@media (max-width: 860px)` (`layout.css:9-14`):
    - `--fs-title: 33px`, `--fs-section: 20px`, `--fs-row: 16px`, `--fs-row-sub: 14px`;
    - `--row-h: 64px`, `--row-cover: 48px`, `--row-r: 16px`.
  - No tema escuro (15–34): `--chip-on-bg: rgba(255, 255, 255, .93)`, `--chip-on-text: #14111c` e `--row-on: rgba(255, 255, 255, .07)`.
  - No tema claro (35–54): `--chip-on-bg: #17131f`, `--chip-on-text: #fff`, `--row-on: rgba(255, 255, 255, .55)` e `--accent-text: #8a5a00` (substitui o `color-mix` de hoje).
  - Escrever as funções do arquivo de teste: um parser simples por chaves, sem dependência nova.

- [ ] **Step 4: Run to verify it passes.** Rodar `npx vitest run src/styles.test.ts`. Esperado: PASS.

- [ ] **Step 5: Commit** (com o OK da pessoa)

```bash
git add web/src/styles.css web/src/layout.css web/src/styles.test.ts
git commit -m "Base visual: tokens de medida e cor do chip, destaque #8a5a00 no tema claro"
```

### Task 2: Números sem fonte mono

**Files:**
- Modify:
  - `web/src/styles.css`: 124–125, 1339, 1827, 2693, 2732, 2745;
  - `web/src/layout.css:765`;
  - `web/src/background/background.css:302`;
  - os 14 `.tsx` listados em "Arquivos".
- Test: `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `selectorsUsing` (Task 1).
- Produces: a classe `.num` (tabular, fonte normal) no lugar de `.mono`. As partes 2 a 6 usam `num` para tempos, tamanhos e contagens.

- [ ] **Step 1: Write the failing tests**

```ts
const raw = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
describe("sem fonte mono", () => {
  it("só `code` usa var(--mono)", () => {
    const all = [styles, layout, background, scroll].join("\n");
    expect(selectorsUsing(all, "var(--mono)")).toEqual(["code"]);
  });
  it(".num é tabular na fonte normal", () => {
    const num = block(styles, ".num");
    expect(decl(num, "font-variant-numeric")).toBe("tabular-nums");
    expect(decl(num, "font-family")).toBeUndefined();
  });
  it("nenhum componente usa a classe mono", () => {
    const comMono = Object.entries(raw).filter(([, src]) => /className=[^>]*\bmono\b/.test(src)).map(([f]) => f);
    expect(comMono).toEqual([]);
  });
});
```

(`background` = `./background/background.css`, `scroll` = `./scroll.css`.)

- [ ] **Step 2: Run to verify it fails.** Rodar `npx vitest run src/styles.test.ts`. Esperado: FAIL, listando `.mono`, `.lg-key`, `.eq-graph .eq-axis`, `.eq-graph .eq-value` e 14 arquivos.

- [ ] **Step 3: Implementar.**
  - Trocar `.mono` por `.num { font-variant-numeric: tabular-nums; }`.
  - Em `.lg-key`, `.eq-graph .eq-axis` e `.eq-graph .eq-value`: tirar `font-family: var(--mono)` e pôr `font-variant-numeric: tabular-nums`.
  - Atualizar os seletores `.player-progress .mono`, `.setting-slider .mono`, `layout.css:765` e `background.css:302` para `.num`.
  - Nos `.tsx`, trocar o token `mono` por `num` dentro de `className`. Isso inclui `field-input mono` (caminho da pasta e código de cor): o spec quer o caminho na fonte normal.

- [ ] **Step 4: Run to verify it passes.** Rodar `npx vitest run`. Esperado: todos passam, inclusive os que já existiam.

- [ ] **Step 5: Commit**

```bash
git add -A web/src
git commit -m "Base visual: números tabulares na fonte normal; mono só em código"
```

### Task 3: Títulos de tela e nomes

**Files:**
- Modify:
  - `web/src/layout.css`: o `h1` do `.page-head` (176–208);
  - `web/src/styles.css`: 785, 1016–1019, 1558–1560;
  - `web/src/views/Library.tsx:544`;
  - `web/src/views/Downloads.tsx:116`;
  - `web/src/views/Settings.tsx:180`;
  - `web/src/components/Sidebar.tsx:22`.
- Test: `web/src/styles.test.ts`, `web/src/views/titles.test.ts`

**Interfaces:**
- Consumes: `--fs-title`, `--fs-section` (Task 1).
- Produces: títulos de tela "Biblioteca", "Downloads" e "Ajustes", sem sobrelinha. As partes 2 e 5 partem disso.

- [ ] **Step 1: Write the failing tests**

```ts
// styles.test.ts
it("título de tela usa o token", () => {
  const h1 = block(layout, ".page-head h1");
  expect(decl(h1, "font-size")).toBe("var(--fs-title)");
  expect(decl(h1, "letter-spacing")).toBe("-0.03em");
  expect(decl(block(styles, ".settings-section h2"), "font-size")).toBe("var(--fs-section)");
});
```

```ts
// views/titles.test.ts: lê o código-fonte, como no teste de mono
const raw = import.meta.glob(["./*.tsx", "../components/Sidebar.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const src = (f: string) => raw[f];
it("Ajustes sem sobrelinha nem 'Configurações'", () => {
  expect(src("./Settings.tsx")).toContain('<PageHead title="Ajustes"');
  expect(src("../components/Sidebar.tsx")).toContain('label: "Ajustes"');
});
it("Biblioteca e Downloads sem a sobrelinha repetida", () => {
  expect(src("./Downloads.tsx")).not.toContain('eyebrow="Downloads"');
  expect(src("./Library.tsx")).not.toContain('"Suas músicas"');
});
```

- [ ] **Step 2: Run to verify it fails.** Rodar `npx vitest run src/styles.test.ts src/views/titles.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar.**
  - `.page-head h1`: `font-weight: 720`, `font-size: var(--fs-title)`, `line-height: 1.06` e `letter-spacing: -0.03em`. Se existir `.library-title h1` (28px) ou o `h1` do job (26px), apontar para o mesmo token.
  - `.settings-section h2`: `font-size: var(--fs-section)` e `font-weight: 680`.
  - Biblioteca sem playlist aberta: `title="Biblioteca"`, sem `eyebrow`. Com playlist aberta, continua com a sobrelinha "Playlist" e o nome da playlist.
  - Downloads: sai o `eyebrow`.
  - Ajustes: `<PageHead title="Ajustes">`.
  - Sidebar: `label: "Ajustes"`.

- [ ] **Step 4: Run to verify it passes.** Rodar `npx vitest run`. Esperado: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A web/src
git commit -m "Base visual: títulos de tela maiores e nomes Biblioteca, Downloads, Ajustes"
```

### Task 4: Linha de música (Biblioteca e Downloads)

**Files:**
- Modify:
  - `web/src/views/Library.tsx`: `SongRow` 72–122, exportar `SongRow` e `RowProps`;
  - `web/src/components/TrackList.tsx`: `TrackRow` 58–122;
  - `web/src/styles.css`: `.track*`, `.eq`, `.is-current`;
  - `web/src/layout.css`: overrides de `.track` em `@media (max-width: 860px)`.
- Test: `web/src/views/SongRow.test.tsx` (criar), `web/src/components/TrackList.test.tsx` (atualizar), `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `--row-h`, `--row-cover`, `--row-r`, `--fs-row`, `--fs-row-sub`, `--hit` e `--row-on` (Task 1).
- Produces:
  - Marcação da capa usada pelas partes 2 e 5: `span.track-cover` envolvendo a `SongCover` e, quando a música é a atual, `span.eq` com três `<i>`. No desktop, o `n-play` vira `span.cover-play` sobre a capa.
  - A linha não tem mais `.track-n`.

- [ ] **Step 1: Write the failing tests**

```tsx
// views/SongRow.test.tsx (se a SongCover pedir provider, envolver como em TrackList.test.tsx)
const SONG: LibrarySong = { id: "a1", file: "a.mp3", title: "Manhã Vermelha", artist: "Kaio Nami", album: "", duration: 199, size: 510_000, added: 0, has_cover: false };
const props = { song: SONG, n: 3, state: 0 as const, favorite: false, extra: undefined, onPlay: () => {}, onMenu: () => {} };
it("sem coluna de número; capa com play por cima", () => {
  const html = renderToStaticMarkup(<SongRow {...props} />);
  expect(html).not.toContain("track-n");
  expect(html).toMatch(/class="track-cover"[^]*class="cover-play"/);
});
it("tocando: barras sobre a capa", () => {
  const html = renderToStaticMarkup(<SongRow {...props} state={2} />);
  expect(html).toMatch(/class="track-cover is-current"[^]*class="eq"[^]*<i><\/i><i><\/i><i><\/i>/);
});
it("pausada: barras paradas", () => {
  const html = renderToStaticMarkup(<SongRow {...props} state={1} />);
  expect(html).toContain("is-paused");
});
it("teclado e acessibilidade continuam", () => {
  const html = renderToStaticMarkup(<SongRow {...props} />);
  expect(html).toContain('role="button"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain(`aria-label="Tocar ${SONG.title}, de ${SONG.artist}"`);
});
```

```ts
// styles.test.ts
it("linha: altura, capa, texto e ⋮ pelos tokens", () => {
  const t = block(styles, ".track");
  expect(decl(t, "min-height")).toBe("var(--row-h)");
  expect(decl(block(styles, ".track-title"), "font-size")).toBe("var(--fs-row)");
  expect(decl(block(styles, ".track-title"), "text-overflow")).toBe("ellipsis");
  expect(decl(block(styles, ".track-title"), "white-space")).toBe("nowrap");
  expect(decl(block(styles, ".track-artist"), "font-size")).toBe("var(--fs-row-sub)");
  expect(decl(block(styles, ".track-more"), "width")).toBe("var(--hit)");
  expect(decl(block(styles, ".track.is-current"), "background")).toBe("var(--row-on)");
});
it("barras paradas com reduced-motion", () => {
  expect(block(media(styles, "(prefers-reduced-motion: reduce)"), ".eq i")).toContain("animation: none");
});
```

- Em `TrackList.test.tsx`, trocar as asserções que procuram `track-n` por:
  - capa em `track-cover`;
  - para uma faixa com `status: "failed"`, o botão "Escolher o áudio" continua presente;
  - para `status: "downloading"`, a barra de progresso continua presente.

- [ ] **Step 2: Run to verify it fails.** Rodar `npx vitest run src/views/SongRow.test.tsx src/components/TrackList.test.tsx src/styles.test.ts`. Esperado: FAIL (`SongRow` não é exportado e ainda existe `track-n`).

- [ ] **Step 3: Implementar.**
  - **`SongRow`:** tirar o `span.track-n`.
    - Envolver a `SongCover` em `span.track-cover`, com `is-current` quando `state` é diferente de 0 e `is-paused` quando `state === 1`.
    - Dentro dela, `span.eq` com três `<i>` quando é a atual; senão, `span.cover-play` com o `Icon` `play`.
    - Os handlers de clique, teclado e menu ficam iguais.
  - **`TrackRow`:** a mesma capa. O botão de tocar (`track-play`) passa a cobrir a capa, mantendo o `aria-label`.
  - **CSS:**
    - `.track`: `min-height: var(--row-h)` e `border-radius: var(--row-r)`; tirar a primeira coluna de 28 px dos `grid-template-columns` de `.track` e `.library-list .track`.
    - `.track-cover`: `var(--row-cover)`, com cantos de 10 px (9 no desktop).
    - `.track-title`: `var(--fs-row)`, peso 560, numa linha só com reticências. `.track-main` com `min-width: 0`.
    - `.track-artist`: `var(--fs-row-sub)`.
    - `.track-more`: `var(--hit)` × `var(--hit)`.
    - `.track.is-current`: `background: var(--row-on)`, título em `var(--accent-text)`.
    - Capa da atual escurecida (`::after` com `rgba(8, 6, 14, .5)`) e `.eq` sobre ela; `.is-paused .eq i { animation-play-state: paused }`.
    - `.cover-play`: aparece só com `:hover` em `@media (hover: hover) and (pointer: fine)`.
    - Dentro de `prefers-reduced-motion`: `.eq i { animation: none }`.
  - **Conferir:** rodar `rg -n "ROW_H|rowHeight|MIN_LIST|216" web/src` e confirmar que nada em JS supõe a altura antiga da `.track`. `soloScroll.ts` usa `MIN_LIST = 216` para a lista inteira, não para a linha: se o número mudar de sentido, ajustar o teste dele.

- [ ] **Step 4: Run to verify it passes.** Rodar `npx vitest run`. Esperado: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A web/src
git commit -m "Base visual: linha de música com capa maior, barras sobre a capa e sem número"
```

### Task 5: Chips

**Files:**
- Modify:
  - `web/src/layout.css`: `.chip-btn` 248, `.chip-btn.on` 270, `.tab-btn` 1200–1237;
  - `web/src/styles.css`: `.chip` 462, `.job-tab` 671–692, `.chips .chip-btn.on` 1972–1982.
- Test: `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `--chip-h`, `--chip-on-bg`, `--chip-on-text` (Task 1).
- Produces: um visual de chip só, usado pelos filtros da Biblioteca, pelos jobs de Downloads e pelas abas de Ajustes. Na parte 2, as abas de Ajustes viram chips com este visual.

- [ ] **Step 1: Write the failing test**

```ts
it("chip: 34 px e selecionado claro sobre escuro", () => {
  const on = block(layout, ".chip-btn.on");
  expect(decl(block(layout, ".chip-btn"), "height")).toBe("var(--chip-h)");
  expect(decl(on, "background")).toBe("var(--chip-on-bg)");
  expect(decl(on, "color")).toBe("var(--chip-on-text)");
  expect(decl(block(styles, ".chips .chip-btn.on"), "background")).toBe("var(--chip-on-bg)");
});
```

- [ ] **Step 2: Run to verify it fails.** Rodar `npx vitest run src/styles.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar.**
  - `.chip-btn`: `height: var(--chip-h)`, `padding: 0 14px`, `border-radius: calc(var(--chip-h) / 2)`, `font: 560 14px/1 var(--font)` e fundo translúcido do tema.
  - `.chip-btn.on`, `.chips .chip-btn.on`, `.job-tab.on` e `.tab-btn[aria-selected="true"]`: `background: var(--chip-on-bg)` e `color: var(--chip-on-text)`. Sai o fundo amarelo.
  - Contagem dentro do chip (ex.: "Todas 8"): o número com `opacity: .55` e sem o "·". Se o texto vier montado no `Library.tsx`, mudar lá.

- [ ] **Step 4: Run to verify it passes.** Rodar `npx vitest run`. Esperado: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A web/src
git commit -m "Base visual: chips de 34 px com o selecionado claro sobre escuro"
```

### Task 6: Conferência visual e build

**Files:** nenhum novo; só correções que a conferência mostrar.

- [ ] **Step 1: Build.** Rodar `cd web && npm run build`. Esperado: sem erro de tipo, e o `dist/` é gerado.
- [ ] **Step 2: Subir o app de demonstração** com as ferramentas locais (fora do git; sem elas, como numa sessão na nuvem, fazer só o Step 1, avisar no PR e deixar os Steps 2 a 5 para quem revisa). Rodar `bash plans/ferramentas-perf/app/api.sh` (API na 8920) e `node plans/ferramentas-perf/app/serve.mjs web/dist 8921`, os dois em segundo plano.
- [ ] **Step 3: Fotografar sem abrir janela.**
  - Rodar `node plans/mockups/interface-polida/ferramentas/telas.mjs 8921 <saida> escuro` e o mesmo com `claro` (`MODOS=cel,desk`).
  - Repetir com a largura do modo `cel` trocada para 360×780.
  - Esperado: as fotos de Biblioteca, Downloads, Início e Ajustes saem nos dois temas.
- [ ] **Step 4: Comparar com os mockups** (`fotos-celular/` e `fotos-desktop/`) só no que esta parte muda:
  - títulos;
  - linha de música (altura, capa, texto, "⋮", barras na atual);
  - chips;
  - números sem mono (tempos, tamanhos, versão);
  - destaque no tema claro.
  - Conferir os quatro cantos e lados das linhas e dos chips, e que nada vaza do cartão a 360 px. A estrutura (cartões, barras) continua a de hoje, e é isso mesmo.
- [ ] **Step 5: Encerrar** a API e o servidor abertos no Step 2 e confirmar que não sobrou nenhum `chrome-headless-shell`.
- [ ] **Step 6: Commit das correções, se houver.** Depois, PR "Interface polida 1/6: base visual", com o OK da pessoa. A descrição do PR leva as fotos antes e depois do celular e do desktop, nos dois temas.

Sem medição no Redmi nesta parte: ela não muda vidro, `.pane` nem animação. A medição começa na parte 2.
