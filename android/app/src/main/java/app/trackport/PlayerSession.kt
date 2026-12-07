package app.trackport

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors

/**
 * A sessão de mídia do Android e a notificação do player, espelhando o que a interface relata. Os
 * botões (da notificação, da tela de bloqueio, de fones) viram comandos para a interface via
 * [dispatcher]; o som continua sendo do WebView. Só a thread da tela mexe aqui.
 */
object PlayerSession {
    private const val COVER_MAX_PX = 512
    private const val CACHE_SIZE = 8

    private val main = Handler(Looper.getMainLooper())
    private val loader = Executors.newSingleThreadExecutor { Thread(it, "trackport-cover") }
    private val cache = object : LinkedHashMap<String, Bitmap>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>) = size > CACHE_SIZE
    }

    private var session: MediaSession? = null
    private var appContext: Context? = null

    /** Executa um script na interface; a tela liga quando a página é a do app e desliga ao perdê-la. */
    var dispatcher: ((String) -> Unit)? = null

    /** Baixa os bytes de uma capa do servidor local (roda fora da thread da tela); a tela o liga. */
    var coverLoader: ((String) -> ByteArray?)? = null

    var info: MediaInfo? = null
        private set
    var cover: Bitmap? = null
        private set
    private var coverFor: String? = null
    private var coverLoading: String? = null
    // a notificação está na tela (e não foi dispensada): enquanto estiver, ela acompanha o relato
    private var shown = false
    private var lastTrack: Triple<String, String, Long>? = null

    val token: MediaSession.Token? get() = session?.sessionToken

    fun update(context: Context, next: MediaInfo) {
        val app = context.applicationContext
        appContext = app
        val s = session ?: create(app)
        info = next
        loadCover(next.coverPath)

        val track = Triple(next.title, next.artist, next.durationMs)
        if (track != lastTrack || cover !== lastCover) {
            lastTrack = track
            lastCover = cover
            s.setMetadata(
                MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, next.title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, next.artist)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, next.durationMs)
                    .apply { cover?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
                    .build(),
            )
        }
        s.setPlaybackState(
            PlaybackState.Builder()
                .setActions(ACTIONS)
                .setState(
                    if (next.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                    next.positionMs,
                    if (next.playing) 1f else 0f,
                )
                .build(),
        )
        // tocando, a notificação aparece mesmo se o serviço foi recusado; parado, só atualiza a que já existe
        if (next.playing || shown) refreshNotification(app)
    }

    private var lastCover: Bitmap? = null

    /** A notificação foi dispensada pelo usuário. */
    fun dismissed() {
        shown = false
    }

    /** Tira tudo: a página sumiu e nada toca mais. */
    fun release() {
        session?.let {
            it.isActive = false
            it.release()
        }
        session = null
        appContext?.getSystemService(NotificationManager::class.java)?.cancel(PlayerNotification.ID)
        shown = false
        info = null
        cover = null
        coverFor = null
        coverLoading = null
        lastTrack = null
        lastCover = null
        cache.clear()
    }

    /** A notificação atual, para o serviço pôr em primeiro plano. */
    fun notification(context: Context): android.app.Notification {
        shown = true
        return PlayerNotification.build(context, info, cover, token)
    }

    /** Um botão da notificação: sem página para receber, a notificação é velha e sai. */
    fun command(context: Context, script: String) {
        val send = dispatcher
        if (send == null) {
            context.getSystemService(NotificationManager::class.java).cancel(PlayerNotification.ID)
            shown = false
        } else {
            send(script)
        }
    }

    private fun refreshNotification(context: Context) {
        shown = true
        context.getSystemService(NotificationManager::class.java)
            .notify(PlayerNotification.ID, PlayerNotification.build(context, info, cover, token))
    }

    private fun create(app: Context): MediaSession {
        val s = MediaSession(app, "TrackPort")
        s.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = send(MediaCommands.script(MediaCommands.Command.PLAY))
            override fun onPause() = send(MediaCommands.script(MediaCommands.Command.PAUSE))
            override fun onStop() = send(MediaCommands.script(MediaCommands.Command.PAUSE))
            override fun onSkipToNext() = send(MediaCommands.script(MediaCommands.Command.NEXT))
            override fun onSkipToPrevious() = send(MediaCommands.script(MediaCommands.Command.PREVIOUS))
            override fun onSeekTo(pos: Long) = send(MediaCommands.seek(pos / 1000))
        })
        s.setSessionActivity(
            PendingIntent.getActivity(
                app,
                0,
                Intent(app, MainActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ),
        )
        s.isActive = true
        session = s
        return s
    }

    private fun send(script: String) {
        dispatcher?.invoke(script)
    }

    private fun loadCover(path: String?) {
        if (path == coverFor && (path == null || cover != null)) return
        if (path != coverFor) {
            coverFor = path
            cover = null
        }
        if (path == null) return
        cache[path]?.let {
            cover = it
            return
        }
        if (coverLoading == path) return
        val fetch = coverLoader ?: return
        coverLoading = path
        loader.execute {
            val bitmap = try {
                fetch(path)?.let(::decode)
            } catch (e: RuntimeException) {
                null
            }
            main.post {
                if (coverLoading == path) coverLoading = null
                if (bitmap == null || session == null) return@post
                cache[path] = bitmap
                if (coverFor == path) {
                    cover = bitmap
                    // reaplica metadados e notificação com a capa que chegou
                    val current = info
                    val app = appContext
                    if (current != null && app != null) update(app, current)
                }
            }
        }
    }

    /** Decodifica reduzindo (inSampleSize) para a imagem caber em [COVER_MAX_PX]; null se não for imagem. */
    private fun decode(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > COVER_MAX_PX || bounds.outHeight / sample > COVER_MAX_PX) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    }

    private const val ACTIONS = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or
        PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or
        PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP
}
