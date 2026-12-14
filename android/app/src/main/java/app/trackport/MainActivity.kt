package app.trackport

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.StringRes
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.FileProvider
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.io.File

/**
 * A tela do app: espera o servidor subir e mostra a interface do TrackPort num WebView em tela
 * cheia, sem passar por baixo das barras do sistema. O WebView só abre o servidor do próprio app.
 */
class MainActivity : ComponentActivity() {

    private lateinit var container: FrameLayout
    private lateinit var waiting: LinearLayout
    private lateinit var waitingTitle: TextView
    private lateinit var waitingText: TextView
    private lateinit var progress: ProgressBar
    private lateinit var retry: Button
    private var web: WebView? = null
    // criada enquanto o servidor sobe, ainda sem página: o showWeb a usa e não espera o motor da WebView ligar
    private var spareWeb: WebView? = null
    private var pageInsets = Edges(0, 0, 0, 0)
    private var serverPort = 0
    // a interface terminou de carregar no WebView atual: já pode ser avisada de um texto compartilhado
    private var pageReady = false
    private var light = false
    // a interface pediu tela cheia: barras do sistema escondidas (voltam com um deslize na borda)
    private var immersive = false

    private val prefs by lazy { getSharedPreferences("shell", MODE_PRIVATE) }
    private val shared = SharedTextInbox.app
    private val bridge = Bridge(
        shared,
        onTheme = ::applyTheme,
        onOpenExternal = ::openInBrowser,
        onCheckUpdate = { Updater.answerCheck(BuildConfig.VERSION_NAME) },
        onStartUpdateCheck = ::startUpdateCheck,
        onInstallUpdate = ::installUpdate,
        onMedia = { info ->
            // a sessão primeiro: o serviço, ao subir, já encontra a notificação pronta
            PlayerSession.update(this, info)
            PlaybackController.report(this, info.playing)
        },
        onImmersive = ::applyImmersive,
    )

    // voltar navega no histórico da interface (as abas); sem histórico, o app vai para o fundo
    // em vez de fechar, como o Android 12+ já faz sozinho
    private val back = object : OnBackPressedCallback(Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        override fun handleOnBackPressed() {
            val view = web
            if (view != null && view.canGoBack()) view.goBack() else moveTaskToBack(true)
        }
    }

    // o arquivo de texto que a interface pediu (colar uma lista). Escolha, cancelamento, erro, pedido
    // novo e tela destruída respondem ao WebView uma única vez
    private val textRequest = SingleAnswer<Array<Uri>>()

