# Interface polida, parte 6: Ctrl+K, atalhos e arrastar link — plano de implementação

> **Para quem executa:** use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam caixas (`- [ ]`).

**Objetivo:** no desktop, o mouse e o teclado fazem o papel dos gestos: Ctrl+K abre uma busca única, espaço e ←/→ comandam o player, Esc fecha o que está por cima e um link solto na janela começa o download.

**Arquitetura:**
- **Atalhos:** uma função pura (`shortcuts.ts`) decide o que cada tecla faz. O ouvinte de teclado que já existe em `player.tsx` passa a usá-la e continua sendo o único.
- **Busca:** uma função pura (`paletteLogic.ts`) monta os quatro grupos. `CommandPalette.tsx` desenha a janela e abre pelo evento `tp:open-palette`.
- **Link solto:** `dropLink.ts` entrega o texto ao campo do Início, que segue o mesmo caminho de quem colou e apertou Continuar. `DropLink.tsx` mostra "Solte para baixar".

**Stack:** React 19, TypeScript, Vite 8, vitest 5 (ambiente `node`, componentes testados com `renderToStaticMarkup`), CSS puro, `motion` 15.

**Spec:** `docs/design/specs/2026-12-08-interface-polida-design.md`, seções "Desktop" e "Mouse e teclado (no lugar dos gestos)". Roteiro: `docs/design/plans/2026-12-08-interface-polida.md`, Parte 6. Visual: `docs/design/mockups/interface-polida/desktop.html` (`.paleta`, `.pi`, `.solta`) e `fotos-desktop/mouse.webp`, `arrastar.webp`.

## Global Constraints

- Celular (até 860 px) não muda: a busca e o link solto não são montados (`phone` de `PHONE_QUERY`).
- A parte 5 mexe na estrutura do desktop ao mesmo tempo. Em arquivo que já existe, só os trechos citados em cada tarefa. CSS novo em arquivo próprio ao lado do componente. Não tocar em `styles.css`, `layout.css`, `Sidebar.tsx` nem `NowSide.tsx`.
- Contrato: a busca também abre pelo evento `window` `"tp:open-palette"` (um `CustomEvent`, disparado pelo botão de busca da lateral da parte 5).
- Seda, vidro e CD sem mudança de shader. Nada de `.pane` novo: a busca usa o vidro de CSS (`.glass`).
- Animações só com `transform` e `opacity`; `prefers-reduced-motion` tira a animação decorativa.
- Tema claro: texto de destaque em `var(--accent-text)`.
- Textos em português, como no spec. Grupos: `Músicas`, `Playlists`, `Telas`, `Ações`. Ações: `Colar um link e baixar`, `Trocar o tema`, `Abrir a pasta das músicas`. Arraste: `Solte para baixar` e `Link do Spotify, Deezer ou YouTube Music, ou uma lista de músicas`.
- MIT: nada de código copiado de referências.
- Commits, ramos, comentários e docs sem menção a ferramenta de IA. Mensagens de commit em português, no estilo do `git log`.

## Review Focus

1. **Espaço na linha da música** (que já trata o espaço sozinha): toca aquela música, sem o atalho global pausar logo em seguida. Teste na Task 1.
2. **Esc com o menu da música aberto por cima do Tocando agora:** fecha só o menu. Teste na Task 1.
3. **Arrastar algo de dentro do app** (uma capa, o link de Ajuda): não aparece "Solte para baixar" nem começa download. Teste na Task 3.
4. **Busca sem acento** ("musica", "manha"): acha "Música" e "Manhã". Teste na Task 2.
5. **Link solto estando em outra tela** (o Início ainda não montou): o texto não se perde. Teste na Task 3.

## Rulings

Decisões tomadas sem perguntar; cada uma com o custo se estiver errada.

