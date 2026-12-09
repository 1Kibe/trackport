# Interface polida, parte 4: Android — plano de implementação

> **Para quem executa:** use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans, tarefa por tarefa. Os passos usam caixas (`- [ ]`).

**Objetivo:** a seda passa por trás das barras do Android. Os insets chegam à página como `--safe-*`, e o Tocando agora fica em tela cheia (imersivo).

**Arquitetura:**
- **Insets:** o `MainActivity` deixa de pôr padding com os insets das barras. Uma função pura (`SystemInsets.kt`) separa o que vai para a página (`--safe-t/-r/-b/-l` por `evaluateJavascript`) do que continua como padding: só o teclado, que segue empurrando o conteúdo.
- **Tela cheia:** a ponte ganha `immersive(on)`, e a interface chama `setImmersive` quando o Tocando agora abre e quando fecha.
- **Teste no aparelho:** a versão de depuração instala ao lado do app de verdade.

**Stack:** Kotlin (minSdk 30, targetSdk 36, androidx `WindowInsetsCompat` e `WindowInsetsControllerCompat`), JUnit 4 sem Robolectric, React 19, TypeScript, vitest (ambiente `node`).

**Spec:** `docs/design/specs/2026-12-08-interface-polida-design.md`, seção "Barras do Android" e a decisão 7 ("Tela cheia só no Tocando agora"). O roteiro está em `docs/design/plans/2026-12-08-interface-polida.md`, na Parte 4.

## Global Constraints

- O navegador e o exe não mudam: fora do APK, `--safe-*` continuam vindo de `env(safe-area-inset-*)` (`styles.css` 7–10).
- O release não muda: `applicationId` `app.trackport`, `LIBRARY_FOLDER` `TrackPort`, mesma assinatura.
- Seda, vidro e CD sem mudança de shader. O número de `.pane` não aumenta.
- Animações só com `transform` e `opacity`.
- Testes Kotlin: JUnit 4 em `android/app/src/test/java/app/trackport/`, sem Robolectric (`Handler`/`Looper` não rodam lá).
- Commits, PR, ramos e docs sem menção a ferramenta de IA.
- No Redmi:
  - nunca instalar por cima, abrir, parar nem desinstalar o `app.trackport`, porque a pessoa ouve música nele;
  - o app de teste nunca toca áudio, porque pegaria o foco de áudio e pausaria a música dela.

## Review Focus

1. **Aparelho em português:** `String.format` sem `Locale.ROOT` escreveria `17,45px`, e o CSS ignoraria o valor. O teste fica na Tarefa 1.
2. **Teclado aberto:** o conteúdo sobe uma vez só. O padding é a altura do teclado, e o `--safe-b` vira 0 (sem somar a barra de navegação de novo). O teste fica na Tarefa 1.
3. **Deitado com 3 botões, ou com recorte na lateral:** os insets da esquerda e da direita chegam à página sem mudança. O teste fica na Tarefa 1.
4. **Página recarregada ou atualizada com o Tocando agora aberto:** as barras voltam. A navegação desliga a tela cheia (Tarefa 3), e isso é conferido no aparelho (Tarefa 5).
5. **Navegador, exe ou ponte sem `immersive`:** `setImmersive` não faz nada e não lança erro. O teste fica na Tarefa 4.

---

### Tarefa 1: insets numa função pura

**Arquivos:**
- Criar: `android/app/src/main/java/app/trackport/SystemInsets.kt`
- Teste: `android/app/src/test/java/app/trackport/SystemInsetsTest.kt`

**Interfaces:**
- Produz:
  - `data class Edges(val top: Int, val right: Int, val bottom: Int, val left: Int)`, em pixels físicos;
  - `data class InsetsLayout(val page: Edges, val padBottom: Int)`;
  - `object SystemInsets { fun layout(bars: Edges, imeBottom: Int): InsetsLayout; fun script(page: Edges, density: Float): String }`.

- [ ] **Passo 1: testes que falham**
  - `sem teclado a página recebe as barras e não há padding`: `layout(Edges(66, 0, 48, 0), 0)` == `InsetsLayout(Edges(66, 0, 48, 0), 0)`.
  - `teclado aberto vira padding e a base da página zera`: `layout(Edges(66, 0, 48, 0), 900)` == `InsetsLayout(Edges(66, 0, 0, 0), 900)`.
  - `laterais passam sem mudança`: `layout(Edges(0, 126, 0, 80), 0).page` == `Edges(0, 126, 0, 80)`.
  - `script em px de CSS`:
    - `script(Edges(66, 0, 48, 0), 2.75f)` ==
    - `(function(s){s.setProperty("--safe-t","24px");s.setProperty("--safe-r","0px");s.setProperty("--safe-b","17.45px");s.setProperty("--safe-l","0px")})(document.documentElement.style)`.
  - `script não usa vírgula em aparelho em português`: com `Locale.setDefault(Locale.forLanguageTag("pt-BR"))` (restaurar no fim), o mesmo resultado acima.
  - `densidade inválida conta como 1`: `script(Edges(10, 0, 0, 0), 0f)` contém `"--safe-t","10px"`.
