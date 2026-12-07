package app.trackport

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Environment
import android.os.IBinder
import android.util.Log
import androidx.core.content.ContextCompat
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import java.io.File
import java.security.SecureRandom

/**
 * Serviço em primeiro plano dono do Python e do servidor do TrackPort. Com ele o Android não
 * encerra o processo com a tela apagada ou o app em segundo plano; em troca, exige a notificação.
 */
class TrackPortService : Service() {

    /**
     * Onde o servidor responde e o token que ele exige nesta abertura. `bridgeAllowed` diz se a
     * página dele impede quadros de outra origem, condição para ligar a ponte JavaScript.
     */
    data class Server(val port: Int, val token: String, val bridgeAllowed: Boolean) {
        // o token nunca vai para log nem para mensagem de erro
        override fun toString() = "Server(port=$port, bridgeAllowed=$bridgeAllowed)"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Só dataSync (downloads). O tipo mediaPlayback fica com o PlaybackService, que só existe
        // enquanto a interface relata que está tocando: sem esse relato o app não declara reprodução.
        // Android 15: esgotado o limite diário do dataSync, o sistema recusa o tipo e o serviço para
        // (o servidor continua enquanto o app estiver aberto; o limite volta quando a tela abre).
        try {
            startForeground(
                ServiceNotification.ID,
                ServiceNotification.build(this),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
            running = true
        } catch (e: RuntimeException) {
            Log.w(TAG, "primeiro plano de download recusado", e)
            stopSelf()
        }
        // se o processo morrer, o Python morre junto: não adianta o sistema recriar só o serviço
        return START_NOT_STICKY
    }

    // Android 15: o tipo dataSync tem um limite de horas por dia. Ao estourar, o serviço tem poucos
    // segundos para parar, em vez de o sistema encerrar o app com erro. Só este serviço para: a
    // reprodução é outro serviço (PlaybackService) e continua.
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    companion object {
        private const val TAG = "TrackPort"

        // o nome que o trackport.android dá à thread do servidor
        private const val SERVER_THREAD = "trackport-server"
        private const val REUSE_WAIT_MS = 15_000L

        // token da subida que ainda não terminou; só quem sobe o servidor mexe (uma por vez)
        @Volatile
        private var attemptToken: String? = null

        /** O serviço está no ar em primeiro plano (ele para no fim do limite diário do dataSync). */
        @Volatile
        var running = false
            private set

        // vive enquanto o processo vive, como o Python
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private var server: Deferred<Server>? = null

        /**
         * Põe o serviço em primeiro plano e sobe o Python com o servidor, uma vez por processo. Se a
         * última tentativa falhou, tenta de novo, com outro token.
         */
        @Synchronized
        fun ensureStarted(ctx: Context): Deferred<Server> {
            val app = ctx.applicationContext
            startInForeground(app)
            // isCancelled também vale para a tentativa que terminou com erro
            server?.let { if (!it.isCancelled) return it }
            return scope.async { startServer(app) }.also { server = it }
        }

        /**
         * Sobe o serviço ou, se ele já está no ar, posta a notificação de novo: a primeira sai
         * escondida quando a permissão de notificações só é dada depois.
         */
        fun startInForeground(ctx: Context) {
            val app = ctx.applicationContext
            try {
                ContextCompat.startForegroundService(app, Intent(app, TrackPortService::class.java))
            } catch (e: RuntimeException) {
                // o Android pode recusar o primeiro plano; o servidor sobe mesmo assim
                Log.w(TAG, "serviço em primeiro plano recusado", e)
            }
        }

        private fun startServer(app: Context): Server {
            if (!Python.isStarted()) Python.start(AndroidPlatform(app))
            val python = Python.getInstance()
            val (leftover, leftoverPort) = leftoverServer(python)
            val (port, token) = when (val plan = ServerStart.plan(leftover, leftoverPort, attemptToken)) {
                ServerStart.Plan.Fresh -> launch(app, python)
                is ServerStart.Plan.Reuse -> {
                    // a tentativa que passou do tempo ainda estava subindo: espera por ela, sem abrir outra
                    if (!LocalServer.waitUntilReady(plan.port, plan.token, REUSE_WAIT_MS)) {
                        throw IllegalStateException(app.getString(R.string.server_still_starting))
                    }
                    plan.port to plan.token
                }
                ServerStart.Plan.Stuck -> throw IllegalStateException(app.getString(R.string.server_stuck))
            }
            attemptToken = null
            Log.i(TAG, "servidor no ar na porta $port")
            val bridgeAllowed = LocalServer.blocksForeignFrames(port, token)
            if (!bridgeAllowed) Log.w(TAG, "a página não barra quadros de outra origem: sem ponte JavaScript")
            return Server(port, token, bridgeAllowed)
        }

        /** Sobe um servidor novo. Guarda o token antes: se passar do tempo, a próxima tentativa o reaproveita. */
        private fun launch(app: Context, python: Python): Pair<Int, String> {
            val token = newToken()
            attemptToken = token
            // as músicas, playlists (.m3u8) e letras ficam em Música/TrackPort, à vista de outros players e
            // fora do app (desinstalar não as apaga). A pasta só aceita áudio, .m3u8 e .lrc: as anotações
            // (.json) e os downloads em andamento ficam na área do app. O caminho direto vale desde o
            // Android 11 (minSdk 30) para os arquivos do próprio app; por isso o aviso de método antigo
            @Suppress("DEPRECATION")
            val music = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC),
                BuildConfig.LIBRARY_FOLDER,
            )
            if (!music.isDirectory && !music.mkdirs() && !music.isDirectory) {
                throw IllegalStateException(app.getString(R.string.music_folder_failed, music.path))
            }
            val state = File(app.filesDir, "biblioteca").apply { mkdirs() }
            val work = File(app.filesDir, "trabalho").apply { mkdirs() }
            MediaIndex.attach(app)
            val port = python.getModule("trackport.android").callAttr(
                "start",
                music.path,
                app.filesDir.path,
                app.applicationInfo.nativeLibraryDir,
                app.cacheDir.path,
                token,
                BuildConfig.VERSION_NAME, // no celular o Python não acha a versão sozinho
                state.path,
                work.path,
            ).toInt()
            return port to token
        }

        /**
         * A thread do servidor de uma tentativa anterior (que passou do tempo, mas continua viva) e a
         * porta dela, lida dos argumentos com que o `trackport.android` a criou.
         */
        private fun leftoverServer(python: Python): Pair<Boolean, Int?> {
            val builtins = python.builtins
            val thread = python.getModule("threading").callAttr("enumerate").asList().firstOrNull {
                it.callAttr("is_alive").toBoolean() &&
                    builtins.callAttr("getattr", it, "name", null)?.toString() == SERVER_THREAD
            } ?: return false to null
            val port = try {
                builtins.callAttr("getattr", thread, "_kwargs", null)?.callAttr("get", "port")?.toInt()
            } catch (e: RuntimeException) {
                // a thread mudou de forma: não dá para alcançar, e a regra não sobe outro servidor
                Log.w(TAG, "não consegui ler a porta do servidor anterior", e)
                null
            }
            return true to port
        }

        /** 32 bytes aleatórios em hexadecimal, novos a cada vez que o servidor sobe. */
        private fun newToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