1. **←/→ passam a trocar de música** (spec). O pular 5 s, que eles faziam, vai para Shift+←/→. Custo: quem tinha o costume antigo estranha; troca de uma linha.
2. **Ctrl+K não age com o cursor num campo de texto** (a tarefa pede "nunca age em campo"). Custo: com o cursor no campo de link, o navegador usa o Ctrl+K dele; uma linha para mudar.
3. **Com janela ou menu por cima (fora o Tocando agora), o teclado do player e o Ctrl+K não agem.** Custo: espaço não pausa com a fila aberta; uma condição.
4. **Espaço num botão em foco continua sendo do botão** (como hoje). Custo: depois de clicar em "Próxima" com o mouse, o espaço repete o botão em vez de pausar.
5. **Busca vazia mostra só Telas e Ações;** músicas (6) e playlists (4) aparecem ao digitar. Custo: ajustar dois limites.
6. **Música escolhida na busca toca a biblioteca inteira a partir dela** ("Todas as músicas"). Custo: quem esperava só aquela música vê as próximas na fila.
7. **"Colar um link e baixar" lê a área de transferência;** com link ou lista, começa o download; sem isso (ou sem permissão), só leva ao campo do Início. Sem o selo "Ctrl V" do mockup, porque esse atalho não existe fora do campo. Custo: acrescentar o selo e o atalho.
8. **Arrastar não vale com janela ou Tocando agora aberto,** nem substitui o soltar dentro de um campo de texto (ali o navegador insere o texto). Arquivos soltos ficam como hoje. Custo: pequeno ajuste no guarda.

---

### Task 1: atalhos numa função pura

**Arquivos:**
- Criar: `web/src/shortcuts.ts`
- Teste: `web/src/shortcuts.test.ts`
- Modificar: `web/src/player.tsx` (só `isTyping`, linhas 205–209, e o efeito `// atalhos:`, linhas ~710–733)
- Modificar: `web/src/components/NowPlaying.tsx` (só o efeito do Esc, linhas ~581–587)
- Modificar: `web/src/components/SongMenu.tsx` (só o efeito do Esc, linhas ~95–106)
- Modificar: `web/src/components/PlayerBar.tsx` (só dois `title`: `Anterior (←)` e `Próxima (→)`)

**Interfaces:**
- Produz:

```ts
export const OPEN_PALETTE = "tp:open-palette";
export const CLOSE_FULLSCREEN = "tp:close-fullscreen";
export type Action = "toggle" | "prev" | "next" | "back" | "forward" | "volumeUp" | "volumeDown" | "mute" | "palette" | "close";
export type KeyTarget = "text" | "range" | "button" | "choice" | "page";
export interface KeyPress { key: string; ctrlKey: boolean; metaKey: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; target: KeyTarget }
export function keyAction(e: KeyPress): Action | null;
export function targetKind(el: EventTarget | null): KeyTarget;
export function keyPress(e: KeyboardEvent): KeyPress;
/** há janela ou menu por cima (o Tocando agora não conta) */
export function layerOpen(root?: ParentNode): boolean;
```

**Regras de `keyAction`:**

| Tecla | `page` | `button` | `range` | `choice` | `text` |
|---|---|---|---|---|---|
| Ctrl/⌘+K | palette | palette | palette | palette | null |
| Escape | close | close | close | close | null |
| espaço | toggle | null | toggle | null | null |
| ← / → | prev / next | prev / next | null | null | null |
| Shift+← / Shift+→ | back / forward | back / forward | null | null | null |
| ↑ / ↓ | volumeUp / volumeDown | idem | null | null | null |
| m / M | mute | mute | mute | mute | null |

- Alt com qualquer tecla: null. Ctrl/⌘ com qualquer tecla que não seja K (ou K com Shift): null.
- `repeat`: espaço, ←/→ (sem Shift) e Ctrl+K dão null; Shift+←/→ e ↑/↓ continuam.

**Regras de `targetKind`:** `isContentEditable`, `TEXTAREA`, `SELECT` → `text`. `INPUT`: `range` → `range`; `radio`/`checkbox` → `choice`; `button`/`submit`/`reset` → `button`; os outros → `text`. `role="slider"` → `range`; `role="radio"` → `choice`. `BUTTON`, `A`, `SUMMARY`, ou `role` `button`/`menuitem`/`option`/`tab` → `button`. O resto (e `null`) → `page`.