- [ ] **Passo 2:** rodar `./gradlew testDebugUnitTest --tests app.trackport.SystemInsetsTest` em `android/`. Esperado: FALHA (não compila).
- [ ] **Passo 3: implementar**
  - `padBottom = max(0, imeBottom)`.
  - Com teclado aberto, `page.bottom = max(0, bars.bottom - imeBottom)`; sem teclado, `bars.bottom`.
  - Os valores saem em `valor / densidade`, com até 2 casas, `Locale.ROOT` e sem zeros à direita (`24`, `17.45`, `0`).
- [ ] **Passo 4:** rodar o mesmo comando. Esperado: PASSA.
- [ ] **Passo 5: commit** "Android: insets das barras numa função pura, em px de CSS"

### Tarefa 2: WebView na tela inteira e versão de teste ao lado

**Arquivos:**
- Modificar: `android/app/src/main/java/app/trackport/MainActivity.kt`:
  - ouvinte de insets, linhas 205–214;
  - `applyTheme`, linhas 446–459;
  - `WebViewClient`, linhas 355–365.
- Modificar: `android/app/build.gradle.kts` (bloco `debug`, linhas 146–149).
- Criar: `android/app/src/debug/res/values/strings.xml`

**Interfaces:**
- Consome: `SystemInsets.layout` e `SystemInsets.script` (Tarefa 1).

- [ ] **Passo 1: ouvinte de insets**
  - Ler `bars = insets.getInsets(Type.systemBars() or Type.displayCutout())` e `ime = insets.getInsets(Type.ime()).bottom`.
  - Calcular `SystemInsets.layout`.
  - Pôr só `container.setPadding(0, 0, 0, padBottom)`.
  - O `waiting` (tela de espera nativa) ganha `pad + bars` em cada lado, para não ficar sob as barras.
  - Guardar `page` num campo e chamar `sendInsets()`. Continuar devolvendo `CONSUMED`.
- [ ] **Passo 2: `sendInsets()`**
  - Só manda para a interface do app: `web` existe e `isInterface(web.url)`.
  - Chama `evaluateJavascript(SystemInsets.script(page, resources.displayMetrics.density), null)`.
  - O `WebViewClient` chama `sendInsets()` em `onPageCommitVisible` e em `onPageFinished`. Pode repetir: o resultado é o mesmo.
- [ ] **Passo 3: barra de 3 botões transparente**
  - Em `applyTheme`, depois de `enableEdgeToEdge`, pôr `window.isNavigationBarContrastEnforced = false`.
- [ ] **Passo 4: depuração ao lado do app de verdade**
  - No `debug`, pôr `applicationIdSuffix = ".teste"`.
  - Em `src/debug/res/values/strings.xml`, pôr `<string name="app_name">TrackPort Teste</string>`.
  - O release não muda.
- [ ] **Passo 5: conferir**
  - Em `android/`: `./gradlew testDebugUnitTest assembleDebug` passa.
  - `aapt2 dump badging` do APK de depuração mostra `package: name='app.trackport.teste'` e `application-label:'TrackPort Teste'`.
- [ ] **Passo 6: commit** "Android: a página recebe os insets e a seda passa por trás das barras"

### Tarefa 3: tela cheia pela ponte

**Arquivos:**
- Modificar: `android/app/src/main/java/app/trackport/Bridge.kt`
- Modificar: `android/app/src/main/java/app/trackport/MainActivity.kt`:
  - criação da `Bridge`, linhas 77–90;
  - `onPageStarted`, perto da linha 358.

**Interfaces:**
- Produz:
  - `Bridge(..., onImmersive: (Boolean) -> Unit)`, como último parâmetro do construtor;
  - `@JavascriptInterface fun immersive(on: Boolean)`, que segue o mesmo padrão de `installUpdate`: confere `trusted` e faz `main.post` na thread da tela.

- [ ] **Passo 1: ponte**
  - Criar `immersive(on)` com KDoc em português.
  - Se a página não for a interface, não faz nada.
- [ ] **Passo 2: `MainActivity.setImmersive(on: Boolean)`**
  - Guarda o estado num campo.
  - Ligada: `WindowCompat.getInsetsController(window, window.decorView)` com `systemBarsBehavior = BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE` e `hide(Type.systemBars())`.
  - Desligada: `show(Type.systemBars())`.
  - `onWindowFocusChanged(true)` reaplica quando está ligada, porque o sistema pode mostrar as barras de novo ao voltar ao app.
