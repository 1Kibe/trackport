# Interface polida, parte 2: celular, estrutura e telas

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Até 860 px de largura, o app passa a ter a estrutura e as telas do mockup do celular: conteúdo direto sobre a seda, título grande que vira barra fina, um vidro só embaixo (mini player + abas), folhas no lugar dos popovers e o novo Tocando agora.

**Architecture:**
- **Um contexto `PhoneContext`** diz aos componentes se a estrutura é a do celular. Com ele, cada componente tira o vidro do shader (`glass pane`) do que deixou de ser cartão.
- **O vidro de baixo é um `.pane` só.** Dentro dele ficam o `.dock` de hoje (onde a `PlayerBar` e a `ControlBar` já entram por portal) e as abas.
- **A barra fina entra por portal num encaixe do `App`**, no mesmo padrão do `DockContext`.
- **As folhas** são um componente `Sheet` com um registro que garante uma folha aberta por vez.
- **Dois PRs:**
  - **2a (estrutura):** tarefas 1 a 5;
  - **2b (telas):** tarefas 6 a 15, que dependem da 2a. As tarefas 6, 7, 13 e 14 entraram depois da 2a (registro da 2a e mockup de áudio do #95).
- **Desktop:** não muda. Tudo novo fica atrás de `PhoneContext` ou de `@media (max-width: 860px)`.

**Tech Stack:** React 19, TypeScript, Vite 8, vitest 5 (ambiente `node`; componentes com `react-dom/server` `renderToStaticMarkup`; portal não renderiza no servidor, então o teste é sempre do conteúdo, não do wrapper com `createPortal`), CSS em `web/src/styles.css` e `web/src/layout.css`, `motion` 15.

**Spec:** `docs/superpowers/specs/2026-12-08-interface-polida-design.md`, seções "Celular", "Dados" e "Desempenho". Mockup: `docs/superpowers/mockups/interface-polida/celular.html` (`?tela=biblioteca|inicio|downloads|ajustes&tema=claro`), fotos em `fotos-celular/`. Roteiro geral: `docs/superpowers/plans/2026-12-08-interface-polida.md`.

## Global Constraints

- Estrutura do celular só até 860 px (`PHONE_QUERY = "(max-width: 860px)"`). Desktop igual ao de hoje.
- **Vidro do shader no celular:**
  - a barra de baixo (um `.pane`);
  - nada mais.
  - Folhas (no máximo uma aberta) e avisos de baixo usam o vidro de CSS, com desfoque de 30 px (decisão 16 do design): o shader desenha atrás do DOM e não cobre a lista.
  - O Tocando agora não usa `.pane`. Com ele aberto, a barra de baixo some (`opacity: 0`, que o `collectPanes` já ignora).
- Conteúdo sem cartão fica sobre a seda com o véu do mockup (`--scrim`, gradiente de `rgba(7,6,14,.50)` a `.84` no escuro e de `rgba(246,243,250,.42)` a `.84` no claro). Cartão que continua (job, grupos de Ajustes, letra) é `.soft-card`: fundo translúcido, sem `backdrop-filter`.
- Alvos de toque de no mínimo 44×44 px. Use os tokens da parte 1 (`--row-h`, `--fs-*`, `--chip-*`, `--hit`).
- Animações só com `transform` e `opacity`. Com `prefers-reduced-motion`, nada de quique, e as transições viram troca de opacidade curta.
- Sem gesto nesta parte (é a parte 3): folha e Tocando agora fecham por botão, toque fora e Esc.
- Sem ações novas no menu da música (spec, decisão 2).
- MIT: nada copiado das referências.
- Commit e PR por tarefa e por PR, como na parte 1. O merge sai quando o CI fica verde e a conferência por fotos passa.

## Review Focus

1. **Nada tocando** (biblioteca vazia ou player fechado): a barra de baixo mostra só as abas, e o esmaecimento da lista acompanha a altura menor (`--dock-h`). O teste fica na Tarefa 2.
2. **Download em outra aba:** a aba Downloads ganha o ponto. Na aba Downloads, a linha de controle ocupa o lugar do mini player e devolve o lugar quando o job termina. O teste fica na Tarefa 2.
3. **Nome comprido** (playlist ou música, inclusive título em dois idiomas): na barra fina, no cartão da estante e no mini player, fica numa linha só com reticências, e os botões continuam visíveis a 360 px. O teste fica nas Tarefas 2, 3 e 8.
4. **Duas folhas:** abrir uma folha com outra aberta fecha a primeira. Com folha e Tocando agora abertos, o Esc fecha só a folha. O teste fica nas Tarefas 4 e 12.
5. **Colar negado** (o WebView ou o navegador recusa `navigator.clipboard.readText`, ou a área de transferência está vazia): o botão põe o foco no campo, sem erro na tela. O teste fica na Tarefa 9.
6. **Conferir numa tela baixa** (360×640, várias opções): as ações de baixo continuam à vista, e as opções rolam por dentro da folha. O teste fica nas Tarefas 7 e 13.

---

## PR 2a: estrutura

**Branch:** `feat/interface-polida-celular-estrutura`, a partir da `main`.

### Task 1: `PhoneContext` e vidro só onde o mockup tem vidro

**Files:**
- Create: `web/src/components/phone.ts`, `web/src/components/phone.test.tsx`
- Modify:
  - `web/src/App.tsx`: o provider envolve as telas, e ganha a camada `.scrim`;
  - `web/src/components/PageHead.tsx:202`;
  - `web/src/views/Home.tsx:43`;
  - `web/src/views/Library.tsx:449`, `:603`, `:701`, `:708`, `:718`;
  - `web/src/views/Downloads.tsx:144`, `:175`;
  - `web/src/views/Settings.tsx:205`;
  - `web/src/components/PasteForm.tsx:85` e `web/src/components/LinkForm.tsx:94`;
  - `web/src/styles.css` e `web/src/layout.css` (`.scrim`, `.soft-card`).

**Interfaces:**
- Produces, todos em `components/phone.ts`:
  - `PHONE_QUERY = "(max-width: 860px)"`;
  - `PhoneContext = createContext(false)` e `usePhone(): boolean`;
  - `glass(phone: boolean, card?: "soft"): string`, que devolve `"glass pane"` no desktop, `"soft-card"` no celular com `card` e `""` no celular sem `card`.
  - Para os testes das Tarefas 2 a 10, em `components/phoneTest.tsx`: `renderPhone(node: ReactNode): string`, que é o `renderToStaticMarkup` dentro de `<PhoneContext.Provider value={true}>`.
- No celular, o job e o erro de Downloads, o cartão de Ajustes e o cartão de colar do Início usam `"soft"`. O `PageHead`, o hero do Início e os cartões da lista da Biblioteca ficam sem cartão.

- [ ] **Step 1: Write the failing tests**

```tsx
describe("glass", () => {
  it("desktop: vidro do shader", () => expect(glass(false)).toBe("glass pane"));
  it("celular: sem cartão", () => expect(glass(true)).toBe(""));
  it("celular: cartão simples sem desfoque", () => expect(glass(true, "soft")).toBe("soft-card"));
});
it("PageHead no celular não é vidro", () => {
  const html = renderToStaticMarkup(<PhoneContext.Provider value={true}><PageHead title="Biblioteca" /></PhoneContext.Provider>);
  expect(html).not.toMatch(/\bpane\b/);
  expect(renderToStaticMarkup(<PageHead title="Biblioteca" />)).toMatch(/glass pane/);
});
```

E em `styles.test.ts`: `.soft-card` não tem `backdrop-filter`, e `.scrim` usa `var(--scrim)` dentro de `(max-width: 860px)`.

- [ ] **Step 2: Run** `cd web && npx vitest run src/components/phone.test.tsx src/styles.test.ts`. Esperado: FAIL (`phone` não existe).
- [ ] **Step 3: Implementar.**
  - Criar `phone.ts`.
  - No `App`, `const phone = useMedia(PHONE_QUERY)` e `<PhoneContext.Provider value={phone}>`.
  - Trocar cada `"glass pane"` da lista acima por `glass(usePhone(), …)`.
  - Criar `.scrim`: `position: fixed; inset: 0; pointer-events: none`, atrás do conteúdo e na frente da seda, só no celular. Os valores de `--scrim` estão nas Global Constraints.
  - Criar `.soft-card`: fundo translúcido do tema, borda de 1 px e raio `20px`.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS (todos).
- [ ] **Step 5: Commit** `Celular: vidro do shader só na barra de baixo; conteúdo sobre a seda com véu`

### Task 2: Barra de baixo num vidro só (mini player + abas)

**Files:**
- Create:
  - `web/src/components/MobileDock.tsx` e `web/src/components/MiniRow.tsx`;
  - testes `web/src/components/MobileDock.test.tsx` e `web/src/components/dockLogic.test.ts`;
  - `web/src/components/dockLogic.ts`.
- Modify:
  - `web/src/App.tsx:182-187`: no celular, o `.dock` vai para dentro do `MobileDock`, e a `MobileTabs` sai;
  - `web/src/components/PlayerBar.tsx:153-289`: no celular, o portal renderiza `MiniRow` em vez do cartão;
  - `web/src/components/ControlBar.tsx:59`: no celular, sem `glass pane`;
  - `web/src/components/Sidebar.tsx:214-250`: a `MobileTabs` vira as abas do dock, só com ícone;
  - CSS: tirar `.tabbar` (styles.css:2081-2110), o grid do player móvel (layout.css:734-750) e o que sobrar.

**Interfaces:**
- Consumes: `glass`, `usePhone` (Task 1).
- Produces:
  - `dockRow({ view, controls, playing }: { view: View; controls: boolean; playing: boolean }): "control" | "mini" | "none"`, em `dockLogic.ts` (com `import type { View }`; se `View` não for exportado de `App.tsx`, exportar);
  - `downloadsDot(view: View, activeCount: number): boolean`, também em `dockLogic.ts`;
  - `MobileDock({ view, onNavigate, activeCount, setDock })`: `nav.mobile-dock.glass.pane`, contendo `div.dock` (o `ref` do portal de hoje) e `div.dock-tabs`;
  - `MiniRow({ song, playing, favorite, progress, onOpen, onToggle, onFavorite })`: a linha do mini player, sem estado próprio (a `PlayerBar` passa os dados de `usePlayer` e da biblioteca);
  - CSS `--dock-h`, a altura real medida com `ResizeObserver` e gravada em `:root`, usada pelo esmaecimento da lista e pelo toast (styles.css:4656).

- [ ] **Step 1: Write the failing tests**

```ts
describe("dockRow", () => {
  it("download na aba Downloads: linha de controle", () => expect(dockRow({ view: "downloads", controls: true, playing: true })).toBe("control"));
  it("download em outra aba: mini player", () => expect(dockRow({ view: "biblioteca", controls: true, playing: true })).toBe("mini"));
  it("nada tocando e sem download: só abas", () => expect(dockRow({ view: "biblioteca", controls: false, playing: false })).toBe("none"));
});
describe("downloadsDot", () => {
  it("ponto fora da aba Downloads", () => expect(downloadsDot("inicio", 2)).toBe(true));
  it("sem ponto na própria aba", () => expect(downloadsDot("downloads", 2)).toBe(false));
  it("sem download, sem ponto", () => expect(downloadsDot("inicio", 0)).toBe(false));
});
```

```tsx
it("um vidro só, abas só com ícone e a ativa com nome", () => {
  const html = renderToStaticMarkup(<MobileDock view="biblioteca" onNavigate={() => {}} activeCount={1} setDock={() => {}} />);
  expect(html.match(/\bpane\b/g)).toHaveLength(1);
  expect(html).toMatch(/aria-current="page"[^>]*>[^]*Biblioteca/);
  expect(html).toContain('aria-label="Início"');
  expect(html).toContain("dock-dot");
});
it("MiniRow: capa, título, coração e play", () => {
  const html = renderPhone(<MiniRow song={SONG} playing={false} favorite={false} progress={0.3} onOpen={() => {}} onToggle={() => {}} onFavorite={() => {}} />);
  expect(html).toContain("mini-cover");
  expect(html).toContain('aria-label="Adicionar às favoritas"');
  expect(html).toContain('aria-label="Tocar"');
  expect(html).toContain('style="transform:scaleX(0.3)"');
});
// styles.test.ts: .mini-title com white-space: nowrap e text-overflow: ellipsis; .mini-cover com width var(--mini-cover) = 44px
```

- [ ] **Step 2: Run** `npx vitest run src/components/dockLogic.test.ts src/components/MobileDock.test.tsx`. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **`MiniRow`** (64 px de altura):
    - capa de 44 px, título e artista numa linha cada, coração (`lib.toggleFavorite`) e play/pause;
    - abre o Tocando agora com o mesmo `open()` de hoje (PlayerBar.tsx:117);
    - progresso de 2 px na base;
    - fundo com 14% de `var(--bar-dark)` (a tinta da capa, background/store.ts:85).
  - **Abas:**
    - ícones de hoje, `aria-label` com o nome e a ativa como pílula com ícone e nome;
    - o destaque com `ActiveMark layoutId="tab-active"` continua;
    - o ponto (`.dock-dot`) aparece quando `downloadsDot` é verdadeiro.
  - **Linha de controle:** `dockRow` decide, e a `ControlBar` continua entrando pelo portal.
  - **Tocando agora aberto:** `:root[data-nowplaying] .mobile-dock { opacity: 0; pointer-events: none }`.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: mini player e abas num vidro só, com ponto de download`

### Task 3: Título grande que vira barra fina, busca pela lupa

**Files:**
- Create: `web/src/components/collapseTitle.ts`, `web/src/components/collapseTitle.test.ts`, `web/src/components/TopBar.tsx`
- Modify:
  - `web/src/App.tsx`: o `ViewFrame` (linha 59) mede a rolagem, e o `App` ganha o encaixe `div.top-slot` com contexto, no padrão do `DockContext`;
  - `web/src/components/PageHead.tsx`;
  - CSS do `page-head` no celular (layout.css:859-878).
- Test: `web/src/components/PageHead.test.tsx` (somar casos)

**Interfaces:**
- Consumes: `usePhone` (Task 1).
- Produces:
  - `titleCollapsed(scrollTop: number, threshold = 56): boolean`;
  - `ScrollContext = createContext({ collapsed: false, toTop: () => {} })`, dado pelo `ViewFrame`;
  - `TopSlotContext` (elemento do encaixe);
  - no `PageHead` do celular: `search` deixa de ser um campo sempre visível e vira um botão-lupa que abre o campo. O estado é `searchOpen`, interno ao `PageHead`. A `TopBar` (título central + lupa) entra por portal no encaixe quando `collapsed`. A lupa da `TopBar` chama `toTop()` e abre o campo.
  - `actions` do `PageHead` no celular: um botão de ícone de 44 px.

- [ ] **Step 1: Write the failing tests**

```ts
it("encolhe depois de 56 px", () => {
  expect(titleCollapsed(55)).toBe(false);
  expect(titleCollapsed(56)).toBe(true);
  expect(titleCollapsed(-20)).toBe(false); // rolagem elástica do iOS
});
```

```tsx
it("celular: lupa no lugar do campo; campo só com a busca aberta", () => {
  const html = renderPhone(<PageHead title="Biblioteca" search={{ value: "", onChange: () => {}, placeholder: "Buscar" }} />);
  expect(html).toContain('aria-label="Buscar"');
  expect(html).not.toContain("<input");
});
it("busca com texto continua aberta (não esconde um filtro ativo)", () => {
  expect(renderPhone(<PageHead title="Biblioteca" search={{ value: "noite", onChange: () => {}, placeholder: "Buscar" }} />)).toContain("<input");
});
```

Em `styles.test.ts`, `.top-bar-title` fica numa linha, com `text-overflow: ellipsis`.

- [ ] **Step 2: Run** os testes acima. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Medir a rolagem:** o `ViewFrame` lê `scrollTop` no `scroll` (passivo) e só grava o estado quando `titleCollapsed` muda.
  - **`TopBar`:**
    - altura de 44 px mais `--safe-t`, sem fundo de vidro;
    - aparece por `opacity` e `translateY(-6px → 0)` em 180 ms;
    - o conteúdo esmaece embaixo dela (`data-fade-start` já existe, `useScrollFade`).
  - **Telas:** o Início não tem `PageHead`, então não tem barra fina.
  - **Playlist aberta:** o título da barra fina é o nome da playlist.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: título grande vira barra fina ao rolar; busca abre pela lupa`

### Task 4: Folha (bottom sheet) e menu da música em folha

**Files:**
- Create:
  - `web/src/components/Sheet.tsx` (contém `Sheet` e `SheetPanel`);
  - `web/src/components/sheetStore.ts`;
  - testes `web/src/components/sheetStore.test.ts` e `web/src/components/Sheet.test.tsx`.
- Modify: `web/src/components/SongMenu.tsx` (no celular, abre em `Sheet`), CSS `.sheet`, `.sheet-veil`.

**Interfaces:**
- Produces:
  - `claimSheet(id: string, close: () => void): void`: fecha a anterior quando o `id` é outro;
  - `releaseSheet(id: string): void`;
  - `topSheet(): string | null`;
  - `Sheet({ id, open, onClose, title?, art?, children })`: portal no `body`, com `div.sheet-veil` e `section.sheet.glass.pane`. Tem alça, Esc (via `useDialog`) e toque no véu, e chama `claimSheet` e `releaseSheet`;
  - `SheetPanel`: a marcação sem o portal, para teste.
- As Tarefas 10 (fila, letra, timer e detalhes) usam `Sheet`.

- [ ] **Step 1: Write the failing tests**

```ts
it("uma folha por vez", () => {
  const a = vi.fn(); claimSheet("menu", a); claimSheet("queue", () => {});
  expect(a).toHaveBeenCalledOnce(); expect(topSheet()).toBe("queue");
});
it("soltar a de cima limpa", () => { claimSheet("menu", () => {}); releaseSheet("menu"); expect(topSheet()).toBeNull(); });
it("reabrir a mesma não fecha ela mesma", () => { const a = vi.fn(); claimSheet("menu", a); claimSheet("menu", a); expect(a).not.toHaveBeenCalled(); });
```

```tsx
it("SheetPanel: alça, capa e nome no topo, um vidro só", () => {
  const html = renderToStaticMarkup(<SheetPanel title="Manhã Vermelha" art={<img alt="" />}><button>Tocar a seguir</button></SheetPanel>);
  expect(html.match(/\bpane\b/g)).toHaveLength(1);
  expect(html).toContain("sheet-handle");
  expect(html).toContain('role="dialog"');
});
```

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Folha:** sobe com `transform: translateY(100% → 0)` em 320 ms `cubic-bezier(0.32, 0.72, 0, 1)` e desce em 200 ms.
  - **Véu:** usa `opacity`.
  - **Limites:** a folha vai até `calc(100dvh - 64px)` e rola por dentro; o espaço de baixo é `--safe-b`.
  - **`SongMenu` no celular:** as mesmas ações de hoje (`SongMenu.tsx:22-70`) em lista de 52 px, com a capa e o nome da música no topo. No desktop continua o menu flutuante.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: folha de baixo, uma por vez, e o menu da música nela`

### Task 5: Conferência da 2a e PR

- [ ] `cd web && npm test && npm run build`: tudo passa.
- [ ] **Fotos.**
  - Com as ferramentas locais (`plans/ferramentas-perf/app/api.sh`, `serve.mjs` e `plans/mockups/interface-polida/ferramentas/telas.mjs`), em 390×844 e 360×780, nos dois temas.
  - Comparar com `fotos-celular/biblioteca.webp` e `gestos.webp`: barra de baixo, barra fina, folha do menu e conteúdo sem cartão.
  - Conferir os quatro cantos e lados do vidro de baixo e da folha.
- [ ] **Medida no Redmi pelo cabo** (`plans/ferramentas-perf/`):
  - GPU por quadro e quadros perdidos ao rolar a Biblioteca, comparando com a `main` antes do PR.
  - Tem que ficar igual ou melhor. Esperado: melhor, porque sai o vidro do `PageHead` e dos cartões.
- [ ] **PR:** "Interface polida 2a/6: celular, estrutura", com fotos antes e depois e os números do Redmi. Desktop: uma foto de 1440 px mostrando que não mudou.

---

## PR 2b: telas

**Branch:** `feat/interface-polida-celular-telas`, a partir da `main` com a 2a.

### Task 6: Barra fina com voltar e sobras da 2a

Vem do registro da 2a: o voltar da barra fina, a regra da barra de baixo e os menores que a revisão deixou para a 2b.

**Files:**
- Modify:
  - `web/src/components/TopBar.tsx` e `web/src/components/PageHead.tsx:221`;
  - `web/src/components/dockLogic.ts`, `web/src/App.tsx:141`;
  - `web/src/components/Sheet.tsx` (`.sheet-title`);
  - `web/src/layout.css` (clamp de `.head-title`, grade do Downloads deitado).
- Test: `TopBar.test.tsx` (criar), `dockLogic.test.ts`, `Sheet.test.tsx`, `sheetLife.test.ts`, `ToastCard.test.tsx`, `styles.test.ts`.

**Interfaces:**
- Consumes: `PageHead` `back?: { label: string; onClick: () => void }` (PageHead.tsx:33), que já existe.
- Produces:
  - `TopBar({ title, onSearch?, back? })`. Com `back`, o lado esquerdo mostra um botão de 44 px com a seta de voltar e `aria-label={`Voltar para ${back.label}`}`. O `PageHead` passa o mesmo `back` que já recebe.
  - `showControlRow(view: View, hasJob: boolean): boolean`, que devolve `hasJob && view === "downloads"`. Substitui `dockRow`: os casos `"mini"` e `"none"` não eram usados, porque a `PlayerBar` decide sozinha.

- [ ] **Step 1: Write the failing tests**

```tsx
it("barra fina com voltar: botão de 44 px com o destino no nome", () => {
  const html = renderToStaticMarkup(<TopBar title="Noites de Galeria" back={{ label: "Biblioteca", onClick: () => {} }} />);
  expect(html).toContain('aria-label="Voltar para Biblioteca"');
});
it("sem voltar: lado esquerdo vazio", () => expect(renderToStaticMarkup(<TopBar title="Biblioteca" />)).not.toContain("Voltar"));
```

```ts
it("linha de controle só na aba Downloads com job", () => {
  expect(showControlRow("downloads", true)).toBe(true);
  expect(showControlRow("library", true)).toBe(false);
  expect(showControlRow("downloads", false)).toBe(false);
});
```

Somar a esses:
- `Sheet.test.tsx`: `.sheet-title` leva `title` com o nome inteiro.
- `sheetLife.test.ts`: `closeMs()` devolve 120 com movimento reduzido.
- `ToastCard.test.tsx`: os modos `installing` e `closable`.
- `styles.test.ts`:
  - no celular, nenhuma regra de `.head-title` com `line-clamp`;
  - na grade do Downloads deitado (`max-height: 500px`), a coluna do título tem `min-width: 0`.

- [ ] **Step 2: Run** `npx vitest run src/components`. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Voltar:** `TopBar` com `back`, e o `PageHead` repassa o `back`.
  - **Uma barra só:** o `ViewFrame` lê `useIsPresent()` do `motion` e põe `present` no `ScrollContext` (`{ collapsed, toTop, present }`). O `PageHead` só faz o portal da barra fina com `present`. Assim, na troca de aba, a tela que sai não põe a barra dela, e nunca há duas `.top-bar` empilhadas.
  - **Leitor de tela:** com o título encolhido, a lupa do cabeçalho grande sai da árvore de acessibilidade (`aria-hidden` e `tabIndex={-1}`). Fica um "Buscar" só, o da barra fina.
  - **Regra da barra de baixo:** `dockRow` sai, e o `App` usa `showControlRow`.
  - **CSS:**
    - o clamp de 1 linha de `.head-title` (layout.css:808, `max-height: 700px`) deixa de valer no celular;
    - a coluna do título na grade do Downloads deitado ganha `min-width: 0`, para o título com reticências não apertar o campo do link.
  - **Fica de fora (ruling da 2a):** medir o `--dock-h` por `requestAnimationFrame`. A medida no Redmi não pediu.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: voltar na barra fina, uma barra por vez e sobras da 2a`

### Task 7: Folha alta e janelas em folha

As janelas de conferir e trocar áudio (Task 13) e a de detalhes (Task 12) passam a abrir na folha no celular. Para isso, a folha precisa caber conteúdo alto, com as ações sempre à vista.

**Files:**
- Modify:
  - `web/src/components/Sheet.tsx` (`Props`, `SheetPanel`);
  - `web/src/components/AudioChoice.tsx:43-100` (`ShellProps`, `DialogShell`);
  - `web/src/layout.css` (bloco da folha).
- Test: `Sheet.test.tsx`, `AudioChoice.test.tsx` (criar), `styles.test.ts`.

**Interfaces:**
- Consumes: `Sheet`, `SheetPanel`, `closeMs` (2a); `usePhone`.
- Produces:
  - `Sheet` e `SheetPanel` ganham `sub?: string` (embaixo do título, `small muted`), `tall?: boolean` (classe `sheet-tall`) e, no `SheetPanel`, `onClose?: () => void`. Com `onClose`, o cabeçalho mostra o X (`aria-label="Fechar"`, 44 px), como pede o design (alça, X, véu).
  - `shellMode(phone: boolean, sheet?: string): "sheet" | "modal"`, em `AudioChoice.tsx`: devolve `"sheet"` só com `phone` e `sheet` juntos.
  - `DialogShell` ganha `sheet?: string`, o id da folha na loja. Em modo `"sheet"`, ele renderiza `<Sheet id={sheet} open={isPresent} tall title sub opener onClose>`, com o `<p class="sr-only" role="status">` do anúncio dentro.
  - A saída usa `usePresence()` do `motion`: quando sai, a folha recebe `open={false}` e chama `safeToRemove` depois de `closeMs()`.
  - Sem `sheet`, e no desktop, o `DialogShell` continua igual. As outras janelas (excluir playlist, colar lista, atualizar playlist) não mudam nesta parte.

- [ ] **Step 1: Write the failing tests**

```tsx
it("folha alta com subtítulo e X", () => {
  const html = renderPhone(
    <SheetPanel tall title="Trocar áudio" sub="Noite Sem Fim" onClose={() => {}}>
      <p>opções</p>
      <div className="modal-actions"><button>Trocar</button></div>
    </SheetPanel>,
  );
  expect(html).toContain("sheet-tall");
  expect(html).toContain("Noite Sem Fim");
  expect(html).toContain('aria-label="Fechar"');
});
it("janela vira folha só no celular e só quando pede", () => {
  expect(shellMode(true, "audio")).toBe("sheet");
  expect(shellMode(true)).toBe("modal");
  expect(shellMode(false, "audio")).toBe("modal");
});
```

Em `styles.test.ts`:
- `.sheet-tall` tem `max-height: calc(100dvh - var(--safe-t) - 24px)`;
- `.sheet-tall .sheet-body` tem `overflow-y: auto`, `overscroll-behavior: contain` e `min-height: 0`;
- `.sheet-tall .modal-actions` tem `position: sticky`, `bottom: 0` e nenhum `backdrop-filter`.

- [ ] **Step 2: Run** `npx vitest run src/components/Sheet.test.tsx src/components/AudioChoice.test.tsx src/styles.test.ts`. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **A folha alta** é uma coluna. A alça e o cabeçalho ficam fixos, e o `.sheet-body` rola por dentro.
  - **As ações de baixo:** o `.modal-actions`, em qualquer profundidade dentro da folha alta, gruda embaixo (`sticky`). Ele ganha:
    - um fundo da cor do vidro da folha a 92% de opacidade, sem desfoque próprio;
    - uma linha de 1 px `var(--line)` em cima;
    - `padding-bottom: calc(12px + var(--safe-b))`.
  - **Rolagem dentro dos corpos:** nenhuma área dentro do corpo pode ter rolagem própria no celular, senão o `sticky` não funciona. Conferir `.ac-body` e a lista do Conferir.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: folha alta com ações fixas; janelas de áudio podem abrir em folha`

### Task 8: Biblioteca (estante, cabeçalho, seção Músicas, rodapé)

**Files:**
- Create: `web/src/components/Shelf.tsx`, `web/src/views/libraryLine.ts`, testes `web/src/views/libraryLine.test.ts`, `web/src/components/Shelf.test.tsx`
- Modify: `web/src/views/Library.tsx` (cabeçalho 541-571, chips 519-537, lista 137-185), CSS

**Interfaces:**
- Consumes: `usePhone`, `glass` (Task 1); `PageHead` com lupa (Task 3).
- Produces:
  - `libraryLine(songs: { duration: number; size: number }[]): string`, que devolve `"8 músicas · 29 min · 4,1 MB"` usando `plural`, `totalDuration` e `bytes` de `format.ts`;
  - `Shelf({ items, onPick })` com `items: ShelfItem[]`;
  - `ShelfItem = { key: string; title: string; sub: string; covers: string[]; kind: "fav" | "playlist" | "recent" | "top" }`;
  - `onPick(key)` escolhe o mesmo filtro do chip de hoje e rola até a seção "Músicas".

- [ ] **Step 1: Write the failing tests**

```ts
it("linha da biblioteca", () => {
  const songs = Array.from({ length: 8 }, () => ({ duration: 217.5, size: 537_395 }));
  expect(libraryLine(songs)).toBe("8 músicas · 29 min · 4,1 MB");
});
it("uma música", () => expect(libraryLine([{ duration: 60, size: 1024 ** 2 }])).toBe("1 música · 1 min · 1 MB"));
```

```tsx
it("estante: Favoritas com coração, playlist com mosaico de até 4 capas, nome comprido com reticências", () => {
  const html = renderToStaticMarkup(<Shelf items={[FAV, { ...PL, title: "Uma playlist com um nome muito comprido demais" }]} onPick={() => {}} />);
  expect(html).toContain("shelf-fav");
  expect(html.match(/shelf-cover-tile/g)).toHaveLength(4);
});
```

Em `styles.test.ts`: `.shelf-title` fica numa linha com reticências, e `.shelf-card` tem 136 px de largura no celular.

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Cabeçalho do celular:**
    - título, lupa (Task 3) e "⋯" (as ações de hoje: atualizar e abrir pasta);
    - abaixo, a linha `libraryLine`, com os botões de aleatório e tocar (o play amarelo de hoje, 52 px).
  - **Estante "Playlists":**
    - cartões Favoritas, as playlists da pasta (por `updated_at`), Recentes (`lib.stats.recent`, "Tocadas há pouco") e Mais tocadas (`stats.top`, "Mais ouvidas");
    - rola na horizontal com `scroll-snap`;
    - "Ver todas" escolhe o filtro Playlists, que mostra a `PlaylistGrid` de hoje.
  - **Seção "Músicas":**
    - à direita, um botão com o nome do filtro atual ("Todas", "Favoritas", nome da playlist…) que abre o menu Filtrar de hoje;
    - os chips saem do celular. Esta é a decisão do plano: o mockup não tem chips, e a estante mais esse botão cobrem os mesmos filtros.
  - **Rodapé:** depois da lista, `libraryLine` das músicas filtradas, centralizado e `faint`.
  - **Playlist aberta:** sem estante. Título é o nome da playlist, e o voltar aparece também na barra fina (Task 6).
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: Biblioteca com estante de playlists, seção Músicas e rodapé`

### Task 9: Início

**Files:**
- Create: `web/src/components/pasteLogic.ts` e o teste dele
- Modify:
  - `web/src/views/Home.tsx` (título 45-49, `PasteForm` 51, `Favorites` 52, `Recent` 68-110);
  - `web/src/components/PasteForm.tsx`;
  - `web/src/android.ts:27-29` e `web/src/android.test.ts:20-31`.

**Interfaces:**
- Produces:
  - `pasteFromClipboard(read: () => Promise<string>): Promise<string | null>`: devolve o texto aparado, ou `null` quando a leitura falha ou o texto vem vazio;
  - `recentSongs(songs: LibrarySong[], n = 10): LibrarySong[]`: por `added` decrescente.
- `deviceWord()` passa a devolver `"aparelho" | "computador"`.

- [ ] **Step 1: Write the failing tests**

```ts
it("cola o texto aparado", async () => expect(await pasteFromClipboard(async () => "  https://open.spotify.com/x \n")).toBe("https://open.spotify.com/x"));
it("negado: null, sem lançar", async () => expect(await pasteFromClipboard(async () => { throw new DOMException("denied", "NotAllowedError"); })).toBeNull());
it("vazio: null", async () => expect(await pasteFromClipboard(async () => "   ")).toBeNull());
it("baixadas há pouco: mais novas primeiro, no máximo n", () => expect(recentSongs([A(1), B(3), C(2)], 2).map((s) => s.id)).toEqual(["b", "c"]));
```

Em `android.test.ts`: `deviceWord()` devolve `"aparelho"` com `?android=1`.

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Topo:**
    - no celular, marca pequena e título à esquerda ("Cole um link." / "Leve a playlist.");
    - o texto: `Spotify, Deezer ou YouTube Music em MP3, com capa e tags, salvos direto no seu ${deviceWord()}.`
  - **Campo:**
    - o botão **Colar** fica dentro do campo, à direita;
    - com `null`, o botão só dá foco ao campo. Sem toast e sem erro.
  - **Continuar:** botão e nota do limite de 100 músicas, como hoje.
  - **"Baixadas há pouco":** estante com `recentSongs`, cartões de capa de 120 px; tocar num cartão toca a música. Some quando a biblioteca está vazia.
  - **"Não tem um link?":** vira lista, com uma linha de 56 px por opção, com seta. As opções são as de `Favorites.tsx`.
  - **"Nesta sessão":** continua abaixo, só quando houver job.
  - **Settings.tsx:264:** conferir que a frase continua natural com "aparelho".
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: Início com botão Colar, baixadas há pouco e opções em lista`

### Task 10: Downloads

**Files:**
- Create: `web/src/views/jobLine.ts` e o teste dele
- Modify: `web/src/views/Downloads.tsx` (cabeçalho 115-127, `parts` 160-167, cartão 175-241, vazio 139-150) e CSS.

**Interfaces:**
- Produces:
  - `jobCounts(job: Job): { done: number; failed: number; queued: number }`;
  - `jobLine(job: Job): string`, que devolve `"12 de 40 · 2,4 MB/s · ~3 min"`, reaproveitando `parts` (160-167) e as funções `speed` e `plural` de `format.ts`;
  - o tipo `Job` é o mesmo de `types.ts`.

- [ ] **Step 1: Write the failing tests**

Escrever `jobCounts` e `jobLine` para três casos:
- **job andando:** 12 prontas, 1 falha e 27 na fila, a 2,4 MB/s, com ~3 min restantes;
- **job terminado:** sem velocidade nem tempo, `"40 de 40"`;
- **job sem música ainda:** `"0 de 0"`, sem dividir por zero.

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar** no celular:
  - **Cabeçalho:** título e o `LinkForm` compacto (`inline`).
  - **Chips:** os jobs de hoje (119-123).
  - **Cartão do job** (`soft-card`): mosaico da capa, título, barra, `jobLine` e as contagens em três números ("prontas", "falha", "na fila"), sendo a de falha em `--danger` quando for maior que 0.
  - **Lista:** a `TrackList` de hoje. A falha mostra o botão "Escolher áudio" como botão de verdade, de 36 px.
  - **Sem download:** um estado vazio pequeno (ícone, uma linha e um link "Ir para o Início").
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: Downloads com contagens do job e estado vazio pequeno`

### Task 11: Ajustes

**Files:**
- Create: `web/src/components/SettingGroup.tsx` e o teste dele
- Modify:
  - `web/src/views/Settings.tsx` (abas 37-42, Geral 215-240, Cores 241-246, Sistema 248-272);
  - `web/src/background/BackgroundColors.tsx`;
  - CSS.

**Interfaces:**
- Produces:
  - `SettingGroup({ title, children })`: um `soft-card` com raio de 20 px. No celular, cada linha tem um ícone de 32 px à esquerda, o nome, um valor ou controle e 56 px de altura mínima.
  - `releaseUrl(version: string): string`: devolve `https://github.com/1Kibe/trackport/releases/tag/v${version}`.

- [ ] **Step 1: Write the failing tests**
  - `releaseUrl("0.3.3")` devolve o endereço de tag esperado.
  - `SettingGroup` renderiza o título como `h2` e não tem `pane`.
- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar** no celular:
  - **Abas como chips:** visual da parte 1, roláveis na horizontal.
  - **Geral:** grupos Aparência (tema), Músicas (pasta) e Download (formato e paralelo). O caminho da pasta fica na fonte normal, quebrando por `/` e `\`.
  - **Cores do fundo:** as cores da capa atual e as paletas viram amostras redondas de 36 px, com a escolhida marcada.
  - **Sistema:** ganha o grupo "Sobre", com "TrackPort {versão}" e o botão **Novidades**, que abre `releaseUrl` pelo mesmo caminho de link externo da "Ajuda". O `UpdateRow` fica nesse mesmo grupo.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: Ajustes em grupos, cores em amostras e Sobre com Novidades`

### Task 12: Tocando agora no celular e as folhas dele

**Files:**
- Create: `web/src/nowplaying/npLogic.ts` e o teste dele
- Modify:
  - `web/src/components/NowPlaying.tsx` (toolbar, `np-card` 338-349, `Info`);
  - `web/src/components/NpExtras.tsx` (sem volume no celular);
  - `web/src/components/QueuePanel.tsx`, o `SleepMenu` (QueuePanel.tsx:224) e `web/src/components/SongDetailsDialog.tsx`, que abrem em `Sheet` no celular. Detalhes vai pelo `DialogShell` com `sheet="details"`; fila e letra usam a folha alta (`tall`). Tudo isso vem da Task 7;
  - `web/src/components/LyricsView.tsx`, que abre inteira em `Sheet`;
  - CSS do celular (layout.css:1110-1175 passa a valer até 860 px).
- Test: `web/src/components/NowPlaying.test.tsx` (somar casos)

**Interfaces:**
- Consumes: `Sheet` (Task 4); `useLyrics` (LyricsView.tsx:12); `p.context` (player.tsx:69).
- Produces:
  - `formatBadge(size: number, duration: number): string`: devolve `"MP3 · 245 kbps"` com `Math.round(size * 8 / duration / 1000)`, e só `"MP3"` quando `size` ou `duration` é ≤ 0;
  - `npShort(height: number): boolean`: `height < 820`, onde `height` é `innerHeight` menos as áreas seguras;
  - `npEscape(top: string | null): "sheet" | "close"`: o que o Esc (e depois o "voltar" da parte 3) faz com o Tocando agora aberto;
  - `NowPlayingBody({ song, context, short })`: o miolo do `NowPlaying` sem o portal, exportado para teste.

- [ ] **Step 1: Write the failing tests**

```ts
it("selo estimado", () => expect(formatBadge(6_094_375, 199)).toBe("MP3 · 245 kbps"));
it("sem duração: só o formato", () => { expect(formatBadge(1000, 0)).toBe("MP3"); expect(formatBadge(0, 120)).toBe("MP3"); });
it("tela baixa abaixo de 820", () => { expect(npShort(819)).toBe(true); expect(npShort(820)).toBe(false); });
it("Esc fecha a folha antes do Tocando agora", () => { expect(npEscape("queue")).toBe("sheet"); expect(npEscape(null)).toBe("close"); });
```

```tsx
it("celular: sem volume, sem pane, com selo e 'Tocando de'", () => {
  const html = renderPhone(<NowPlayingBody song={SONG} context="Noites de Galeria" short={false} />);
  expect(html).not.toMatch(/\bpane\b/);
  expect(html).not.toContain("np-volume");
  expect(html).toContain("Tocando de");
  expect(html).toContain("MP3 · ");
});
it("tela baixa: sem cartão da letra, com ícone de letra na linha de baixo", () => {
  const html = renderPhone(<NowPlayingBody song={SONG} context="Todas as músicas" short={true} />);
  expect(html).not.toContain("np-lyrics-card");
  expect(html).toMatch(/class="np-bottom"[^]*aria-label="Letra"/);
});
```

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar** no celular:
  - **Topo:**
    - alça;
    - seta para baixo, que fecha;
    - "Tocando de" com `p.context` (em `--fs-caps`) e o nome abaixo;
    - "⋯", que abre o menu da música em folha.
  - **Meio:** o CD de hoje, com `--cd: min(340px, calc(100vw - 50px), calc(100dvh * .39))`, como no mockup.
  - **Título:** título (com reticências) e coração, artista e `formatBadge`.
  - **Barra e controles:** a barra com os tempos e os cinco controles.
  - **Cartão da letra** (`soft-card`): mostra a linha atual quando `synced`; ao tocar, abre a letra inteira em folha. Com `npShort`, o cartão some e o ícone "Letra" vai para a linha de baixo.
  - **Linha de baixo:** fila, timer, detalhes e "⋯", cada um abrindo a sua folha, uma de cada vez.
  - **Esc:** com folha aberta, fecha a folha (`topSheet()`); sem folha, fecha o Tocando agora.
  - **Abrir e fechar:** sobe de baixo com `translateY`, em 420 ms com a curva da folha.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: Tocando agora novo, com selo, cartão da letra e folhas`

### Task 13: Conferir e trocar áudio em folha

O design está na seção "Conferir e trocar áudio" e as fotos em `fotos-celular/` (`audio-certo`, `conferir`, `audio-andamento`). O mockup é o `celular.html`, nos botões "Áudio:" do painel. Os fluxos, os textos e as proteções continuam os de hoje: nada vem marcado, nada baixa antes da confirmação, e "Trocar N áudios" só aparece na etapa de revisar. Esta tarefa muda a apresentação no celular. O desktop fica para a parte 5.

**Files:**
- Create: `web/src/review/durationLook.ts` e o teste dele
- Modify:
  - `web/src/components/AudioChoice.tsx` (`SongBox` 102, `AudioChoice` 684-717);
  - `web/src/components/AudioOptions.tsx` (as linhas de opção: `.ac-options` com `role="radiogroup"`, `.ac-opt` com rádio nativo, `.ac-listen`);
  - `web/src/components/AudioBatch.tsx` (`SongPanel` 74, chamadas de `DialogShell` 335/358/398/459, barra "Anterior / Próxima / Lista" 481-490);
  - CSS do celular.
- Test: `AudioBatch.test.tsx` (somar casos), `durationLook.test.ts`, `styles.test.ts`.

**Interfaces:**
- Consumes: `DialogShell` com `sheet` (Task 7); `diffLabel` e `durationLine` (review/logic.ts:107-125); `counterLabel` (review/batch.ts:65).
- Produces:
  - `TOLERANCE_S = 5`: o mesmo valor do `TOLERANCE` de `src/trackport/identity.py:23`, com um comentário apontando para lá;
  - `durationOff(origin: number, file: number): boolean`: devolve `true` quando as duas durações são maiores que 0 e diferem em mais de `TOLERANCE_S`;
  - `originFileLine(origin: number, file: number): string`: devolve `"Origem 4:03 · Arquivo 4:18"`; com o arquivo sem duração, só `"Origem 4:03"`.

- [ ] **Step 1: Write the failing tests**

```ts
it("foge da origem acima de 5 s", () => {
  expect(durationOff(243, 258)).toBe(true);
  expect(durationOff(243, 248)).toBe(false);
  expect(durationOff(243, 0)).toBe(false);
});
it("linha origem e arquivo", () => {
  expect(originFileLine(243, 258)).toBe("Origem 4:03 · Arquivo 4:18");
  expect(originFileLine(243, 0)).toBe("Origem 4:03");
});
```

Em `AudioBatch.test.tsx`, renderizando o `SongPanel` com `renderPhone`:
- a opção escolhida tem o rádio `checked` e a classe `is-selected`, que já existem hoje;
- cada opção tem um "Ouvir" com `aria-label` que leva o nome da fonte;
- nenhuma classe `pane` nem `glass` aparece dentro do painel;
- com `load` carregando, saem 3 linhas-esqueleto (`ac-skel`) e o texto "Procurando opções de áudio…".

Em `styles.test.ts`, no celular:
- `.ac-opt` tem `min-height: 64px`;
- o "Ouvir" (`.ac-listen`) tem 44×44 px;
- `.ac-opt.is-selected` usa `var(--row-on)`;
- `.ac-dur.is-off` usa `var(--warn)`.

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar** no celular.
  - **Folha:** `AudioChoice` e `AudioBatch` passam `sheet="audio"` ao `DialogShell`, com o nome da música como `sub`. Abrir a janela fecha a folha que estiver aberta (a loja da 2a).
  - **Topo** (`SongBox`): capa de 48 px, título e artista com reticências, e `originFileLine`. Na parte do arquivo vai `.ac-dur.is-off` quando `durationOff`.
  - **Opção:** cada opção é uma linha de 64 px com:
    - fonte e canal;
    - duração com `diffLabel`;
    - os selos de hoje;
    - "Ouvir" de 44 px;
    - à direita, o rádio nativo de hoje, desenhado como um círculo que vira check na escolhida.
  - **Escolhida e rejeitada:** a escolhida ganha o fundo `--row-on`. As rejeitadas ficam em `--danger`, com a nota de hoje.
  - **Conferir:**
    - "2 de 5", com "Anterior" e "Próxima", fica no topo do corpo;
    - "Lista" troca as opções pela lista das músicas, com os chips "Escolhida" e "Para depois";
    - as ações de baixo são as de hoje (contador, "Decidir depois", "Está certa", "Revisar trocas"), no `.modal-actions` fixo da Task 7.
  - **Revisar trocas:** igual a hoje, na mesma folha.
  - **Descartar N escolhas?** Continua como diálogo por cima da folha (o modal fica na camada 40, acima da folha 38/39), com o vidro de CSS.
  - **Estados:** os de hoje (carregando, nenhuma opção boa, erro com "Tentar de novo", "N escolhas enviadas" com a barra), com o visual do mockup.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: conferir e trocar áudio na folha, com linhas de opção do mockup`

### Task 14: Avisos de troca e cartão de trocas

**Files:**
- Modify:
  - `web/src/components/SwapNotices.tsx` (`swap-notice glass` 45 e 63);
  - `web/src/components/SwapQueueCard.tsx:36`;
  - `web/src/review/swapCard.ts`;
  - CSS (o bloco do celular de `.update-toast`, styles.css:4796-4840).
- Test: `SwapQueueCard.test.tsx`, `swapCard.test.ts`, `styles.test.ts`.

**Interfaces:**
- Consumes:
  - `cardTotals` (review/swapCard.ts:26);
  - `glass(phone, "soft")` (2a);
  - o vidro do aviso de versão do celular (decisão 16).
- Produces: `totalsLine(t: ReviewTotals): string`, que devolve `"2 na fila · 1 baixando · 6 concluídas · 1 com erro"`, pulando as partes zeradas, e `""` quando tudo é zero.

- [ ] **Step 1: Write the failing tests**

```ts
it("totais numa linha, sem os zeros", () => {
  expect(totalsLine({ queued: 2, downloading: 1, done: 6, cancelled: 0, error: 1 })).toBe("2 na fila · 1 baixando · 6 concluídas · 1 com erro");
  expect(totalsLine({ queued: 0, downloading: 0, done: 1, cancelled: 0, error: 0 })).toBe("1 concluída");
});
```

`cancelled` não entra na linha: as canceladas não aparecem no cartão.

Em `SwapQueueCard.test.tsx`, com `renderPhone`, o cartão:
- tem `soft-card`;
- não tem `pane` nem `glass`;
- mostra `totalsLine`;
- mostra as ações como chips (`chip`).

Em `styles.test.ts`, no celular, `.swap-notice` e `.update-toast` saem do mesmo bloco: mesmo `background`, `backdrop-filter: blur(30px) saturate(160%)` e raio `var(--card-r)`.

- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implementar** no celular.
  - **Avisos de troca:**
    - o mesmo vidro e as mesmas margens do aviso de versão (os seletores entram no mesmo bloco de CSS);
    - "Trocando o áudio de X" ganha 3 px de progresso embaixo;
    - o resultado tem "Ver" e o X, cada um com 44 px de alvo.
  - **Pilha:** os avisos de troca ficam logo acima da barra de baixo. Com o aviso de versão à mostra, sobem a altura dele mais 8 px. A altura vem de `--update-h`, medida por `ResizeObserver` como o `--dock-h`.
  - **Tocando agora:** os avisos de troca somem atrás dele, como o aviso de versão (`:root[data-nowplaying]`).
  - **Cartão de trocas:** passa a `glass(phone, "soft")`.
    - Os totais saem de `totalsLine`.
    - "Cancelar as da fila" e "Limpar concluídas" viram chips.
    - Cada música é uma linha com o estado de hoje e "Tentar de novo" na que deu erro.
- [ ] **Step 4: Run** `npx vitest run`. Esperado: PASS.
- [ ] **Step 5: Commit** `Celular: avisos de troca no vidro do aviso de versão e cartão de trocas soft`

### Task 15: Conferência da 2b e PR

- [ ] `npm test && npm run build`: tudo passa.
- [ ] **Fotos.**
  - Telas Biblioteca (e playlist aberta, rolada, com o voltar na barra fina), Início, Downloads (vazio e com job, usando o mock de download das ferramentas), Ajustes (as quatro abas) e Tocando agora (com e sem letra).
  - Áudio: "Qual é o áudio certo?", "Trocar áudio" (com opções e carregando), Conferir (opções, Lista e Revisar trocas), avisos de troca (andamento e resultado, com e sem o aviso de versão) e cartão de trocas em Downloads. Conferir também a 360×640, com as ações de baixo à vista.
  - Em 390×844 e 360×780, nos dois temas.
  - Comparar com cada foto de `fotos-celular/` (inclusive `audio-certo`, `conferir`, `audio-andamento` e `trocas`). Conferir cantos e lados de cada cartão e de cada folha, e que nada corta a 360 px.
  - Desktop a 1440×900 igual à `main`.
- [ ] **Medida no Redmi:** rolar a Biblioteca (com a estante), abrir o Tocando agora e abrir uma folha de áudio alta. Igual ou melhor que a `main` antes da 2a.
  - Use `plans/ferramentas-perf/app/medir-app.mjs` com `LINHA=1 CEL=1`: a mídia sai forçada em mudo, para não tirar o foco de áudio do app de música de quem usa o celular.
  - Rode com uma vigia do estado do `app.trackport` no `dumpsys media_session`, como na 2a.
- [ ] **PR:** "Interface polida 2b/6: celular, telas", com fotos e números.