**`layerOpen`:** `root.querySelector('[aria-modal="true"]:not(.np-overlay), [role="menu"]') !== null` (`root` = `document`).

- [ ] **Passo 1: testes que falham** em `web/src/shortcuts.test.ts`. Um teste por linha da tabela (use um helper `press(key, target, extra)`), mais:

```ts
it("Alt+seta fica com o navegador", () => expect(keyAction(press("ArrowLeft", "page", { altKey: true }))).toBeNull());
it("Ctrl+Shift+K e Ctrl+C não abrem a busca", () => {
  expect(keyAction(press("K", "page", { ctrlKey: true, shiftKey: true }))).toBeNull();
  expect(keyAction(press("c", "page", { ctrlKey: true }))).toBeNull();
});
it("⌘K abre a busca no Mac", () => expect(keyAction(press("k", "page", { metaKey: true }))).toBe("palette"));
it("tecla segurada não pula várias músicas", () => {
  expect(keyAction(press("ArrowRight", "page", { repeat: true }))).toBeNull();
  expect(keyAction(press("ArrowRight", "page", { repeat: true, shiftKey: true }))).toBe("forward");
});
it("targetKind", () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}, role?: string) =>
    ({ tagName, getAttribute: (n: string) => (n === "role" ? (role ?? null) : null), ...extra }) as unknown as EventTarget;
  expect(targetKind(el("TEXTAREA"))).toBe("text");
  expect(targetKind(el("DIV", { isContentEditable: true }))).toBe("text");
  expect(targetKind(el("INPUT", { type: "search" }))).toBe("text");
  expect(targetKind(el("INPUT", { type: "range" }))).toBe("range");
  expect(targetKind(el("INPUT", { type: "radio" }))).toBe("choice");
  expect(targetKind(el("BUTTON"))).toBe("button");
  expect(targetKind(el("LI", {}, "button"))).toBe("button");
  expect(targetKind(el("BODY"))).toBe("page");
  expect(targetKind(null)).toBe("page");
});
it("layerOpen pergunta por janela ou menu, sem contar o Tocando agora", () => {
  let asked = "";
  const root = (found: unknown) => ({ querySelector: (s: string) => ((asked = s), found) }) as unknown as ParentNode;
  expect(layerOpen(root(null))).toBe(false);
  expect(layerOpen(root({}))).toBe(true);
  expect(asked).toBe('[aria-modal="true"]:not(.np-overlay), [role="menu"]');
});
```

E, no mesmo arquivo, os dois itens do Review Focus lidos do código fonte (o ambiente é `node`, sem DOM), com `readFileSync(new URL("./player.tsx", import.meta.url), "utf8")`:

```ts
it("o atalho global não age sobre tecla que a tela já tratou (espaço na linha da música)", () => {
  expect(player).toContain("if (e.defaultPrevented) return;");
});
it("o Esc do menu da música é consumido na captura (o Tocando agora não fecha junto)", () => {
  expect(songMenu).toContain("e.stopImmediatePropagation();");
  expect(songMenu).toMatch(/addEventListener\("keydown", onKey, true\)/);
});
```

- [ ] **Passo 2:** `cd web && npx vitest run src/shortcuts.test.ts`. Esperado: FALHA (módulo não existe).
- [ ] **Passo 3: implementar `shortcuts.ts`.**
  - `keyPress(e)` copia `key`, `ctrlKey`, `metaKey`, `altKey`, `shiftKey`, `repeat` e `target: targetKind(e.target)`.
- [ ] **Passo 4: ligar no `player.tsx`.** Apagar `isTyping`. O efeito vira:

```ts
// atalhos (shortcuts.ts): espaço pausa; ← → trocam de música; Shift+← → 5 s; ↑ ↓ volume; M silencia; Ctrl+K busca
useEffect(() => {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const action = keyAction(keyPress(e));
    if (action === "palette") {
      // quem abre a busca cancela o evento; sem ninguém ouvindo (celular), a tecla segue com o navegador
      if (!window.dispatchEvent(new CustomEvent(OPEN_PALETTE, { cancelable: true }))) e.preventDefault();
      return;
    }
    if (!action || action === "close" || !current || layerOpen()) return;
    ...
  };
```

  - `toggle`, `prev`, `next`, `back`/`forward` (`seek` ∓5), `volumeUp`/`volumeDown` (±0.05) chamam `e.preventDefault()`; `mute` chama `toggleMute()`.
