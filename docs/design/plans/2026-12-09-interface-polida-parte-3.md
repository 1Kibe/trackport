# Interface polida, parte 3: gestos no celular

**Goal:** Até 860 px de largura, o app ganha os gestos do design. O mini player troca de música deslizando para o lado e abre o Tocando agora deslizando para cima. Na linha da lista, deslizar para a direita põe a música para tocar a seguir, e segurar abre o menu. O Tocando agora e as folhas fecham arrastando para baixo. O CD troca de música deslizando para o lado. O "voltar" do Android fecha a folha, depois o Tocando agora e depois volta de aba.

**Architecture:** O motor de gestos é um só, feito com eventos de ponteiro.
- Funções puras (`gesture.ts`) decidem eixo, elástico e o que acontece ao soltar.
- Um núcleo sem DOM (`drag.ts`) controla o ciclo do dedo: começo, eixo, segurar, toque e fim. Os testes rodam em node.
- Um hook fino (`useDrag.ts`) liga esse núcleo ao elemento.

Enquanto o dedo está na tela, cada tela move o próprio elemento escrevendo `transform` direto nele. Ao soltar, decide com `releaseDecision` e termina com uma transição de CSS (folha, linha, mini player) ou com a mola do `motion` (Tocando agora). Os dois podem ser interrompidos.

O "voltar" usa o histórico do navegador. No Android, o voltar já chama `WebView.goBack()` (`MainActivity.kt:92-96`). A pilha (`backStack.ts`) grava uma entrada quando uma camada abre e fecha a de cima no `popstate`. O Kotlin não muda.

**Tech Stack:** React 19, TypeScript, motion 15 (já no projeto), vitest em node (sem jsdom), CSS em `web/src/layout.css` e `web/src/styles.css`.

**Spec:** `docs/design/specs/2026-12-08-interface-polida-design.md`, seção "Gestos" e "Movimento". Roteiro em `docs/design/plans/2026-12-08-interface-polida.md` (Parte 3). Os valores vêm do mockup `docs/design/mockups/interface-polida/celular.html`, linhas 546–627.

## Global Constraints

- Só no celular: `usePhone()` e `@media (max-width: 860px)`. O desktop não muda, nem na marcação nem no CSS acima de 860 px.
- Enquanto o dedo está na tela, o elemento segue o dedo 1:1, sem animação: `transition: none` e `transform` escrito direto no elemento arrastado. Nada de estado do React a cada `pointermove`.
- Ao soltar, uma transição de CSS ou uma mola termina o movimento, e ela pode ser interrompida. Nada de `@keyframes` em elemento que um gesto toca.
- Valores do mockup:
  - eixo decidido depois de 8 px de movimento;
  - faixa da borda esquerda de 24 px ignorada nas linhas;
  - segurar: 480 ms;
  - linha: decide com 100 px ou 0,5 px/ms, e o elástico começa em 156 px com fator 0,25;
  - folha: fecha com 90 px ou 0,5 px/ms, e o véu fica com opacidade `1 - dy/320`;
  - Tocando agora: fecha com 28% da altura dele ou 0,6 px/ms;
  - mini player para cima: −36 px ou −0,4 px/ms;
  - mini player para o lado: 70 px ou 0,5 px/ms; ao trocar, sai até ±280 px e volta de ∓120 px.
- Um gesto fecha na direção em que o elemento entrou. Folha e Tocando agora entram de baixo e fecham para baixo.
- `touch-action` vai no eixo certo: `pan-y` nas linhas e `none` no mini player e no CD. Na folha, o arraste começa só na alça e no cabeçalho (`.sheet-handle, .sheet-head { touch-action: none }`), e o corpo continua rolando. No Tocando agora, `.np-overlay.is-phone` fica com `touch-action: none`; o que rola dentro dele mantém `pan-y` e não começa o arraste. Com `pan-y` num elemento, o navegador assume o arraste vertical e manda `pointercancel`.
- O clique que vem depois de um arraste ou de um segurar é ignorado.
- Só o ponteiro primário conta. Um segundo dedo não começa nem muda um gesto.
- `prefers-reduced-motion`: o arraste continua igual (é manipulação direta). Ao soltar, nada de quique nem impulso: transição curta de até 150 ms.
- Não há troca de aba deslizando para o lado.
- Nenhuma dependência nova.
- Testes em node com vitest, `renderToStaticMarkup` e `renderPhone` (`web/src/components/phoneTest.tsx`).
- Textos da interface em português. Identificadores em inglês.
- Commits em português, sem menção ao Claude nem à Anthropic: sem `Co-Authored-By`, sem `Claude-Session` e sem rodapé "Generated with".
- No Redmi, a mídia da página sai forçada em mudo, e uma vigia acompanha o app de música de quem usa o celular (`medir-app.mjs` com `CEL=1`).

