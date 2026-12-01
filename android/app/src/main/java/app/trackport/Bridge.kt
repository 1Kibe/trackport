package app.trackport

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import androidx.core.net.toUri
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A ponte window.TrackPortAndroid entre a interface e o Android; recebe e devolve só texto.
 *
 * Os métodos rodam numa thread do WebView, fora da thread da tela, e não fazem nada (ou devolvem
 * texto vazio) quando a página atual não é a interface do app.
 *
 * O Android põe o objeto em todos os quadros da página e não diz qual deles chamou. Por isso a ponte
 * só é ligada quando o servidor manda uma Content-Security-Policy que impede quadros de outra origem
 * (ver [PageRules.blocksForeignFrames]).
 */
class Bridge(
    private val shared: SharedTextInbox,
    private val onTheme: (light: Boolean) -> Unit,
    private val onOpenExternal: (Uri) -> Unit,
    private val onCheckUpdate: () -> String,
    private val onInstallUpdate: () -> Unit,
    private val onPlaying: (playing: Boolean) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val trusted = AtomicBoolean(false)

    /** Chamado na thread da tela a cada navegação: true só para a página do servidor. */
    fun setTrusted(value: Boolean) = trusted.set(value)

    /** "dark" ou "light": a cor das barras do sistema acompanha o tema da interface. */
    @JavascriptInterface
    fun theme(name: String?) {
        if (!trusted.get()) return
        val light = when (name) {
            "light" -> true
            "dark" -> false
            else -> return
        }
        main.post { if (trusted.get()) onTheme(light) }
    }

    /**
     * Estado do player ({"playing": true|false, ...}). Por enquanto só o "playing" é usado: ele diz
     * se o app deve declarar reprodução (a notificação do player vem na Task 8).
     */
    @JavascriptInterface
    fun media(json: String?) {
        if (!trusted.get() || json == null || json.length > MAX_MEDIA_JSON) return
        val playing = try {
            JSONObject(json).opt("playing") as? Boolean
        } catch (e: JSONException) {
            null
        } ?: return
        main.post { if (trusted.get()) onPlaying(playing) }
    }

    /**
     * Versão mais nova no Releases: {"latest":"x.y.z","url":...} ou {"latest":null}; "" se não deu
     * para procurar. A interface espera a resposta, então a busca tem tempo curto.
     */
    @JavascriptInterface
    fun checkUpdate(): String = if (trusted.get()) onCheckUpdate() else ""

    /** Baixa a versão nova, confere e abre o instalador do Android, que pede a confirmação. */
    @JavascriptInterface
    fun installUpdate() {
        if (trusted.get()) main.post { if (trusted.get()) onInstallUpdate() }
    }

    /** Abre um endereço https numa aba do navegador (Custom Tab), nunca dentro do app. */
    @JavascriptInterface
    fun openExternal(url: String?) {
        if (!trusted.get() || url == null || !url.startsWith("https://")) return
        val uri = url.toUri()
        if (uri.scheme != "https" || uri.host.isNullOrEmpty()) return
        main.post { if (trusted.get()) onOpenExternal(uri) }
    }

    /** Texto recebido pelo "Compartilhar" do Android; cada um é entregue uma única vez. */
    @JavascriptInterface
    fun takeSharedText(): String = if (trusted.get()) shared.take() else ""

    private companion object {
        // o relato do player tem título, artista e endereço da capa: passar disso não é dele
        const val MAX_MEDIA_JSON = 16 * 1024
    }
}