- [ ] **Passo 5: Esc.**
  - `NowPlaying.tsx`, no efeito do Esc: `const onKey = (e: KeyboardEvent) => keyAction(keyPress(e)) === "close" && npEscape(topSheet()) === "close" && onClose();` e, no mesmo efeito, `window.addEventListener(CLOSE_FULLSCREEN, onClose)` com o `removeEventListener` correspondente (quem navega por cima do Tocando agora o fecha por esse evento).
  - `SongMenu.tsx`: no desktop o ouvinte passa a ser na captura, com `e.preventDefault()`, `e.stopImmediatePropagation()` e `close()`; no celular não registra o ouvinte de teclado (o Esc é da folha). O `resize` continua só no desktop.
- [ ] **Passo 6:** os dois `title` do `PlayerBar.tsx`.
- [ ] **Passo 7:** `npx vitest run src/shortcuts.test.ts`, depois `npm test` e `npx tsc --noEmit`. Esperado: tudo passa.
- [ ] **Passo 8: commit** "Atalhos: teclado numa função pura, setas trocam de música e Esc fecha só o que está por cima"

### Task 2: resultados da busca numa função pura

**Arquivos:**
- Criar: `web/src/components/paletteLogic.ts`
- Teste: `web/src/components/paletteLogic.test.ts`

**Interfaces:**
- Consome: `View` de `./Sidebar` (só o tipo), `IconName` de `./Icon`, `LibrarySong` de `../types`.
- Produz:

```ts
export type PaletteAction = "paste" | "theme" | "folder";
export type PaletteItem =
  | { key: string; kind: "song"; label: string; sub: string; song: LibrarySong }
  | { key: string; kind: "playlist"; label: string; sub: string; name: string; covers: string[] }
  | { key: string; kind: "screen"; label: string; view: View; icon: IconName }
  | { key: string; kind: "action"; label: string; action: PaletteAction; icon: IconName };
export interface PalettePlaylist { name: string; label: string; count: number; covers: string[] }
export interface PaletteData { songs: LibrarySong[]; playlists: PalettePlaylist[]; folder: boolean }
export interface PaletteGroup { id: "songs" | "playlists" | "screens" | "actions"; title: string; items: PaletteItem[] }
export function paletteResults(query: string, data: PaletteData): PaletteGroup[];
export function stepActive(index: number, delta: number, count: number): number;
```

**Regras:**
- Comparar sem acento e sem caixa: `normalize("NFD")`, tirar `\p{Diacritic}`, minúsculas. Cada palavra da busca tem que aparecer no texto do item.
- Músicas: texto = título + artista + álbum; no máximo 6; ordem: título começa com a busca; alguma palavra do título começa com a busca; o título tem todas as palavras; o resto. Empate na ordem da biblioteca. `sub` = artista ou `Artista desconhecido`.
- Playlists: texto = `label`; no máximo 4; `sub` = `plural(count, "música", "músicas")` (`../format`).
- Telas: `Início` (`home`), `Downloads` (`download`), `Biblioteca` (`music`), `Ajustes` (`settings`, texto também acha "configurações").
- Ações: `Colar um link e baixar` (`link`; também acha "importar url spotify deezer youtube"), `Trocar o tema` (`moon`; também "claro escuro"), `Abrir a pasta das músicas` (`folder`, só com `data.folder`; também "arquivos").
- Busca vazia: só os grupos Telas e Ações. Grupo sem item não aparece. Ordem: Músicas, Playlists, Telas, Ações.
- `key`: `song:<id>`, `playlist:<name>`, `screen:<view>`, `action:<action>`.
- `stepActive`: dá a volta nas pontas; com `count` 0 devolve 0.

