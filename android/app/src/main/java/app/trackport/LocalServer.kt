package app.trackport

import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL

/** Pedidos do próprio app ao servidor local. O token vai só no cabeçalho, nunca na URL. */
object LocalServer {
    private const val TIMEOUT_MS = 5_000
    private const val POLL_MS = 200L

    /**
     * Pede a interface ao servidor e confere se a resposta impede quadros de outra origem. Sem essa
     * garantia (ou sem resposta), a ponte JavaScript não é ligada.
     */
    fun blocksForeignFrames(port: Int, token: String): Boolean = try {
        get(port, "/?android=1", token) { connection ->
            val policies = connection.headerFields.entries
                .filter { it.key.equals("Content-Security-Policy", ignoreCase = true) }
                .flatMap { it.value }
            connection.responseCode == HttpURLConnection.HTTP_OK && PageRules.blocksForeignFrames(policies)
        }
    } catch (e: IOException) {
        false
    }

    /** Espera /api/health responder 200 com o token; false se não responder dentro do prazo. */
    fun waitUntilReady(port: Int, token: String, timeoutMs: Long): Boolean {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        while (System.nanoTime() - deadline < 0) {
            val ready = try {
                get(port, "/api/health", token) { it.responseCode == HttpURLConnection.HTTP_OK }
            } catch (e: IOException) {
                false
            }
            if (ready) return true
            Thread.sleep(POLL_MS)
        }
        return false
    }

    /** Sem proxy (o token não pode sair do aparelho) e sem seguir redirecionamento. */
    private fun <T> get(port: Int, path: String, token: String, read: (HttpURLConnection) -> T): T {
        val connection = URL("http://127.0.0.1:$port$path").openConnection(Proxy.NO_PROXY) as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("X-TrackPort-Token", token)
            return read(connection)
        } finally {
            connection.disconnect()
        }
    }
}
