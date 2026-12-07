package app.trackport

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.session.MediaSession

/**
 * A notificação do player (com capa, anterior/tocar/próxima), no próprio canal e com o próprio número:
 * o aviso fixo do app ([ServiceNotification], número 1) continua sendo dos serviços de download.
 */
internal object PlayerNotification {
    const val ID = 2
    private const val CHANNEL_ID = "player"

    fun build(context: Context, info: MediaInfo?, cover: Bitmap?, token: MediaSession.Token?): Notification {
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.player_channel),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = context.getString(R.string.player_channel_description)
            setShowBadge(false)
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)

        val playing = info?.playing == true
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val style = Notification.MediaStyle().setShowActionsInCompactView(0, 1, 2)
        if (token != null) style.setMediaSession(token)
        val builder = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(info?.title?.ifEmpty { null } ?: context.getString(R.string.app_name))
            .setContentText(info?.artist?.ifEmpty { null })
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open)
            .setDeleteIntent(broadcast(context, MediaActionReceiver.ACTION_DISMISSED))
            .setOngoing(playing)
            .setShowWhen(false)
            .setStyle(style)
            .addAction(action(context, R.drawable.ic_media_previous, R.string.media_previous, MediaActionReceiver.ACTION_PREVIOUS))
        if (playing) {
            builder.addAction(action(context, R.drawable.ic_media_pause, R.string.media_pause, MediaActionReceiver.ACTION_PAUSE))
        } else {
            builder.addAction(action(context, R.drawable.ic_media_play, R.string.media_play, MediaActionReceiver.ACTION_PLAY))
        }
        builder.addAction(action(context, R.drawable.ic_media_next, R.string.media_next, MediaActionReceiver.ACTION_NEXT))
        if (cover != null) builder.setLargeIcon(cover)
        return builder.build()
    }

    private fun action(context: Context, icon: Int, title: Int, name: String) =
        Notification.Action.Builder(
            Icon.createWithResource(context, icon),
            context.getString(title),
            broadcast(context, name),
        ).build()

    /** Pedido explícito para o receptor não exportado do app. */
    private fun broadcast(context: Context, name: String): PendingIntent = PendingIntent.getBroadcast(
        context,
        0,
        Intent(name).setComponent(ComponentName(context, MediaActionReceiver::class.java)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