- [ ] **Passo 1: testes que falham** (`song(id, title, artist = "", album = "")` monta um `LibrarySong` com o resto zerado):
  - `busca vazia mostra telas e ações`: `paletteResults("", data).map((g) => g.id)` == `["screens", "actions"]`.
  - `sem a pasta, a ação de abrir some`: com `folder: false`, nenhum item `action:folder`.
  - `os quatro grupos, na ordem`: dados com música "Noite Sem Fim", playlist "Noites de Galeria"; para `"noite"`, os ids são `["songs", "playlists"]`; para `"o"`, `["songs", "playlists", "screens", "actions"]`.
  - `acha sem acento`: `"manha"` acha a música "Manhã"; `"musicas"` acha `action:folder`; `"configuracoes"` acha `screen:config`.
  - `todas as palavras, em qualquer campo`: música "Mesa Para Dois" do artista "Aurora": `"aurora mesa"` acha; `"aurora noite"` não.
  - `começo do título vem primeiro`: músicas, nesta ordem, "Sem Noite", "Noite Sem Fim" → para `"noite"`, a primeira é "Noite Sem Fim".
  - `no máximo 6 músicas e 4 playlists`.
  - `nada achado devolve lista vazia`: `paletteResults("xyzw", data)` == `[]`.
  - `stepActive dá a volta`: `stepActive(0, -1, 3)` == 2, `stepActive(2, 1, 3)` == 0, `stepActive(0, 1, 0)` == 0.
- [ ] **Passo 2:** `npx vitest run src/components/paletteLogic.test.ts`. Esperado: FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** mesmo comando. Esperado: PASSA.
- [ ] **Passo 5: commit** "Busca única: músicas, playlists, telas e ações numa função pura"

### Task 3: soltar um link na janela

**Arquivos:**
- Criar: `web/src/dropLink.ts`, `web/src/components/DropLink.tsx`, `web/src/components/droplink.css`
- Teste: `web/src/dropLink.test.ts`, `web/src/components/DropLink.test.tsx`
- Modificar: `web/src/components/pasteField.ts` (só `submit`), `web/src/components/PasteForm.tsx` (um efeito novo ao lado do do Compartilhar), `web/src/App.tsx` (um `useCallback` e uma linha junto do `UpdateToast`)

**Interfaces:**
- Consome: `extractLink` (`../android`, só ler), `classifyPaste` (`../lists/logic`), `targetKind` (`../shortcuts`).
- Produz:

```ts
// web/src/dropLink.ts
export const LINK_EVENT = "tp:link";
/** o texto pronto para o campo do Início (link sozinho, ou a lista como veio); null se não veio texto */
export function linkText(plain: string, uriList?: string): string | null;
/** há um link reconhecido ou uma lista de músicas (o que pode começar sozinho) */
export function startsDownload(text: string): boolean;
export function acceptsDrag(types: readonly string[]): boolean;
/** guarda o texto e avisa; "" só pede o foco no campo */
export function sendLink(text: string): void;
/** pega o que está guardado, uma vez; null se não há nada */
export function takeLink(): string | null;
// web/src/components/DropLink.tsx
export function DropLink({ onLink }: { onLink: (text: string) => void }): JSX.Element;
export function DropVeil(): JSX.Element;
```

**Regras:**
- `linkText`: `plain` aparado; `uri` = primeira linha de `uriList` que não começa com `#`. Se `classifyPaste(plain).kind` é `tracks`, `mixed`, `page_text` ou `too_long`, devolve `plain` (o campo explica). Senão `extractLink(plain) ?? extractLink(uri) ?? (plain || uri || null)`.
- `startsDownload`: `extractLink(text) !== null || classifyPaste(text).kind === "tracks"`.
- `acceptsDrag`: tem `text/uri-list` ou `text/plain`, e não tem `Files`.
- `sendLink(text)`: guarda e faz `window.dispatchEvent(new Event(LINK_EVENT))`.
- `DropLink` (ouvintes em `window`):
  - arraste que nasce dentro da página (`dragstart` até `dragend`/`drop`) é ignorado;
  - `dragenter`/`dragover`: ignorar se interno, se `!acceptsDrag(types)` ou se `targetKind(e.target) === "text"`. Senão `preventDefault()`; com `document.querySelector('[aria-modal="true"]')`, `dropEffect = "none"`; sem, `dropEffect = "copy"` e mostra o véu por 150 ms (cada `dragover` renova o prazo);
  - `drop`: mesmo guarda; `preventDefault()`, esconde, e `linkText(getData("text/plain"), getData("text/uri-list"))` vai para `onLink` se não for null;
  - o véu é um portal no `body`.
