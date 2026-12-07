package app.trackport

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.DigestOutputStream
import java.security.MessageDigest

/** Resposta HTTP que não é 200 nem redirecionamento. */
class HttpStatusException(val code: Int) : IOException("HTTP $code")

/**
 * GET só em https e nos hosts permitidos, com limite de tamanho e de tempo. Cada redirecionamento é
 * conferido antes de ser pedido. Não manda cookie, conta nem dado do aparelho.
 */
class SecureFetch(
    private val open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
    private val nanoTime: () -> Long = System::nanoTime,
) {
    fun fetch(url: String, hosts: Set<String>, maxBytes: Long, totalTimeoutMs: Long, sink: OutputStream) {
        val deadline = nanoTime() + totalTimeoutMs * NANOS_PER_MS
        var address = url
        repeat(MAX_REDIRECTS + 1) {
            if (!UpdateRules.isAllowed(address, hosts)) throw IOException("endereço não permitido")
            checkTime(deadline)
            val connection = open(URL(address))
            try {
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.connectTimeout = CONNECT_TIMEOUT_MS
                connection.readTimeout = READ_TIMEOUT_MS
                connection.setRequestProperty("User-Agent", USER_AGENT)
                connection.setRequestProperty("Accept", "*/*")
                // sem compressão: o tamanho anunciado é o do arquivo
                connection.setRequestProperty("Accept-Encoding", "identity")
                val code = connection.responseCode
                if (code !in REDIRECTS) {
                    if (code != HttpURLConnection.HTTP_OK) throw HttpStatusException(code)
                    copy(connection, maxBytes, deadline, sink)
                    return
                }
                address = next(address, connection.getHeaderField("Location"))
            } finally {
                connection.disconnect()
            }
        }
        throw IOException("redirecionamentos demais")
    }

    private fun next(from: String, location: String?): String {
        if (location == null) throw IOException("redirecionamento sem endereço")
        return try {
            URI(from).resolve(location).toString()
        } catch (e: IllegalArgumentException) {
            throw IOException("redirecionamento inválido", e)
        }
    }

    private fun copy(connection: HttpURLConnection, maxBytes: Long, deadline: Long, sink: OutputStream) {
        val declared = connection.contentLengthLong
        if (declared > maxBytes) throw IOException("resposta grande demais")
        connection.inputStream.use { input ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                checkTime(deadline)
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > maxBytes) throw IOException("resposta grande demais")
                sink.write(buffer, 0, read)
            }
            if (declared >= 0 && total != declared) throw IOException("download incompleto")
        }
    }

    private fun checkTime(deadline: Long) {
        if (nanoTime() - deadline > 0) throw IOException("tempo esgotado")
    }

    companion object {
        const val MAX_REDIRECTS = 5
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 30_000
        private const val NANOS_PER_MS = 1_000_000L
        private const val USER_AGENT = "TrackPort-Android"
        private val REDIRECTS = setOf(301, 302, 303, 307, 308)
    }
}

/** Baixa o APK de uma versão nova e só o entrega se o SHA-256 publicado junto conferir. */
class UpdateDownload(private val fetch: SecureFetch) {

    /**
     * Devolve o APK conferido, dentro de `folder`. `accept` examina o arquivo já com o hash certo.
     * Em qualquer falha, apaga apenas o arquivo temporário desta tentativa.
     */
    fun download(update: UpdateRules.Update, folder: File, accept: (File) -> Boolean): File {
        val published = ByteArrayOutputStream()
        fetch.fetch(
            update.checksumUrl, UpdateRules.DOWNLOAD_HOSTS, UpdateRules.MAX_CHECKSUM_BYTES, CHECKSUM_TIMEOUT_MS,
            published,
        )
        val expected = UpdateRules.parseChecksum(published.toString("UTF-8"), update.apkName)
            ?: throw IOException("arquivo .sha256 inválido")
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("não consegui criar a pasta da atualização")
        val temporary = File.createTempFile("update-", ".apk", folder)
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            DigestOutputStream(temporary.outputStream(), digest).use { sink ->
                fetch.fetch(update.apkUrl, UpdateRules.DOWNLOAD_HOSTS, UpdateRules.MAX_APK_BYTES, APK_TIMEOUT_MS, sink)
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != expected) throw IOException("o SHA-256 não confere")
            if (!accept(temporary)) throw IOException("o arquivo não é uma versão nova do TrackPort")
            val apk = File(folder, update.apkName)
            Files.move(temporary.toPath(), apk.toPath(), StandardCopyOption.REPLACE_EXISTING)
            return apk
        } finally {
            // depois de movido, não existe mais nada com este nome
            temporary.delete()
        }
    }

    private companion object {
        const val CHECKSUM_TIMEOUT_MS = 60_000L
        const val APK_TIMEOUT_MS = 15 * 60_000L
    }
}
