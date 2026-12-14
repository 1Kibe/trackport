package app.trackport

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Recebe os botões da notificação do player (não exportado: só o próprio app manda). Roda na thread
 * da tela e repassa o comando à interface; sem página, a notificação é velha e sai.
 */
class MediaActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val command = when (intent.action) {
            ACTION_PLAY -> MediaCommands.Command.PLAY
            ACTION_PAUSE -> MediaCommands.Command.PAUSE
            ACTION_NEXT -> MediaCommands.Command.NEXT
            ACTION_PREVIOUS -> MediaCommands.Command.PREVIOUS
            ACTION_DISMISSED -> {
                PlayerSession.dismissed()
                PlaybackController.dismissed()
                return
            }
            else -> return
        }
        PlayerSession.command(context.applicationContext, MediaCommands.script(command))
    }

    companion object {
        const val ACTION_PLAY = "app.trackport.media.PLAY"
        const val ACTION_PAUSE = "app.trackport.media.PAUSE"
        const val ACTION_NEXT = "app.trackport.media.NEXT"
        const val ACTION_PREVIOUS = "app.trackport.media.PREVIOUS"
        const val ACTION_DISMISSED = "app.trackport.media.DISMISSED"
    }
}
