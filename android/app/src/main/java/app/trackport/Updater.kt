package app.trackport

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Atualização pelo último Release do GitHub: procura, baixa e confere. Quem instala é o Android,
 * com a confirmação da pessoa. Vale para o processo: o download continua se a tela for recriada.
 */
object Updater {

    sealed interface State {
        data object Idle : State
        data object Downloading : State

        /** APK baixado e conferido, esperando a tela abrir o instalador. */
        data class Ready(val apk: File) : State
        data object Failed : State
    }

    private const val TAG = "TrackPort"

    // a interface espera a resposta de checkUpdate() parada: a busca tem de ser curta
    private const val CHECK_TIMEOUT_MS = 8_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val checks = Executors.newCachedThreadPool { task ->
        Thread(task, "trackport-update-check").apply { isDaemon = true }
    }
    private val fetch = SecureFetch()
    private val current = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = current.asStateFlow()

    // a última versão oferecida: é ela que o botão "Atualizar para X" instala
    @Volatile
    private var offered: UpdateRules.Update? = null

    /**
     * A mesma busca de [answerCheck], numa thread à parte: `done` recebe a resposta (nessa thread),
     * e quem chamou não espera. A página do app não pode ficar parada esperando a rede.
     */
    fun answerCheckLater(installed: String, done: (String) -> Unit) {
        checks.execute { done(answerCheck(installed)) }
    }

    /** A resposta de checkUpdate() para a interface; "" quando não deu para procurar. */
    fun answerCheck(installed: String): String {
        val search = checks.submit(Callable { UpdateRules.checkAnswer(latest(installed)) })
        return try {
            search.get(CHECK_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            search.cancel(true)
            ""
        } catch (e: ExecutionException) {
            Log.w(TAG, "não consegui procurar atualização", e.cause)
            ""
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            ""
        }
    }

    private fun latest(installed: String): UpdateRules.Update? {
        val body = ByteArrayOutputStream()
        try {
            fetch.fetch(
                UpdateRules.LATEST_RELEASE_URL, UpdateRules.API_HOSTS, UpdateRules.MAX_RELEASE_BYTES, CHECK_TIMEOUT_MS, body,
            )
        } catch (e: HttpStatusException) {
            if (!UpdateRules.noRelease(e.code)) throw e
            offered = null
            return null
        }
        return UpdateRules.select(parseRelease(body.toString("UTF-8")), installed).also { offered = it }
    }

    private fun parseRelease(text: String): UpdateRules.Release {
        val json = JSONObject(text)
        val assets = json.getJSONArray("assets")
        return UpdateRules.Release(
            tag = json.getString("tag_name"),
            draft = json.getBoolean("draft"),
            prerelease = json.getBoolean("prerelease"),
            assets = List(assets.length()) { index ->
                val asset = assets.getJSONObject(index)
                UpdateRules.Asset(asset.getString("name"), asset.getLong("size"))
            },
        )
    }

    /** Baixa e confere em segundo plano; false se já há um download em andamento. */
    @Synchronized
    fun startDownload(context: Context): Boolean {
        if (current.value == State.Downloading) return false
        current.value = State.Downloading
        val app = context.applicationContext
        scope.launch {
            current.value = try {
                val update = offered ?: latest(BuildConfig.VERSION_NAME) ?: throw IOException("não há versão nova")
                State.Ready(UpdateDownload(fetch).download(update, folder(app)) { isNewerTrackPort(app, it) })
            } catch (e: Exception) {
                Log.w(TAG, "a atualização falhou", e)
                State.Failed
            }
        }
        return true
    }

    /** Marca um resultado como tratado; true só para quem chegou primeiro. */
    fun consume(result: State): Boolean = current.compareAndSet(result, State.Idle)

    // a mesma pasta, e a única, que res/xml/file_paths.xml deixa o FileProvider entregar
    private fun folder(context: Context) = File(context.cacheDir, "updates")

    /**
     * A assinatura quem confere é o Android, mas só ao instalar por cima: um APK de outro pacote
     * seria oferecido como app novo. Só passa o próprio TrackPort, em versão mais nova.
     */
    @Suppress("DEPRECATION") // a versão nova do método só existe no Android 13
    private fun isNewerTrackPort(context: Context, apk: File): Boolean {
        val manager = context.packageManager
        val found = manager.getPackageArchiveInfo(apk.path, 0) ?: return false
        val installed = manager.getPackageInfo(context.packageName, 0)
        return found.packageName == context.packageName && found.longVersionCode > installed.longVersionCode
    }
}
