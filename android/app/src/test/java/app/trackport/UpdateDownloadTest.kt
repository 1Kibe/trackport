package app.trackport

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class UpdateDownloadTest {

    @get:Rule
    val folder = TemporaryFolder()

    private class Reply(
        val code: Int = 200,
        val body: ByteArray = ByteArray(0),
        val headers: Map<String, String> = emptyMap(),
        val declaredLength: Long = -1,
        val stream: (() -> InputStream)? = null,
    )

    private class FakeConnection(url: URL, private val reply: Reply) : HttpURLConnection(url) {
        val sent = mutableMapOf<String, String>()
        var disconnected = false
        override fun connect() = Unit
        override fun disconnect() {
            disconnected = true
        }
        override fun usingProxy() = false
        override fun setRequestProperty(key: String, value: String) {
            sent[key] = value
        }
        override fun getResponseCode() = reply.code
        override fun getHeaderField(name: String): String? = reply.headers[name]
        override fun getContentLengthLong() = reply.declaredLength
        override fun getInputStream(): InputStream = reply.stream?.invoke() ?: ByteArrayInputStream(reply.body)
    }

    /** Responde a cada endereço com o combinado; o que não foi combinado é erro no teste. */
    private class FakeWeb(private val replies: Map<String, Reply>) {
        val requested = mutableListOf<String>()
        val connections = mutableListOf<FakeConnection>()
        fun open(url: URL): HttpURLConnection {
            requested += url.toString()
            val reply = replies[url.toString()] ?: throw AssertionError("pedido inesperado: $url")
            return FakeConnection(url, reply).also { connections += it }
        }
    }

    private val start = "https://github.com/1Kibe/trackport/releases/download/v0.2.0/file"
    private val cdn = "https://release-assets.githubusercontent.com/file?sig=1"

    private fun redirect(to: String, code: Int = 302) = Reply(code, headers = mapOf("Location" to to))

    private fun fetch(web: FakeWeb, max: Long = 1000, clock: () -> Long = { 0L }): ByteArray {
        val out = ByteArrayOutputStream()
        SecureFetch(web::open, clock).fetch(start, UpdateRules.DOWNLOAD_HOSTS, max, 60_000, out)
        return out.toByteArray()
    }

    @Test
    fun followsRedirectsOnAllowedHosts() {
        val web = FakeWeb(mapOf(start to redirect(cdn), cdn to Reply(body = "dados".toByteArray())))
        assertArrayEquals("dados".toByteArray(), fetch(web))
        assertEquals(listOf(start, cdn), web.requested)
        // quem decide cada salto é o app, não a conexão
        assertTrue(web.connections.all { !it.instanceFollowRedirects && it.disconnected })
        assertTrue(web.connections.all { it.connectTimeout > 0 && it.readTimeout > 0 })
    }

    @Test
    fun resolvesARelativeRedirectOnTheSameHost() {
        val next = "https://github.com/outro"
        val web = FakeWeb(mapOf(start to redirect("/outro", 301), next to Reply(body = byteArrayOf(1))))
        assertArrayEquals(byteArrayOf(1), fetch(web))
    }

    @Test
    fun neverRequestsAForbiddenRedirectTarget() {
        val targets = listOf(
            "https://example.com/x",
            "http://github.com/x",
            "https://github.com@example.com/x",
            "//example.com/x",
            "file:///data/x",
        )
        for (target in targets) {
            val web = FakeWeb(mapOf(start to redirect(target, 307)))
            assertThrows(target, IOException::class.java) { fetch(web) }
            assertEquals(listOf(start), web.requested)
        }
    }

    @Test
    fun refusesARedirectWithoutAddressAndEndlessRedirects() {
        assertThrows(IOException::class.java) { fetch(FakeWeb(mapOf(start to Reply(302)))) }
        val loop = FakeWeb(mapOf(start to redirect(start)))
        assertThrows(IOException::class.java) { fetch(loop) }
        assertEquals(SecureFetch.MAX_REDIRECTS + 1, loop.requested.size)
    }

    @Test
    fun refusesAStartingAddressOutsideTheList() {
        val web = FakeWeb(emptyMap())
        assertThrows(IOException::class.java) {
            SecureFetch(web::open).fetch("https://example.com/", UpdateRules.DOWNLOAD_HOSTS, 10, 60_000, ByteArrayOutputStream())
        }
        assertTrue(web.requested.isEmpty())
    }

    @Test
    fun refusesErrorsAndBodiesOverTheLimit() {
        for (code in listOf(204, 304, 403, 404, 500)) {
            val e = assertThrows("$code", HttpStatusException::class.java) { fetch(FakeWeb(mapOf(start to Reply(code)))) }
            assertEquals(code, e.code) // quem procura atualização trata o 404 como "não há Release"
        }
        val declared = FakeWeb(mapOf(start to Reply(body = ByteArray(1), declaredLength = 1001)))
        assertThrows(IOException::class.java) { fetch(declared) }
        // sem tamanho anunciado, o limite vale pelo que chega
        assertThrows(IOException::class.java) { fetch(FakeWeb(mapOf(start to Reply(body = ByteArray(1001))))) }
        assertEquals(1000, fetch(FakeWeb(mapOf(start to Reply(body = ByteArray(1000))))).size)
    }

    @Test
    fun refusesABodyShorterThanAnnounced() {
        val web = FakeWeb(mapOf(start to Reply(body = ByteArray(5), declaredLength = 10)))
        assertThrows(IOException::class.java) { fetch(web) }
    }

    @Test
    fun givesUpWhenTheTotalTimeRunsOut() {
        // um servidor que pinga um byte por vez não segura o app para sempre
        var now = 0L
        val drip = {
            object : InputStream() {
                override fun read(): Int = 0
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    now += 10_000L * 1_000_000
                    return 1
                }
            }
        }
        val web = FakeWeb(mapOf(start to Reply(stream = drip)))
        assertThrows(IOException::class.java) { fetch(web, max = 1_000_000, clock = { now }) }
    }

    @Test
    fun sendsNothingPersonal() {
        val web = FakeWeb(mapOf(start to Reply(body = byteArrayOf(1))))
        fetch(web)
        val sent = web.connections.single().sent
        assertEquals(setOf("User-Agent", "Accept", "Accept-Encoding"), sent.keys)
        assertEquals("TrackPort-Android", sent["User-Agent"])
    }

    private val update = UpdateRules.select(
        UpdateRules.Release(
            "v0.2.0", draft = false, prerelease = false,
            assets = listOf(
                UpdateRules.Asset("TrackPort-0.2.0-android.apk", 3),
                UpdateRules.Asset("TrackPort-0.2.0-android.apk.sha256", 93),
            ),
        ),
        installed = "0.1.0",
    )!!

    private val apkBytes = "conteúdo do apk".toByteArray()

    private fun sha256(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun webWith(checksum: String, apk: Reply = Reply(body = apkBytes)) = FakeWeb(
        mapOf(update.checksumUrl to Reply(body = checksum.toByteArray()), update.apkUrl to apk),
    )

    private fun download(web: FakeWeb, dir: File, accept: (File) -> Boolean = { true }) =
        UpdateDownload(SecureFetch(web::open)).download(update, dir, accept)

    @Test
    fun savesTheApkOnlyAfterTheChecksumMatches() {
        val dir = File(folder.root, "updates")
        var checked: ByteArray? = null
        val apk = download(webWith("${sha256(apkBytes)}  ${update.apkName}\n"), dir) { file ->
            checked = file.readBytes()
            true
        }
        assertEquals(File(dir, update.apkName), apk)
        assertArrayEquals(apkBytes, apk.readBytes())
        assertArrayEquals(apkBytes, checked)
        assertEquals(listOf(update.apkName), dir.list()!!.toList())
    }

    @Test
    fun wrongChecksumLeavesNothingBehindAndTouchesNothingElse() {
        val dir = folder.newFolder("updates")
        val other = File(dir, "outro.txt").apply { writeText("fica") }
        var accepted = false
        assertThrows(IOException::class.java) {
            download(webWith(sha256("outra coisa".toByteArray())), dir) { accepted = true; true }
        }
        assertFalse("não confere o pacote de um arquivo com hash errado", accepted)
        assertEquals(listOf("outro.txt"), dir.list()!!.toList())
        assertEquals("fica", other.readText())
    }

    @Test
    fun aFailedAttemptKeepsAnApkFromBefore() {
        val dir = folder.newFolder("updates")
        val earlier = File(dir, update.apkName).apply { writeText("de antes") }
        val broken = Reply(
            stream = {
                object : InputStream() {
                    override fun read(): Int = throw IOException("a rede caiu")
                }
            },
        )
        assertThrows(IOException::class.java) { download(webWith(sha256(apkBytes), broken), dir) }
        assertEquals(listOf(update.apkName), dir.list()!!.toList())
        assertEquals("de antes", earlier.readText())
    }

    @Test
    fun aRejectedPackageIsDeleted() {
        val dir = folder.newFolder("updates")
        assertThrows(IOException::class.java) { download(webWith(sha256(apkBytes)), dir) { false } }
        assertTrue(dir.list()!!.isEmpty())
    }

    @Test
    fun anUnreadableChecksumStopsBeforeTheApk() {
        val web = webWith("isto não é um hash")
        assertThrows(IOException::class.java) { download(web, folder.newFolder("updates")) }
        assertEquals(listOf(update.checksumUrl), web.requested)
    }
}