## Review Focus

1. Um arraste mais vertical que horizontal numa linha rola a lista e nunca põe a música para tocar a seguir. O teste do núcleo trava o eixo em `y`, e a linha não decide nada nesse eixo (Task 2 e Task 6).
2. Arrastar para baixo numa folha ou no Tocando agora com o conteúdo rolado rola o conteúdo e não fecha. Teste de `startsAtTop` (Task 2).
3. Um toque com tremida abaixo de 8 px continua sendo toque: abre o Tocando agora e toca a linha. Teste do núcleo: chama `onTap` e não chama `onStart` (Task 2).
4. Segurar a linha e soltar abre o menu e não toca a música. Teste: o clique depois do segurar é ignorado (Task 2 e Task 6).
5. Fechar a folha pelo X e depois apertar voltar não fecha outra camada nem troca de aba. A entrada do histórico é consumida. Teste da pilha (Task 7).

---

### Task 1: Funções puras do gesto

**Files:**
- Create: `web/src/components/gesture.ts`
- Test: `web/src/components/gesture.test.ts`

**Interfaces:**
- Produces:
  - `type Axis = "x" | "y"`
  - `SLOP = 8`, `EDGE = 24`, `HOLD_MS = 480`
  - `axisOf(dx: number, dy: number, slop?: number): Axis | null`
  - `interface Release { axis: Axis | null; dx: number; dy: number; vx: number; vy: number }`
  - `interface Rule { axis: Axis; distance: number; velocity: number; both?: boolean }`
  - `releaseDecision(r: Release, rule: Rule): "commit" | "cancel"`
  - `rubberBand(d: number, limit: number, factor?: number): number`
  - `fromEdge(x: number, edge?: number): boolean`
  - `createVelocity(): { add(x: number, y: number, t: number): void; get(): { vx: number; vy: number } }`

- [ ] **Step 1: Write the failing tests** in `gesture.test.ts`:

```ts
it("axisOf: só decide depois de 8 px, pelo maior deslocamento", () => {
  expect(axisOf(5, 5)).toBeNull();
  expect(axisOf(9, 3)).toBe("x");
  expect(axisOf(-2, -12)).toBe("y");
});
it("releaseDecision: distância ou velocidade no sentido do sinal da regra", () => {
  const sheet = { axis: "y", distance: 90, velocity: 0.5 } as const;
  expect(releaseDecision({ axis: "y", dx: 0, dy: 91, vx: 0, vy: 0 }, sheet)).toBe("commit");
  expect(releaseDecision({ axis: "y", dx: 0, dy: 20, vx: 0, vy: 0.6 }, sheet)).toBe("commit");
  expect(releaseDecision({ axis: "y", dx: 0, dy: 89, vx: 0, vy: 0.4 }, sheet)).toBe("cancel");
  expect(releaseDecision({ axis: "y", dx: 0, dy: -200, vx: 0, vy: -2 }, sheet)).toBe("cancel"); // para cima não fecha
  expect(releaseDecision({ axis: "x", dx: 0, dy: 200, vx: 0, vy: 2 }, sheet)).toBe("cancel"); // outro eixo
  const up = { axis: "y", distance: -36, velocity: -0.4 } as const;
  expect(releaseDecision({ axis: "y", dx: 0, dy: -37, vx: 0, vy: 0 }, up)).toBe("commit");
  const side = { axis: "x", distance: 70, velocity: 0.5, both: true } as const;
  expect(releaseDecision({ axis: "x", dx: -71, dy: 0, vx: 0, vy: 0 }, side)).toBe("commit");
  expect(releaseDecision({ axis: "x", dx: 10, dy: 0, vx: -0.6, vy: 0 }, side)).toBe("commit");
});
it("rubberBand: igual até o limite, depois 0,25 do que passa", () => {
  expect(rubberBand(100, 156)).toBe(100);
  expect(rubberBand(256, 156)).toBe(181);
});
it("fromEdge: os primeiros 24 px da esquerda", () => {
  expect(fromEdge(23)).toBe(true);
  expect(fromEdge(24)).toBe(false);
});
it("createVelocity: px/ms dos últimos ~100 ms, ignora amostras velhas", () => {
  const v = createVelocity();
  v.add(0, 0, 0); v.add(0, 50, 400); v.add(0, 100, 450); v.add(0, 150, 500);
  expect(v.get().vy).toBeCloseTo(1, 1);
  expect(v.get().vx).toBe(0);
});
```

- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/gesture.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `gesture.ts`.**
  - `releaseDecision`: devolve `"cancel"` quando `r.axis !== rule.axis`. Com `both`, compara o valor absoluto. Sem `both`, o sinal de `distance` dá o sentido: `distance > 0` exige `d > distance || v > velocity`, e `distance < 0` exige `d < distance || v < velocity`.
  - `createVelocity`: mantém as amostras dos últimos 100 ms e divide o deslocamento entre a primeira e a última pelo tempo entre elas. Com menos de duas amostras, devolve 0.
- [ ] **Step 4: Run the tests to verify they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Gestos: funções puras de eixo, elástico, borda e decisão ao soltar"`

### Task 2: Núcleo do arraste e hook `useDrag`

**Files:**
- Create: `web/src/components/drag.ts`, `web/src/components/useDrag.ts`
- Test: `web/src/components/drag.test.ts`

**Interfaces:**
- Consumes: `axisOf`, `fromEdge`, `createVelocity`, `HOLD_MS`, `SLOP` (Task 1).
- Produces:
  - `interface Point { x: number; y: number; t: number; primary: boolean; target?: unknown }`
  - `interface DragOptions`:
    - `axes: "x" | "y" | "xy"`: eixos que podem começar um arraste; o outro eixo fica para a rolagem.
    - `edge?: boolean`: ignora o começo nos 24 px da esquerda.
    - `hold?: (x: number, y: number) => void`: chamado depois de 480 ms parado, com a posição do `down`.
    - `canStart?: (dx: number, dy: number, target: unknown) => boolean`: decidido uma vez, quando o eixo trava. `target` é o do `down`. Por exemplo, só para baixo com o conteúdo no topo.
    - `onStart?(axis: Axis): void`
    - `onMove(dx: number, dy: number, axis: Axis): void`
    - `onEnd(r: Release): void`
    - `onTap?(): void`
  - `createDrag(o: DragOptions, timers?: { set(fn: () => void, ms: number): number; clear(id: number): void }): { down(p: Point): void; move(p: Point): void; up(p: Point): void; cancel(): void; suppressClick(): boolean }`
    - `suppressClick()` devolve `true` uma vez depois de um arraste ou de um segurar.
  - `useDrag<T extends HTMLElement>(ref: RefObject<T | null>, o: DragOptions & { enabled: boolean; ignore?: string }): void`
  - `startsAtTop(target: Element, root: Element): boolean`: nenhum ancestral de `target` até `root` tem `scrollTop > 0`.

