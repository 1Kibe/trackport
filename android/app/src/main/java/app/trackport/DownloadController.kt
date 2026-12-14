package app.trackport

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Liga o [TrackPortService] (dataSync, com o aviso fixo na barra) só enquanto o servidor relata
 * download em andamento. Antes ele subia a cada abertura do app: o aviso "Pronto para baixar e tocar"
 * aparecia mesmo sem nada baixando, e o tempo parado gastava o limite diário do dataSync (Android 15).
 *
 * A regra é a mesma do player ([PlaybackPolicy]): sobe no primeiro relato de download e só para
 * depois de uma espera sem download, para o aviso não piscar entre uma playlist e outra.
 * O Python relata de uma thread dele; o resto roda na thread da tela.
 */
object DownloadController {
    private const val TAG = "TrackPort"
    private const val GRACE_MS = 10_000L

    private val policy = PlaybackPolicy()
    private val main = Handler(Looper.getMainLooper())
    private val graceEnded = Runnable { run(policy.graceElapsed()) }

    @Volatile
    private var app: Context? = null

    // o último relato do servidor; só a thread da tela mexe
    private var busy = false

    fun attach(context: Context) {
        app = context.applicationContext
    }

    /** O serviço ainda é desejado (há download e ninguém mandou parar). */
    val wanted: Boolean get() = policy.requested

    /** O Python avisa, a cada mudança, se há download em andamento (trackport.android.watch_downloads). */
    @JvmStatic
    fun report(busy: Boolean) {
        main.post { onReport(busy) }
    }

    private fun onReport(value: Boolean) {
        busy = value
        if (value) main.removeCallbacks(graceEnded)
        run(policy.report(value))
    }

    /**
     * A tela voltou para a frente: se há download sem o serviço (o Android recusou subir com o app no
     * fundo, ou acabou o limite diário do dataSync), tenta de novo.
     */
    fun retry() {
        if (busy && !policy.requested) run(policy.report(true))
    }

    /** O Android recusou o primeiro plano. */
    fun refused() = policy.startRefused()

    /** O serviço acabou sem que este controle mandasse (fim do limite diário, sistema). */
    fun ended() {
        main.removeCallbacks(graceEnded)
        policy.serviceEnded()
    }

    private fun run(action: PlaybackPolicy.Action) {
        when (action) {
            PlaybackPolicy.Action.NONE -> Unit
            PlaybackPolicy.Action.SCHEDULE_STOP -> main.postDelayed(graceEnded, GRACE_MS)
            PlaybackPolicy.Action.START -> start()
            // sem serviço no ar ainda, o onStartCommand vê que não é mais desejado e para sozinho
            PlaybackPolicy.Action.STOP -> TrackPortService.stop()
        }
    }

    private fun start() {
        val context = app
        if (context == null) {
            policy.startRefused()
            return
        }
        try {
            ContextCompat.startForegroundService(context, Intent(context, TrackPortService::class.java))
        } catch (e: RuntimeException) {
            // com o app no fundo o Android recusa; tenta de novo quando a tela voltar (retry)
            Log.w(TAG, "serviço de download recusado", e)
            policy.startRefused()
        }
    }
}
