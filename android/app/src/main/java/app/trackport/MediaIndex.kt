package app.trackport

import android.content.Context
import android.media.MediaScannerConnection
import android.util.Log

/**
 * Avisa o índice de músicas do Android (MediaStore) dos arquivos que o servidor criou, trocou ou apagou
 * na pasta Música. Sem o aviso, outro player vê a música nova como pendente (tamanho 0) e não percebe a
 * troca. O Python chama [scan] pela ponte do Chaquopy; a análise roda em segundo plano no sistema.
 */
object MediaIndex {
    private const val TAG = "TrackPort"

    @Volatile
    private var app: Context? = null

    fun attach(context: Context) {
        app = context.applicationContext
    }

    /** Caminhos absolutos; um que não existe mais sai do índice. Sem contexto, não faz nada. */
    @JvmStatic
    fun scan(paths: Array<String>) {
        val context = app ?: return
        if (paths.isEmpty()) return
        try {
            MediaScannerConnection.scanFile(context, paths, null, null)
        } catch (e: RuntimeException) {
            Log.w(TAG, "não consegui avisar o índice de músicas", e)
        }
    }
}