- [ ] **Step 1: Write the failing tests** in `drag.test.ts`. Use fake timers, not the DOM. Each test name says what it checks:
  - `"tremida abaixo de 8 px é toque"`: `down(0,0)`, `move(5,5)`, `up`. Expect `onTap` called once, `onStart` not called, `suppressClick()` false.
  - `"eixo travado: na linha (axes x) um arraste vertical não começa"`: `move(3,20)`. Expect `onStart` not called and `onEnd` not called.
  - `"arraste horizontal chama onMove 1:1 e onEnd com a velocidade"`: `move(30,2)` then `move(60,2)`. Expect `onMove(60, 2, "x")`, `onEnd.axis === "x"`, and `suppressClick()` true once, then false.
  - `"segurar 480 ms chama hold e o clique depois é ignorado"`.
  - `"mexer antes dos 480 ms cancela o segurar"`.
  - `"começo na borda esquerda é ignorado com edge"`: `down` at x = 10.
  - `"ponteiro não primário é ignorado"`.
  - `"canStart false: não começa"`.
  - `"cancel no meio chama onEnd com axis null"`. Nobody may decide anything on a cancel.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/drag.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `createDrag`.** Then implement `useDrag`:
  - `pointerdown` on the element. Ignore it when `e.target.closest(ignore)` matches.
  - `pointermove`, `pointerup` and `pointercancel` on `window`, added at `down` and removed at the end.
  - `el.dataset.dragging = ""` while the drag lasts.
  - A `click` listener in the capture phase on the element calls `preventDefault()` and `stopPropagation()` when `suppressClick()` is true.
  - With `enabled: false`, nothing is bound.
  - Also implement `startsAtTop`.
- [ ] **Step 4: Run the tests to verify they pass.** Same command. Expected: PASS. Run `npx tsc --noEmit -p .`. Expected: clean.
- [ ] **Step 5: Commit.** `git commit -m "Gestos: núcleo do arraste (eixo, segurar, toque, clique ignorado) e hook useDrag"`

### Task 3: Folha fecha arrastando para baixo

**Files:**
- Modify: `web/src/components/Sheet.tsx` (`SheetLayer`, `SheetPanel`), `web/src/layout.css` (bloco da folha, ~1732–1774)
- Test: `web/src/components/Sheet.test.tsx`, `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `useDrag` and `startsAtTop` (Task 2), `releaseDecision` (Task 1).
- Produces: `SHEET_CLOSE = { axis: "y", distance: 90, velocity: 0.5 } as const`, exported from `Sheet.tsx`.

- [ ] **Step 1: Write the failing tests.**
  - `Sheet.test.tsx`: `SHEET_CLOSE` has the values above, and `releaseDecision` gives `"commit"` at `dy = 91`.
  - `styles.test.ts`, phone block:
    - `.sheet[data-dragging]` has `transition: none`;
    - `.sheet-veil[data-dragging]` has `transition: none`;
    - `.sheet-handle` and `.sheet-head` have `touch-action: none`. The drag starts only there, and the body keeps scrolling.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/Sheet.test.tsx src/styles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Wire the drag** in `SheetLayer` with `useDrag(panelRef, { enabled: phone, axes: "y", canStart, ... })`.
  - `canStart`: `dy > 0`, and `startsAtTop(target, panel)`.
  - `onMove`: `panel.style.transform = translateY(max(0, dy)px)` and `veil.style.opacity = 1 - dy/320`. The veil also gets `data-dragging`.
  - `onEnd` with commit: clear the inline opacity and call `onClose()`. The CSS exit starts from where the finger left the sheet.
  - `onEnd` with cancel: clear the inline `transform`/`opacity` and let the transition bring the sheet back.
  - `ignore`: `"button, a, input, select, textarea, [role=slider]"`.
- [ ] **Step 4: Run the tests to verify they pass.** Run the same command, then `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "Folha: fecha arrastando para baixo, com o véu acompanhando"`

### Task 4: Tocando agora fecha arrastando para baixo

**Files:**
- Modify: `web/src/components/NowPlaying.tsx` (`NowPlayingView`, ~467–520)
- Test: `web/src/nowplaying/npLogic.test.ts`, `web/src/nowplaying/npLogic.ts`

**Interfaces:**
- Consumes: `useDrag` and `startsAtTop` (Task 2), `releaseDecision` (Task 1).
- Produces: `npCloseRule(height: number): Rule` in `npLogic.ts`, which returns `{ axis: "y", distance: 0.28 * height, velocity: 0.6 }`.

- [ ] **Step 1: Write the failing test** in `npLogic.test.ts`: `npCloseRule(800)` returns distance 224 and velocity 0.6.
- [ ] **Step 2: Run the test to verify it fails.** Run `cd web && npx vitest run src/nowplaying/npLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `npCloseRule`, then wire the drag. This is phone only.
  - The overlay gets `style={{ y }}` with `const y = useMotionValue(0)`. Enter and exit keep animating `y` (`initial`/`animate`/`exit`, as they do today).
  - `onMove`: `y.set(Math.max(0, dy))`.
  - Commit: `onClose()`. The `AnimatePresence` exit starts from the current `y`.
  - Cancel: `animate(y, 0, { type: "spring", duration: 0.5, bounce: 0.2, velocity: r.vy * 1000 })`. With reduced motion, use `{ duration: 0.15, ease: "easeOut" }` instead.
  - `ignore`: `"button, a, input, [role=slider], .holo-disc"`. The CD has its own gesture in Task 8.
  - `canStart`: `dy > 0 && startsAtTop(target, overlay)`.