- `DropVeil`: `<div className="drop-veil" role="status">` com o círculo (`Icon name="download" size={34}`), `<b>Solte para baixar</b>` e `<span>Link do Spotify, Deezer ou YouTube Music, ou uma lista de músicas</span>`.
- CSS (`droplink.css`, importado pelo componente): `.drop-veil` `position: fixed; inset: 16px; z-index: 80; border-radius: 24px; border: 2px dashed var(--accent); background: rgba(20, 12, 26, .72); display: grid; place-content: center; justify-items: center; text-align: center; pointer-events: none; color: var(--text)`; no tema claro, fundo `rgba(246, 243, 250, .86)`. Círculo de 78 px com `background: var(--accent); color: var(--on-accent)`. Título 700 26px, 14 px acima; texto `var(--muted)` 15px, 6 px acima. Entra com `opacity` em 150 ms (`@keyframes`), sem animação com `prefers-reduced-motion`.
- `pasteField.ts`: `submit(value?: string)`: com `value`, o passo vem de `classifyPaste(value)` e a lista abre com `value`.
- `PasteForm.tsx`: um efeito que, ao montar e a cada `LINK_EVENT`, faz `takeLink()`; se não é null: com texto, `change(texto)`, foco no campo e `submit(texto)`; vazio, só o foco. Usar um `ref` com o `change` e o `submit` mais novos (o ouvinte é registrado uma vez).
- `App.tsx`: `const startLink = useCallback((text: string) => { navigate("inicio"); sendLink(text); }, [navigate]);` e `{!phone && <DropLink onLink={startLink} />}`.

- [ ] **Passo 1: testes que falham** (`dropLink.test.ts`; para `sendLink`, `vi.stubGlobal("window", new EventTarget())`):
  - `um link sozinho`: `linkText("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")` devolve o próprio link.
  - `link no meio de um texto`: `linkText("Ouve: https://youtu.be/dQw4w9WgXcQ.")` == `"https://youtu.be/dQw4w9WgXcQ"`.
  - `só o uri-list`: `linkText("", "# comentário\r\nhttps://www.deezer.com/br/playlist/908622995")` == o link.
  - `lista de músicas vai inteira`: duas linhas `https://open.spotify.com/track/<22 chars>` → devolve o texto inteiro.
  - `texto sem link vai como veio` (o campo explica): `linkText("abc")` == `"abc"`; `linkText("  ")` == null.
  - `startsDownload`: link → true; lista → true; `"abc"` → false.
  - `acceptsDrag`: `["text/uri-list", "text/plain"]` → true; `["Files"]` → false; `["text/plain", "Files"]` → false; `["text/html"]` → false.
  - `o link espera o campo montar` (Review Focus 5): `sendLink("x")`; sem ouvinte, `takeLink()` == `"x"`; de novo, null.
  - `o arraste de dentro do app é ignorado` (Review Focus 3): ler `components/DropLink.tsx` como texto e conferir `addEventListener("dragstart"`.
  - `DropLink.test.tsx`: `renderToStaticMarkup(<DropVeil />)` contém `Solte para baixar` e `Link do Spotify, Deezer ou YouTube Music, ou uma lista de músicas`.
- [ ] **Passo 2:** `npx vitest run src/dropLink.test.ts src/components/DropLink.test.tsx`. Esperado: FALHA.
- [ ] **Passo 3:** implementar tudo.
- [ ] **Passo 4:** mesmo comando, depois `npm test` e `npx tsc --noEmit`. Esperado: PASSA.
- [ ] **Passo 5: commit** "Desktop: soltar um link ou uma lista na janela começa o download"

### Task 4: a busca (Ctrl+K)

