package app.trackport

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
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
        val notification = notification()
        // Android 15: esgotado o limite diário do dataSync, o sistema recusa esse tipo; fica só o
        // mediaPlayback. Se nem ele der, o serviço para (o servidor continua enquanto o app estiver aberto)
        for (types in listOf(FOREGROUND_TYPES, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)) {
            try {
                startForeground(NOTIFICATION_ID, notification, types)
                // se o processo morrer, o Python morre junto: não adianta o sistema recriar só o serviço
                return START_NOT_STICKY
            } catch (e: RuntimeException) {
                Log.w(TAG, "primeiro plano recusado (tipos $types)", e)
            }
        }
        stopSelf()
        return START_NOT_STICKY
    }

    // Android 15: o tipo dataSync tem um limite de horas por dia. Ao estourar, o serviço sai do
    // primeiro plano a tempo, em vez de o sistema encerrar o app com erro.
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun notification(): Notification {
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_channel_description)
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(R.string.notification_text))
            .setContentIntent(open)
            .setOngoing(true)
            .setShowWhen(false)
            .build()
    }

    companion object {
        private const val TAG = "TrackPort"
        private const val CHANNEL_ID = "server"
        private const val NOTIFICATION_ID = 1
        private const val FOREGROUND_TYPES =
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK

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
            val token = newToken()
            // até a pasta Música/TrackPort (Task 9), as músicas ficam na pasta do app no armazenamento
            val base = app.getExternalFilesDir(Environment.DIRECTORY_MUSIC) ?: File(app.filesDir, "music")
            val music = File(base, "TrackPort").apply { mkdirs() }
            val port = Python.getInstance().getModule("trackport.android").callAttr(
                "start",
                music.path,
                app.filesDir.path,
                app.applicationInfo.nativeLibraryDir,
                app.cacheDir.path,
                token,
            ).toInt()
            Log.i(TAG, "servidor no ar na porta $port")
            val bridgeAllowed = LocalServer.blocksForeignFrames(port, token)
            if (!bridgeAllowed) Log.w(TAG, "a página não barra quadros de outra origem: sem ponte JavaScript")
            return Server(port, token, bridgeAllowed)
        }

        /** 32 bytes aleatórios em hexadecimal, novos a cada vez que o servidor sobe. */
        private fun newToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