- [ ] **Step 4: Run the tests to verify they pass.** Run `npx vitest run src/nowplaying src/components/NowPlaying.test.tsx`, then `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "Tocando agora: fecha arrastando para baixo, com mola ao voltar"`

### Task 5: Mini player para o lado e para cima

**Files:**
- Modify: `web/src/components/PlayerBar.tsx` (`MiniDock`, ~95–112), `web/src/components/MiniRow.tsx`, `web/src/layout.css` (bloco do celular)
- Test: `web/src/components/miniLogic.test.ts`, `web/src/components/miniLogic.ts`, `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `useDrag` (Task 2), `releaseDecision` (Task 1), `usePlayer().next` / `prev` (`player.tsx:88-89`).
- Produces:
  - `MINI_SIDE = { axis: "x", distance: 70, velocity: 0.5, both: true } as const` and `MINI_UP = { axis: "y", distance: -36, velocity: -0.4 } as const`, in `miniLogic.ts`.
  - `miniSwipe(r: Release): "next" | "prev" | "open" | null` in `miniLogic.ts`. Left (`dx < 0`) gives `"next"`, right gives `"prev"`, and up gives `"open"`.

- [ ] **Step 1: Write the failing tests.**
  - `miniLogic.test.ts`:
    - `miniSwipe({axis:"x",dx:-80,...})` returns `"next"`;
    - `miniSwipe({axis:"x",dx:80,...})` returns `"prev"`;
    - `miniSwipe({axis:"y",dy:-40,...})` returns `"open"`;
    - `miniSwipe({axis:"x",dx:30,vx:0.1,...})` returns `null`;
    - `miniSwipe({axis:"y",dy:40,...})` returns `null`.
  - `styles.test.ts`, phone block:
    - `.mini-dock .mini-row` has `touch-action: none`;
    - `.mini-row[data-dragging] .mini-open` has `transition: none`.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/miniLogic.test.ts src/styles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `useDrag` goes on `.mini-row` with `axes: "xy"` and `ignore: ".mini-btn"`. Favorite and play stay plain buttons, and `.mini-open` takes part in the drag.
  - `onMove` on the x axis: `.mini-open` gets `translateX(dx)` and `opacity: 1 - min(0.7, |dx|/260)`. The y axis does not move the row.
  - `"next"`/`"prev"`: `.mini-open` slides out to `±280px` (transition of 170 ms), then calls `next()`/`prev()`. It comes back in from `∓120px` to 0.
  - `"open"`: calls `onOpen()`.
  - Cancel: back to 0 with the transition.
  - With reduced motion: no slide-out, the track changes in place.
- [ ] **Step 4: Run the tests to verify they pass.** Run the same tests and `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "Mini player: deslizar para o lado troca a música, para cima abre o Tocando agora"`

### Task 6: Linha da lista: tocar a seguir e segurar para o menu

**Files:**
- Create: `web/src/components/TopNotice.tsx`, `web/src/components/topNotice.ts`
- Modify: `web/src/views/Library.tsx` (`SongRow`, ~66–130, and where `SongRow` is used), `web/src/App.tsx` (renders `<TopNotice />` once), `web/src/layout.css` (bloco do celular)
- Test: `web/src/components/topNotice.test.ts`, `web/src/views/SongRow.test.tsx`, `web/src/styles.test.ts`

**Interfaces:**
- Consumes: `useDrag` (Task 2), `releaseDecision` and `rubberBand` (Task 1), `usePlayer().playNext(song)` (`player.tsx:80`), `onMenu(song, x, y)` of `SongRow`.
- Produces:
  - `ROW_NEXT = { axis: "x", distance: 100, velocity: 0.5 } as const`, exported from `Library.tsx`.
  - `showTopNotice(text: string): void`, `subscribeTopNotice(fn: (text: string | null) => void): () => void`, `NOTICE_MS = 1700`, in `topNotice.ts`.
  - `SongRow` gains the optional prop `onNext?: (song: LibrarySong) => void`.

- [ ] **Step 1: Write the failing tests.**
  - `topNotice.test.ts`:
    - `showTopNotice("A seguir: X")` notifies the text;
    - after 1700 ms (fake timers) it notifies `null`;
    - a second notice restarts the count.
  - `SongRow.test.tsx`, with `renderPhone`: the row with `onNext` has `data-swipe` (the marker the CSS uses), and the desktop markup has no `data-swipe`.
  - `styles.test.ts`, phone block:
    - `.track[data-swipe]` has `touch-action: pan-y`;
    - `.track[data-swipe][data-dragging]` has `transition: none`;
    - `.top-notice` has `z-index: 30`.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/topNotice.test.ts src/views/SongRow.test.tsx src/styles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `SongRow` on phone: `useDrag` with `axes: "x"`, `edge: true` and `ignore: ".track-more, button"`.
    - `onMove` on x: `translateX(rubberBand(max(0, dx), 156))`. Behind it, the background action shows (the mockup's `.puxando`/`.acao-fundo`, with the "tocar a seguir" icon) while it is being pulled.
    - Commit with `ROW_NEXT`: `onNext(song)` and `showTopNotice(\`A seguir: ${song.title}\`)`.
    - Either way, the row goes back to 0 with a transition of 350 ms on `cubic-bezier(.16,1,.3,1)`, or 150 ms with reduced motion.
    - `hold`: `onMenu(song, x, y)`, using the coordinates of the `down`.
  - `TopNotice` is a pill at the top, below `--safe-t`. It has `aria-live="polite"` and fades in and out with a transition.
  - `Library` passes `onNext={p.playNext}`.
- [ ] **Step 4: Run the tests to verify they pass.** Run the same tests and `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "Lista: deslizar para a direita toca a seguir (com aviso no topo), segurar abre o menu"`

### Task 7: Pilha do "voltar"

**Files:**
- Create: `web/src/components/backStack.ts`, `web/src/components/useBackLayer.ts`
- Modify: `web/src/components/Sheet.tsx` (`SheetLayer`), `web/src/components/NowPlaying.tsx` (`NowPlayingView`)
- Test: `web/src/components/backStack.test.ts`

**Interfaces:**
- Produces:
  - `interface HistoryLike { pushState(data: unknown, unused: string): void; back(): void; readonly state: unknown }`
  - `createBackStack(h: HistoryLike): { open(id: string, close: () => void): void; closed(id: string): void; pop(): void }`
    - `open` grava uma entrada `{ layer: id }`.
    - `closed` é chamado quando a camada fecha pela interface. Ela sai da pilha e consome a entrada com `h.back()`, e o `pop` que vem desse `back` é ignorado.
    - `pop` é chamado no `popstate`. Fecha a camada do topo.
  - `useBackLayer(id: string, open: boolean, close: () => void): void`. Só age no celular, e usa uma pilha única do módulo ligada a `window.history`.

- [ ] **Step 1: Write the failing tests** in `backStack.test.ts`, with a fake `HistoryLike` that counts `pushState` and `back`:
  - `"voltar fecha a camada de cima"`: open the sheet over Now Playing, `pop()`. Expect only the sheet closed.
  - `"fechar pelo X consome a entrada e o pop seguinte é ignorado"`: `open("np")`, `closed("np")` (`back` called once), `pop()`. Expect nothing closed.
  - `"pilha vazia: pop não faz nada"`. The tab back is the hash history that already exists.
  - `"reabrir a mesma camada não duplica entrada"`.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/components/backStack.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `createBackStack` and `useBackLayer`.
  - `useBackLayer` listens to `popstate` on `window` once, for the module.
  - Wire it into `SheetLayer` (id = the sheet's `id`) and into `NowPlayingView` (id `"nowplaying"`), only on phone.
- [ ] **Step 4: Run the tests to verify they pass.** Run the same command and `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "Voltar: fecha a folha, depois o Tocando agora, depois volta de aba"`

### Task 8: CD para o lado

**Files:**
- Modify: `web/src/components/NowPlaying.tsx` (`HoloDiscView`, ~93; the host `span` of the canvas), `web/src/styles.css` or `web/src/layout.css` (bloco do celular)
- Test: `web/src/nowplaying/npLogic.test.ts`, `web/src/nowplaying/npLogic.ts`

**Interfaces:**
- Consumes: `useDrag` (Task 2), `releaseDecision` (Task 1), `usePlayer().next` / `prev`.
- Produces: `discSwipe(r: Release, width: number): "next" | "prev" | null` in `npLogic.ts`. The rule is `{ axis: "x", distance: 0.3 * width, velocity: 0.5, both: true }`. Left gives `"next"`.

- [ ] **Step 1: Write the failing tests.**
  - `discSwipe({axis:"x",dx:-130,...}, 400)` returns `"next"`.
  - `discSwipe({axis:"x",dx:130,...}, 400)` returns `"prev"`.
  - `discSwipe({axis:"x",dx:100,vx:0.1,...}, 400)` returns `null`.
  - `discSwipe({axis:"y",dy:300,...}, 400)` returns `null`.
- [ ] **Step 2: Run the tests to verify they fail.** Run `cd web && npx vitest run src/nowplaying/npLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Phone only.
  - `useDrag` on the canvas host `span` with `axes: "x"`.
  - `onMove`: `translateX(dx)` on the host.
  - Commit: the host slides out to `sign(dx) * 120%`, then `next()`/`prev()` runs. It comes back in from the opposite side (transitions of 170 ms; with reduced motion, the change is in place).
  - Cancel: back to 0.
  - The canvas click that flips the disc must not fire after a drag. `useDrag` already ignores the click in the capture phase on the host, which covers the canvas inside it.
- [ ] **Step 4: Run the tests to verify they pass.** Run the same command and `npx tsc --noEmit -p .`. Expected: PASS and clean.
- [ ] **Step 5: Commit.** `git commit -m "CD: deslizar para o lado troca a música"`

### Task 9: Conferência no Redmi e PR

- [ ] `cd web && npm test && npm run build`: everything passes.
- [ ] **Desktop:** at 1440×900, nothing changes (headless photos of Biblioteca and Tocando agora compared with `main`).
- [ ] **On the Redmi, over the cable:** use Chrome on the phone, dispatching touches through CDP (`Input.dispatchTouchEvent`), plus a real check by hand if the person is available. Check each gesture in the table:
  - mini player to the side and up;
  - row to the right (with the notice) and holding (the menu);
  - Tocando agora downward;
  - CD to the side;
  - sheet downward;
  - `adb shell input keyevent 4` closes the sheet, then Tocando agora, then goes back a tab.
- [ ] **Measurements:** `LINHA=1 CEL=1 node medir-app.mjs main=…,novo=…` with the watcher. Frames while scrolling the Biblioteca must be the same as `main`: the drag on the rows must not get in the way of the scroll.
- [ ] **APK:** if there is an APK build in this PR, test with gesture navigation and with 3 buttons. Otherwise, write this down for part 4.
- [ ] **PR:** "Interface polida 3/6: gestos", with the measurements and the decisions, and without a Claude footer.