**Arquivos:**
- Criar: `web/src/components/CommandPalette.tsx`, `web/src/components/palette.css`
- Teste: `web/src/components/CommandPalette.test.tsx`
- Modificar: `web/src/App.tsx` (uma linha junto do `DropLink`)

**Interfaces:**
- Consome: `paletteResults`, `stepActive`, tipos (`./paletteLogic`); `OPEN_PALETTE`, `CLOSE_FULLSCREEN`, `layerOpen` (`../shortcuts`); `startsDownload` (`../dropLink`); `useDialog` (`./useDialog`); `useLibrary`, `FAVORITES` (`../library`); `usePlayer` (`../player`); `SongCover` (`../views/Library`); `coverBackground` (`./covers`); `pasteFromClipboard` (`./pasteLogic`); `api.openLibrary` (`../api`); `ANDROID` (`../android`).
- Produz:

```tsx
export function CommandPalette(props: { local: boolean; theme: Theme; onNavigate: (v: View) => void; onToggleTheme: (origin: HTMLElement | null) => void; onPaste: (text: string) => void }): JSX.Element | null;
export function PaletteView(props: { query: string; groups: PaletteGroup[]; active: number; error: string; theme: Theme; onQuery: (q: string) => void; onKeyDown: (e: React.KeyboardEvent) => void; onPick: (item: PaletteItem) => void; onHover: (index: number) => void }): JSX.Element;
```

**Regras:**
- Abrir: ouvir `OPEN_PALETTE` em `window`. Se já aberta, só `preventDefault()`. Se `layerOpen()`, não fazer nada. Senão `preventDefault()`, guardar o elemento em foco e abrir.
- A janela é um portal no `body`: `.palette-backdrop` (clique nele fecha) com `.palette glass` `role="dialog" aria-modal="true" aria-label="Busca"`, `useDialog(ref, fechar, quemAbriu)`. Sem animação de saída: ela desmonta na hora.
- Campo: `role="combobox"`, `aria-expanded`, `aria-controls` (a lista), `aria-activedescendant` (a opção ativa), `aria-label="Buscar músicas, playlists, telas e ações"`, `placeholder="Buscar"`, `data-autofocus`. Lista `role="listbox"`; cada grupo `role="group"` com `aria-labelledby` no título; cada item `role="option"` com `aria-selected`. Sem resultado: `Nada encontrado.`
- Teclas no campo: ↑/↓ andam (`stepActive`, `preventDefault`), Enter executa o ativo (ignorar `isComposing`), Ctrl/⌘+K fecha (`preventDefault`). Digitar volta o ativo para 0. O ativo rola para a vista (`scrollIntoView({ block: "nearest" })`). Passar o mouse marca; clicar executa.
- Itens: música com `SongCover` (classe `palette-cover`) e, quando ativa, `<span className="kbd">Enter toca</span>`; playlist com mosaico 2×2 de `covers` (Favoritas: quadro com `heartFill`); telas e ações com o ícone num quadro de 36 px. `Trocar o tema` usa `sun` no tema escuro e `moon` no claro.
- Rodapé: `↑` `↓` navegar, `Enter` abrir, `Esc` fechar.
- Dados: `songs = lib.data?.songs ?? []`; playlists = Favoritas (`name: FAVORITES`, `label: "Favoritas"`) quando há favoritas, depois as pastas; `covers` = até 4 `coverBackground(id, has_cover)`; `folder = local && !ANDROID`.
- Executar:
  - música: `player.playList(songs, songs.findIndex((s) => s.id === item.song.id), "Todas as músicas")` e fecha;
  - playlist: fecha; depois `window.dispatchEvent(new Event(CLOSE_FULLSCREEN))`, `lib.setOpen(item.name)`, `onNavigate("biblioteca")`;
  - tela: fecha; depois `CLOSE_FULLSCREEN` e `onNavigate(item.view)`;
  - tema: fecha; depois `onToggleTheme(null)`;
  - pasta: `api.openLibrary()`; deu certo, fecha; deu errado, a mensagem fica na janela (`role="alert"`);
  - colar: `const got = pasteFromClipboard(() => navigator.clipboard.readText())` ainda no clique; fecha; depois `CLOSE_FULLSCREEN` e `got.then((t) => onPaste(t && startsDownload(t) ? t : ""))`.