    // ACTION_GET_CONTENT entrega só uma leitura temporária do arquivo escolhido: nada de acesso ao
    // armazenamento nem de permissão guardada
    private val pickText = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uri = if (result.resultCode == RESULT_OK) result.data?.data else null
        val chosen = uri?.takeIf { DocumentRules.isAcceptable(it.scheme, it.authority, packageName) }
        textRequest.answer(chosen?.let { arrayOf(it) })
    }

    // o serviço já subiu sem a permissão, e a notificação dele ficou escondida: posta de novo
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) TrackPortService.startInForeground(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applyOrientation(resources.configuration)
        // até a interface dizer o tema, vale o último que ela usou (ou o do sistema)
        light = prefs.getBoolean(KEY_LIGHT, !isSystemDark())
        buildViews()
        applyTheme(light)
        onBackPressedDispatcher.addCallback(this, back)
        askNotificationsOnce()
        // numa tela recriada o Intent é o mesmo de antes: o texto dele já foi guardado
        if (savedInstanceState == null) receiveShare(intent)
        // o instalador só pode abrir com a tela na frente: o resultado do download espera por ela
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) { Updater.state.collect(::onUpdateState) }
        }
        // o servidor sobe antes de tudo que pesa na tela: o Python leva uns segundos e não espera a WebView
        start()
        // com a tela de espera já desenhada, liga o motor da WebView enquanto o servidor termina de subir
        Looper.myQueue().addIdleHandler {
            warmWeb()
            false
        }
    }

    /** Cria a WebView (sem página) com antecedência: a primeira demora, porque liga o motor do navegador. */
    private fun warmWeb() {
        if (isFinishing || isDestroyed || web != null || spareWeb != null) return
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        spareWeb = WebView(this)
    }

    // com o app já aberto, o "Compartilhar" chega por aqui (launchMode singleTask)
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receiveShare(intent)
        deliverShare()
    }

    /** Guarda o texto de um "Compartilhar"; reabrir o app pelos recentes não repete o envio. */
    private fun receiveShare(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND || intent.type != "text/plain") return
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val text = try {
            intent.getCharSequenceExtra(Intent.EXTRA_TEXT)
        } catch (e: RuntimeException) {
            // extras malformados vindos de outro app não podem derrubar este
            null
        }
        if (!shared.offer(text)) toast(R.string.share_rejected)
    }

    /**
     * Procura versão nova sem segurar a página: com a internet lenta, a busca levava até 8 s, e a
     * interface ficava parada esse tempo todo (sem trocar de faixa, sem responder aos toques).
     */
    private fun startUpdateCheck() {
        Updater.answerCheckLater(BuildConfig.VERSION_NAME) { answer -> runOnUiThread { deliverUpdateAnswer(answer) } }
    }

    /** Guarda a resposta e avisa a interface, que a lê pela ponte (takeUpdateAnswer). */
    private fun deliverUpdateAnswer(answer: String) {
        bridge.offerUpdateAnswer(answer)
        val view = web ?: return
        if (!PageRules.isHomePage(view.url, serverPort)) return
        view.evaluateJavascript(UPDATE_SCRIPT, null)
    }

    /** Só avisa quando a interface está carregada; antes disso ela busca o texto sozinha ao abrir. */
    private fun deliverShare() {
        val view = web ?: return
        if (!pageReady || !shared.hasPending() || !PageRules.isHomePage(view.url, serverPort)) return
        view.evaluateJavascript(SharedTextInbox.DELIVERY_SCRIPT, null)
    }

    // o limite diário do dataSync (Android 15) volta a valer quando a tela abre: se o serviço de
    // download parou por causa dele, tenta subir de novo
    override fun onStart() {
        super.onStart()
        if (web != null && !TrackPortService.running) TrackPortService.startInForeground(this)
    }

    override fun onDestroy() {
        dropWeb()
        spareWeb?.destroy()
        spareWeb = null
        super.onDestroy()
    }

    private fun buildViews() {
        val dp = resources.displayMetrics.density
        waitingTitle = TextView(this).apply {
            text = getString(R.string.app_name)
            textSize = 28f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        progress = ProgressBar(this).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(getColor(R.color.accent))
        }
        waitingText = TextView(this).apply {
            textSize = 15f
            gravity = Gravity.CENTER
        }
        retry = Button(this).apply {
            text = getString(R.string.retry)
            setOnClickListener { start() }
        }
        waiting = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            val pad = (WAITING_PAD_DP * dp).toInt()
            setPadding(pad, pad, pad, pad)
            val gap = (24 * dp).toInt()
            addView(waitingTitle)
            addView(progress, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = gap })
            addView(waitingText, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = gap })
            addView(retry, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = gap })
        }
        container = FrameLayout(this).apply { addView(waiting, MATCH_PARENT, MATCH_PARENT) }
        // só o teclado empurra o contêiner; as barras do sistema vão para a página (--safe-*), que pinta por trás delas
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            val result = SystemInsets.layout(Edges(bars.top, bars.right, bars.bottom, bars.left), ime)
            view.setPadding(0, 0, 0, result.padBottom)
            // a tela de espera é nativa e não lê --safe-*: ela mesma se afasta das barras
            val pad = (WAITING_PAD_DP * resources.displayMetrics.density).toInt()
            waiting.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom)
            pageInsets = result.page
            sendInsets()
            WindowInsetsCompat.CONSUMED
        }
        setContentView(container)
    }

    // celular em pé, tablet livre; o dobrável que vira tablet ao abrir é reavaliado aqui
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyOrientation(newConfig)
    }

    private fun applyOrientation(config: Configuration) {
        val wanted = Orientation.forScreen(config.smallestScreenWidthDp)
        if (requestedOrientation != wanted) requestedOrientation = wanted
    }

    /** Esconde ou mostra as barras do sistema; ao esconder, um deslize na borda as mostra por um instante. */
    private fun applyImmersive(on: Boolean) {
        immersive = on
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (on) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    // ao voltar ao app o sistema pode ter mostrado as barras de novo
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersive) applyImmersive(true)
    }

    /** Passa os recuos das barras para a interface do app (não para outros sites). Repetir é inofensivo. */
    private fun sendInsets() {
        val view = web ?: return
        if (!PageRules.isHomePage(view.url, serverPort)) return
        view.evaluateJavascript(SystemInsets.script(pageInsets, resources.displayMetrics.density), null)
    }

    /** Espera o servidor (subindo, se preciso) e abre a interface; se falhar, mostra o erro. */
    private fun start() {
        showWaiting(error = null)
        lifecycleScope.launch {
            try {
                showWeb(TrackPortService.ensureStarted(this@MainActivity).await())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "o servidor não subiu", e)
                showWaiting(getString(R.string.start_failed) + "\n\n" + (e.message ?: e.javaClass.simpleName))
            }
        }
    }

    private fun showWaiting(error: String?) {
        waiting.visibility = View.VISIBLE
        progress.visibility = if (error == null) View.VISIBLE else View.GONE
        retry.visibility = if (error == null) View.GONE else View.VISIBLE
        waitingText.text = error ?: getString(R.string.starting)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showWeb(server: TrackPortService.Server) {
        if (web != null) return
        val origin = "http://127.0.0.1:${server.port}"
        val home = "$origin/"
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val view = spareWeb ?: WebView(this)
        spareWeb = null
        view.setBackgroundColor(themeColor())
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // o player troca de faixa sozinho e, depois, responde aos botões da notificação
            mediaPlaybackRequiresUserGesture = false
            // só abre o servidor do app (o resto vai para o navegador): nada a conferir no Google
            safeBrowsingEnabled = false
        }
        serverPort = server.port
        view.webViewClient = Client(home, server.port)
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ) = chooseText(webView, callback, params)
        }
        // a ponte aparece em todos os quadros: só existe se a página não carregar quadro de fora
        if (server.bridgeAllowed) view.addJavascriptInterface(bridge, "TrackPortAndroid")
        // por baixo da tela de espera, que sai quando a interface aparece
        container.addView(view, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        web = view
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        // o token vai só no cookie (HttpOnly: a página não lê), nunca na URL
        cookies.setCookie(origin, "trackport_token=${server.token}; HttpOnly; SameSite=Strict; Path=/") {
            cookies.flush()
            if (web === view) {
                // a página que vai abrir é a do servidor; o onPageStarted confirma, mas pode chegar
                // depois de os scripts dela já chamarem a ponte
                bridge.setTrusted(true)
                connectPlayer(view, server)
                // a versão no endereço: depois de atualizar, a WebView não reaproveita o index.html antigo
                view.loadUrl("$home?android=1&v=${BuildConfig.VERSION_NAME}")
            }
        }
    }

    /** Seletor de arquivo de texto para a interface. Devolve true: sempre responde ao `callback`. */
    private fun chooseText(view: WebView, callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        // só a interface do app pede arquivos, e só para abrir (não para salvar)
        if (view !== web || !PageRules.isHomePage(view.url, serverPort) ||
            params.mode == WebChromeClient.FileChooserParams.MODE_SAVE
        ) {
            callback.onReceiveValue(null)
            return true
        }
        textRequest.open { callback.onReceiveValue(it) }
        try {
            pickText.launch(
                Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("text/plain"),
            )
        } catch (e: ActivityNotFoundException) {
            textRequest.answer(null)
            toast(R.string.no_file_picker)
        }
        return true
    }

    /** Liga a notificação do player a esta página: comandos vão para ela e as capas vêm do servidor. */
    private fun connectPlayer(view: WebView, server: TrackPortService.Server) {
        PlayerSession.dispatcher = { script ->
            // só a interface do app recebe comandos
            if (view === web && PageRules.isHomePage(view.url, serverPort)) {
                wakePage(view)
                view.evaluateJavascript(script, null)
            }
        }
        PlayerSession.coverLoader = { path -> LocalServer.fetchCover(server.port, server.token, path) }
    }

    /**
     * Com a tela apagada ou o app no fundo, o Chromium congela a página escondida depois de cerca de
     * um minuto sem som: o comando da tela de bloqueio chega e o script roda, mas o player espera
     * tarefas que só voltam a rodar com a página visível (no desbloqueio). A página passa por visível
     * por um instante, o bastante para o comando terminar; tocando, ela não congela mais. Depois volta
     * ao que a janela é de verdade, e sem som congela de novo (nada roda com a música parada).
     */
    private fun wakePage(view: WebView) {
        if (view.windowVisibility == View.VISIBLE) return
        view.dispatchWindowVisibilityChanged(View.VISIBLE)
        container.removeCallbacks(restorePage)
        container.postDelayed(restorePage, PAGE_WAKE_MS)
    }

    // a janela pode ter aparecido nesse meio-tempo (desbloqueio): vale a visibilidade real dela
    private val restorePage = Runnable {
        web?.let { it.dispatchWindowVisibilityChanged(it.windowVisibility) }
    }

    private fun dropWeb() {
        val view = web ?: return
        web = null
        // a página que pediu o arquivo vai embora: o pedido termina sem arquivo
        textRequest.answer(null)
        pageReady = false
        bridge.setTrusted(false)
        // sem página não há música tocando nem quem receba os botões
        PlayerSession.dispatcher = null
        PlayerSession.coverLoader = null
        container.removeCallbacks(restorePage)
        PlaybackController.interfaceGone()
        back.isEnabled = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
        // sem página, a tela de espera nativa precisa das barras de volta
        applyImmersive(false)
        container.removeView(view)
        view.destroy()
    }

    /** A interface não carregou: fora o WebView, e "Tentar de novo" abre outro. */
    private fun failPage(reason: CharSequence) {
        dropWeb()
        showWaiting(getString(R.string.page_failed) + "\n\n" + reason)
    }

    private inner class Client(private val home: String, private val port: Int) : WebViewClient() {
        private fun isServer(url: String?) = url != null && url.startsWith(home)

        // a ponte só responde na interface do app, não em qualquer endereço do servidor
        private fun isInterface(url: String?) = PageRules.isHomePage(url, port)

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (isServer(url.toString())) return false
            // links para fora abrem no navegador; outros esquemas (intent:, file:, data:...) não abrem
            if (request.isForMainFrame && (url.scheme == "https" || url.scheme == "http")) openInBrowser(url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            if (view === web) pageReady = false
            bridge.setTrusted(isInterface(url))
            // a tela cheia é da página que pediu: navegar a desliga
            applyImmersive(false)
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (view !== web || !isInterface(url)) return
            pageReady = true
            sendInsets()
            deliverShare()
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            bridge.setTrusted(isInterface(url))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) back.isEnabled = view.canGoBack()
        }

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (view === web && isServer(url)) waiting.visibility = View.GONE
            if (view === web) sendInsets()
        }

        // o WebView sai depois da chamada, não durante
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val reason = error.description
            container.post { if (view === web) failPage(reason) }
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame) return
            val reason = "HTTP ${response.statusCode}"
            container.post { if (view === web) failPage(reason) }
        }

        // o Android pode encerrar o processo do WebView (memória): troca por outro em vez de fechar o app
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view !== web) return true
            Log.w(TAG, "processo do WebView encerrado (falha: ${detail.didCrash()})")
            if (detail.didCrash()) {
                failPage(getString(R.string.web_crashed))
            } else {
                dropWeb()
                start()
            }
            return true
        }
    }

    /** Sem a permissão de instalar apps, abre a tela dela para o TrackPort; a pessoa toca de novo. */
    private fun installUpdate() {
        if (!packageManager.canRequestPackageInstalls()) {
            toast(R.string.update_allow_install)
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:$packageName".toUri()))
            } catch (e: ActivityNotFoundException) {
                toast(R.string.update_failed)
            }
            return
        }
        toast(if (Updater.startDownload(this)) R.string.update_downloading else R.string.update_running)
    }

    private fun onUpdateState(state: Updater.State) {
        when (state) {
            is Updater.State.Ready -> if (Updater.consume(state)) openInstaller(state.apk)
            Updater.State.Failed -> if (Updater.consume(state)) toast(R.string.update_failed)
            Updater.State.Idle, Updater.State.Downloading -> Unit
        }
    }

    /** O instalador do Android mostra o que vai instalar e só segue com a confirmação da pessoa. */
    private fun openInstaller(apk: File) {
        try {
            val uri = FileProvider.getUriForFile(this, "$packageName.updates", apk)
            startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    // leitura só deste arquivo, e só para a tela que o abrir
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
            )
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "nenhum instalador de apps", e)
            toast(R.string.update_failed)
        }
    }

    private fun toast(@StringRes message: Int) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    private fun applyTheme(light: Boolean) {
        this.light = light
        prefs.edit { putBoolean(KEY_LIGHT, light) }
        val color = themeColor()
        container.setBackgroundColor(color)
        web?.setBackgroundColor(color)
        val text = getColor(if (light) R.color.text_on_light else R.color.text_on_dark)
        waitingTitle.setTextColor(text)
        waitingText.setTextColor(text)
        // barras transparentes sobre o fundo do contêiner; só os ícones mudam de cor
        val style = if (light) {
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        } else {
            SystemBarStyle.dark(Color.TRANSPARENT)
        }
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        // barra de 3 botões sem a película que o sistema põe por cima
        window.isNavigationBarContrastEnforced = false
    }

    private fun themeColor() = getColor(if (light) R.color.theme_light else R.color.theme_dark)

    private fun isSystemDark() =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun openInBrowser(uri: Uri) {
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri)
        } catch (e: ActivityNotFoundException) {
            toast(R.string.no_browser)
        }
    }

    /** Android 13+: a notificação do serviço (e, depois, a do player) precisa de permissão. */
    private fun askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        if (prefs.getBoolean(KEY_ASKED_NOTIFICATIONS, false)) return
        prefs.edit { putBoolean(KEY_ASKED_NOTIFICATIONS, true) }
        askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private companion object {
        const val TAG = "TrackPort"
        const val WAITING_PAD_DP = 32
        // quanto a página escondida fica visível para um comando de mídia terminar
        const val PAGE_WAKE_MS = 3_000L
        // a resposta da busca de versão está pronta: a interface a lê pela ponte
        const val UPDATE_SCRIPT = "window.dispatchEvent(new Event('trackport-update'))"
        const val KEY_LIGHT = "light_theme"
        const val KEY_ASKED_NOTIFICATIONS = "asked_notifications"
    }
}