- [ ] **Passo 3: navegação desliga a tela cheia**
  - Em `onPageStarted` (onde está `bridge.setTrusted(isInterface(url))`), chamar `setImmersive(false)`.
- [ ] **Passo 4:** em `android/`, `./gradlew testDebugUnitTest assembleDebug` passa.
  - Sem teste unitário novo: a ponte usa `Handler`, e o comportamento é conferido no aparelho (Tarefa 5).
- [ ] **Passo 5: commit** "Android: tela cheia pela ponte, desligada a cada navegação"

### Tarefa 4: a interface pede tela cheia no Tocando agora

**Arquivos:**
- Modificar: `web/src/android.ts` e `web/src/android.test.ts`
- Modificar: `web/src/components/NowPlaying.tsx`, no componente exportado, onde está `const show = props.open && !!usePlayer().current`.
- Modificar: `web/src/styles.css`, linhas 4013 e 4026–4028 (`.ac-modal`): `env(safe-area-inset-bottom)` vira `var(--safe-b)`.
- Teste: `web/src/styles.test.ts`

**Interfaces:**
- Consome: a ponte `immersive(on)` (Tarefa 3).
- Produz:
  - `AndroidBridge.immersive?(on: boolean): void`;
  - `export function setImmersive(on: boolean): void` em `android.ts`.

- [ ] **Passo 1: testes que falham**
  - `setImmersive chama a ponte`: com `window.TrackPortAndroid = { immersive: spy }`, `setImmersive(true)` chama `spy(true)`.
  - `setImmersive sem ponte não faz nada`.
  - `ponte sem immersive não quebra`.
  - `erro da ponte não sobe`: com `immersive` que lança erro, a chamada não lança.
  - Em `styles.test.ts`: `env(safe-area-inset-` aparece só nas 4 definições de `--safe-*` em `styles.css` e nenhuma vez em `layout.css`.
- [ ] **Passo 2:** rodar `npx vitest run src/android.test.ts src/styles.test.ts` em `web/`. Esperado: FALHA.
- [ ] **Passo 3: implementar**
  - `setImmersive`: `try { bridge()?.immersive?.(on) } catch { }`, com um comentário dizendo por quê.
  - No `NowPlaying`: `useEffect(() => { if (!show) return; setImmersive(true); return () => setImmersive(false); }, [show])`.
  - Trocar os 4 `env(safe-area-inset-bottom)` do `.ac-modal`.
- [ ] **Passo 4:** `npm test` e `npx tsc --noEmit` passam em `web/`.
- [ ] **Passo 5: commit** "Interface: Tocando agora pede tela cheia no Android"

### Tarefa 5: conferência no aparelho, medida e PR

Quem executa é quem coordena, sem subagente, como na parte 3.

- [ ] **Passo 1: montar o APK de teste**
  - `npm run build` em `web/`.
  - `./gradlew assembleDebug` em `android/`.
  - `adb install` do `app-debug.apk`, que é um pacote novo: `app.trackport.teste`.
- [ ] **Passo 2: músicas de teste, sem tocar**
  - Pôr 2 ou 3 arquivos de áudio curtos na pasta `TrackPort-Teste` do aparelho.
  - O Tocando agora abre a partir da última música, restaurada pausada. Nunca dar play no app de teste.
- [ ] **Passo 3: fotos com as barras** (`adb exec-out screencap -p`), pelo CDP do WebView de depuração (`webview_devtools_remote_<pid>`). Conferir:
  - a seda atrás da barra de status e da de navegação;
  - os quatro cantos de cada vidro;
  - a barra de baixo acima do tracinho;
  - o teclado aberto na busca, empurrando o conteúdo uma vez só;
  - o Tocando agora sem barras, que voltam deslizando da borda e somem de novo;
  - o voltar fechando o Tocando agora, com as barras de volta;
  - recarregar com o Tocando agora aberto: as barras voltam;
  - deitado.
- [ ] **Passo 4: modo de navegação**
  - Trocar entre gestos e 3 botões só com o OK da pessoa, e voltar ao modo dela no fim.
  - Repetir as fotos e os gestos da parte 3 no APK: o voltar pela borda contra o deslizar da linha.
- [ ] **Passo 5: medir a rolagem e o Tocando agora no app de teste**
  - Comparar com o navegador do celular (`medir-app.mjs`, com o mesmo roteiro).
  - Conferir que a seda atrás das barras não custa quadros.
- [ ] **Passo 6: limpar**
  - `adb uninstall app.trackport.teste`, só esse pacote.
  - Apagar a pasta `TrackPort-Teste` do aparelho.
  - Desfazer `adb forward` e `adb reverse`.
- [ ] **Passo 7: PR** "Interface polida 4/6: Android", com fotos, medidas e decisões, sem rodapé de ferramenta. O workflow `App do Android` monta o release na CI.