- "Depois" quer dizer depois de a janela desmontar (o `useDialog` devolve o foco e tira o `inert` primeiro): guardar a função num `ref` e rodar num efeito do pai quando `open` vira `false`.
- `App.tsx`: `{!phone && <CommandPalette local={health?.local ?? false} theme={theme} onNavigate={navigate} onToggleTheme={toggle} onPaste={startLink} />}`.
- CSS (`palette.css`, importado pelo componente), pelos valores do mockup:
  - `.palette-backdrop`: fixo, `inset: 0`, `z-index: 70`, `rgba(4,3,10,.45)` (claro: `rgba(60,40,90,.18)`).
  - `.palette`: centrada, `top: min(110px, 12dvh)`, largura `min(640px, 100% - 32px)`, altura máxima `100% - 2 × top`, raio 22 px, coluna flex, `overflow: hidden`; fundo e desfoque vêm de `.glass`.
  - Linha do campo: 62 px, vão 14 px, `padding: 0 20px`, fonte 500 18px, borda de baixo `1px solid var(--line-2)`; campo sem borda, fundo nem contorno.
  - Lista: `overflow-y: auto; min-height: 0; padding: 8px`. Título de grupo: 620 11.5px, maiúsculas, `letter-spacing: .07em`, `var(--faint)`, `padding: 10px 12px 6px`.
  - Item: 52 px, raio 12 px, vão 12 px, `padding: 0 12px`, largura total, `flex: none`; `[aria-selected="true"]` com `var(--glass-2)`. Capa 40 px raio 9; quadro de ícone 36 px raio 9 em `var(--track)`. Título e subtítulo numa linha com reticências (`--fs-row`, `--fs-row-sub`).
  - `.kbd`: 600 11.5px, `padding: 4px 6px`, raio 6, `var(--track)`, `var(--muted)`; no item, empurrado para a direita.
  - Rodapé: vão 16 px, `padding: 12px 20px`, borda de cima `var(--line-2)`, 12.5px `var(--faint)`.

- [ ] **Passo 1: testes que falham** (`CommandPalette.test.tsx`, `renderToStaticMarkup(<PaletteView ... />)` com `groups = paletteResults("noite", data)`):
  - tem `role="combobox"`, `role="listbox"` e os títulos `Músicas` e `Playlists`;
  - exatamente um `aria-selected="true"`, na opção `active`, e o `aria-activedescendant` do campo é o `id` dela;
  - a música ativa mostra `Enter toca`;
  - com `groups = []`, mostra `Nada encontrado.`;
  - com `error`, tem `role="alert"` com a mensagem;
  - o rodapé tem `navegar`, `abrir` e `fechar`.
- [ ] **Passo 2:** `npx vitest run src/components/CommandPalette.test.tsx`. Esperado: FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** mesmo comando, depois `npm test`, `npx tsc --noEmit` e `npm run build`. Esperado: tudo passa. Conferir com `git status` que `src/trackport/web/static` não entrou (está no `.gitignore`).
- [ ] **Passo 5: commit** "Desktop: Ctrl+K abre a busca de músicas, playlists, telas e ações"

### Task 5: fotos, CHANGELOG e conferência

Feita por quem coordena, não por subagente.

- [ ] Fotos sem janela (portas 8940–8944): busca em 1440×900 e 1024×700, temas claro e escuro, com texto digitado e vazia; "Solte para baixar" nos dois temas. Conferir os quatro cantos e lados de cada janela.
- [ ] No app real: Ctrl+K, ↑/↓, Enter, Esc, espaço, ←/→, Esc com o menu sobre o Tocando agora, soltar um link (arraste sintético).
- [ ] Linha no `CHANGELOG.md`, em "Não lançado" → "Adicionado".
- [ ] `npm test`, `npx tsc --noEmit`, `npm run build`.
- [ ] Commit "Interface polida 6/6: CHANGELOG".
