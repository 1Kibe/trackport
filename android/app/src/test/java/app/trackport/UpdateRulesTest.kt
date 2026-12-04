package app.trackport

import app.trackport.UpdateRules.Asset
import app.trackport.UpdateRules.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {

    private val apk = "TrackPort-0.2.0-android.apk"
    private val sum = "TrackPort-0.2.0-android.apk.sha256"

    private fun release(
        tag: String = "v0.2.0",
        draft: Boolean = false,
        prerelease: Boolean = false,
        assets: List<Asset> = listOf(Asset(apk, 40_000_000), Asset(sum, 93)),
    ) = Release(tag, draft, prerelease, assets)

    @Test
    fun onlyA404MeansThereIsNoReleaseYet() {
        assertTrue(UpdateRules.noRelease(404))
        for (code in listOf(403, 429, 500, 503)) assertFalse("$code", UpdateRules.noRelease(code))
        assertEquals("""{"latest":null}""", UpdateRules.checkAnswer(null))
    }

    @Test
    fun readsPlainVersionsWithOrWithoutTheV() {
        assertEquals("1.2.3", UpdateRules.parseVersion("1.2.3").toString())
        assertEquals("1.2.3", UpdateRules.parseVersion("v1.2.3").toString())
        assertEquals("0.0.0", UpdateRules.parseVersion("0.0.0").toString())
    }

    @Test
    fun refusesAnythingThatIsNotThreeNumbers() {
        val bad = listOf(
            "", "v", "1.2", "1.2.3.4", "1.2.3-beta", "1.2.3rc1", "01.2.3", "1.02.3", "V1.2.3", "vv1.2.3",
            " 1.2.3", "1.2.3 ", "1.2.3\n", "10000.0.0", "-1.0.0", "1.2.x", "1.2.3/../..", "١.٢.٣",
        )
        for (text in bad) assertNull("aceitou '$text'", UpdateRules.parseVersion(text))
    }

    @Test
    fun comparesNumbersNotText() {
        fun v(text: String) = UpdateRules.parseVersion(text)!!
        assertTrue(v("0.10.0") > v("0.9.0"))
        assertTrue(v("1.0.0") > v("0.99.99"))
        assertTrue(v("0.1.10") > v("0.1.9"))
        assertTrue(v("0.2.0") > v("0.1.0"))
        assertEquals(0, v("v2.0.1").compareTo(v("2.0.1")))
    }

    @Test
    fun offersANewerReleaseWithBothFiles() {
        val update = UpdateRules.select(release(), installed = "0.1.0")
        assertNotNull(update)
        assertEquals("0.2.0", update!!.version)
        assertEquals(apk, update.apkName)
        // os endereços são montados aqui: nada que venha da resposta é usado como URL
        val base = "https://github.com/1Kibe/trackport/releases/download/v0.2.0/"
        assertEquals(base + apk, update.apkUrl)
        assertEquals(base + sum, update.checksumUrl)
        assertEquals("https://github.com/1Kibe/trackport/releases/tag/v0.2.0", update.pageUrl)
    }

    @Test
    fun tagWithoutTheVKeepsTheTagInTheAddress() {
        val update = UpdateRules.select(release(tag = "0.2.0"), installed = "0.1.0")!!
        assertEquals("https://github.com/1Kibe/trackport/releases/download/0.2.0/$apk", update.apkUrl)
    }

    @Test
    fun ignoresSameOrOlderVersions() {
        assertNull(UpdateRules.select(release(), installed = "0.2.0"))
        assertNull(UpdateRules.select(release(), installed = "0.3.0"))
        assertNull(UpdateRules.select(release(), installed = "1.0.0"))
        assertNull(UpdateRules.select(release(), installed = "desconhecida"))
    }

    @Test
    fun ignoresDraftsPrereleasesAndOddTags() {
        assertNull(UpdateRules.select(release(draft = true), "0.1.0"))
        assertNull(UpdateRules.select(release(prerelease = true), "0.1.0"))
        assertNull(UpdateRules.select(release(tag = "v0.2.0-beta"), "0.1.0"))
        assertNull(UpdateRules.select(release(tag = "android-0.2.0"), "0.1.0"))
    }

    @Test
    fun requiresTheExactFileNames() {
        val wrong = listOf(
            listOf(Asset(apk, 10)),
            listOf(Asset(sum, 10)),
            listOf(Asset("trackport-0.2.0-android.apk", 10), Asset(sum, 10)),
            listOf(Asset("TrackPort-0.2.1-android.apk", 10), Asset(sum, 10)),
            listOf(Asset("TrackPort-0.2.0.apk", 10), Asset(sum, 10)),
            listOf(Asset(apk, 10), Asset("SHA256SUMS.txt", 10)),
            listOf(Asset(apk, 10), Asset("TrackPort-0.2.0-android.sha256", 10)),
            emptyList(),
        )
        for (assets in wrong) assertNull("aceitou $assets", UpdateRules.select(release(assets = assets), "0.1.0"))
        // o instalador do Windows no mesmo Release não atrapalha
        val mixed = listOf(Asset("TrackPort-0.2.0-setup.exe", 90_000_000), Asset(apk, 10), Asset(sum, 10))
        assertNotNull(UpdateRules.select(release(assets = mixed), "0.1.0"))
    }

    @Test
    fun refusesEmptyOrHugeFiles() {
        fun with(apkSize: Long, sumSize: Long) =
            UpdateRules.select(release(assets = listOf(Asset(apk, apkSize), Asset(sum, sumSize))), "0.1.0")
        assertNull(with(0, 93))
        assertNull(with(UpdateRules.MAX_APK_BYTES + 1, 93))
        assertNull(with(10, 0))
        assertNull(with(10, UpdateRules.MAX_CHECKSUM_BYTES + 1))
        assertNotNull(with(UpdateRules.MAX_APK_BYTES, UpdateRules.MAX_CHECKSUM_BYTES))
    }

    @Test
    fun readsTheChecksumFile() {
        val hex = "a1".repeat(32)
        assertEquals(hex, UpdateRules.parseChecksum(hex, apk))
        assertEquals(hex, UpdateRules.parseChecksum("$hex\n", apk))
        assertEquals(hex, UpdateRules.parseChecksum("$hex  $apk\n", apk))
        assertEquals(hex, UpdateRules.parseChecksum("$hex *$apk\r\n", apk))
        assertEquals(hex, UpdateRules.parseChecksum("${hex.uppercase()}  $apk", apk))
    }

    @Test
    fun refusesAChecksumFileThatIsNotForThisApk() {
        val hex = "a1".repeat(32)
        val bad = listOf(
            "",
            "abc",
            hex.dropLast(1),
            hex + "0",
            "g".repeat(64),
            "$hex  outro.apk",
            "$hex  ../$apk",
            "$hex  $apk extra",
            "$hex  outro.apk\n$hex  $apk",
            "SHA256 ($apk) = $hex",
        )
        for (text in bad) assertNull("aceitou '$text'", UpdateRules.parseChecksum(text, apk))
    }

    @Test
    fun onlyHttpsOnTheExpectedHosts() {
        fun download(url: String) = UpdateRules.isAllowed(url, UpdateRules.DOWNLOAD_HOSTS)
        assertTrue(download("https://github.com/1Kibe/trackport/releases/download/v1/x.apk"))
        assertTrue(download("https://objects.githubusercontent.com/a?X-Amz-Signature=1"))
        assertTrue(download("https://release-assets.githubusercontent.com/a?sig=1"))
        assertTrue(download("https://github.com:443/a"))
        val bad = listOf(
            "http://github.com/a",
            "https://github.com.example.com/a",
            "https://evilgithub.com/a",
            "https://raw.githubusercontent.com/a",
            "https://githubusercontent.com/a",
            "https://github.com@example.com/a",
            "https://user:pw@github.com/a",
            "https://github.com:8443/a",
            "https://127.0.0.1/a",
            "file:///sdcard/x.apk",
            "content://app/x",
            "//github.com/a",
            "/a",
            "https:/github.com/a",
            "https://github.com\\@example.com/",
            "não é url",
        )
        for (url in bad) assertFalse("aceitou $url", download(url))
        assertTrue(UpdateRules.isAllowed(UpdateRules.LATEST_RELEASE_URL, UpdateRules.API_HOSTS))
        assertFalse(UpdateRules.isAllowed("https://github.com/a", UpdateRules.API_HOSTS))
    }

    @Test
    fun answersTheInterfaceInTheFormatItReads() {
        assertEquals("""{"latest":null}""", UpdateRules.checkAnswer(null))
        assertEquals(
            """{"latest":"0.2.0","url":"https://github.com/1Kibe/trackport/releases/tag/v0.2.0"}""",
            UpdateRules.checkAnswer(UpdateRules.select(release(), "0.1.0")),
        )
    }
}
