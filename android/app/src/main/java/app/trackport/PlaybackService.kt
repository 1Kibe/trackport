package app.trackport

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference

/**
 * Serviço em primeiro plano só do tipo mediaPlayback, no ar enquanto a interface relata que está
 * tocando. É separado do serviço de download (dataSync, com limite de horas por dia no Android 15):
 * o fim do limite do download encerra aquele serviço e este continua.
 *
 * Não cria notificação de player nem sessão de mídia: mostra o mesmo aviso fixo do app.
 */
class PlaybackService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = WeakReference(this)
        // quem chamou startForegroundService() tem poucos segundos para chamar startForeground(): isso
        // vem antes de qualquer decisão de parar
        try {
            startForeground(
                ServiceNotification.ID,
                ServiceNotification.build(this),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } catch (e: RuntimeException) {
            Log.w(TAG, "primeiro plano de reprodução recusado", e)
            PlaybackController.refused()
            stopSelf()
            return START_NOT_STICKY
        }
        // a página sumiu antes de o serviço subir
        if (!PlaybackController.wanted) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (running?.get() === this) running = null
        PlaybackController.ended()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "TrackPort"

        // o serviço no ar, sem segurá-lo na memória; só a thread da tela mexe aqui
        private var running: WeakReference<PlaybackService>? = null

        /** Pede ao serviço no ar (se já houver um) que pare. */
        fun stop() {
            running?.get()?.stopSelf()
        }
    }
}

/**
 * Liga a interface ao [PlaybackService] segundo a [PlaybackPolicy]. Tudo roda na thread da tela.
 */
object PlaybackController {
    private const val TAG = "TrackPort"
    private const val GRACE_MS = 10_000L

    private val policy = PlaybackPolicy()
    private val main = Handler(Looper.getMainLooper())
    private val graceEnded = Runnable { run(policy.graceElapsed(), null) }

    /** O serviço ainda é desejado (a página não sumiu). */
    val wanted: Boolean get() = policy.requested

    /** A interface relatou se está tocando. */
    fun report(context: Context, playing: Boolean) {
        if (playing) main.removeCallbacks(graceEnded)
        run(policy.report(playing), context.applicationContext)
    }

    /** A página do WebView sumiu: nada toca mais. */
    fun interfaceGone() {
        main.removeCallbacks(graceEnded)
        run(policy.interfaceGone(), null)
    }

    fun refused() = policy.startRefused()

    fun ended() {
        main.removeCallbacks(graceEnded)
        policy.serviceEnded()
    }

    /** `context` só é preciso para START, que sempre nasce de um relato da interface. */
    private fun run(action: PlaybackPolicy.Action, context: Context?) {
        when (action) {
            PlaybackPolicy.Action.NONE -> Unit
            PlaybackPolicy.Action.SCHEDULE_STOP -> main.postDelayed(graceEnded, GRACE_MS)
            PlaybackPolicy.Action.START -> if (context != null) start(context)
            // sem serviço no ar ainda, o onStartCommand vê que não é mais desejado e para sozinho
            PlaybackPolicy.Action.STOP -> PlaybackService.stop()
        }
    }

    private fun start(context: Context) {
        try {
            ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java))
        } catch (e: RuntimeException) {
            // o Android recusa criar o serviço com o app em segundo plano; o download segue protegido
            Log.w(TAG, "serviço de reprodução recusado", e)
            policy.startRefused()
        }
    }
}
