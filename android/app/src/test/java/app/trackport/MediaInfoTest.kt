package app.trackport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class MediaInfoTest {
    private fun parse(
        title: String = "\"Faixa\"",
        artist: String = "\"Artista\"",
        cover: String = "\"/api/library/cover/1f25e5ee7cbc8c43\"",
        playing: String = "true",
        position: String = "12.5",
        duration: String = "200",
    ) = MediaInfo.parse(
        """{"title":$title,"artist":$artist,"coverUrl":$cover,"playing":$playing,"position":$position,"duration":$duration}""",
    )

    @Test
    fun goodInput() {
        val info = parse()!!
        assertEquals("Faixa", info.title)
        assertEquals("Artista", info.artist)
        assertEquals("/api/library/cover/1f25e5ee7cbc8c43", info.coverPath)
        assertEquals(true, info.playing)
        assertEquals(12_500L, info.positionMs)
        assertEquals(200_000L, info.durationMs)
    }

    @Test
    fun emptyCoverIsNull() = assertNull(parse(cover = "\"\"")!!.coverPath)

    @Test
    fun coverRejections() {
        val bad = listOf(
            "http://127.0.0.1:8765/api/library/cover/abc",
            "https://evil.example/api/library/cover/abc",
            "//evil.example/api/library/cover/abc",
            "/api/library/cover/abc?x=1",
            "/api/library/cover/abc#frag",
            "/api/library/cover/../secret",
            "/api/library/cover/",
            "/api/library/cover/a/b",
            "/api/library/cover/a b",
            "/api/library/cover/abc\n",
            "/api/library/other/abc",
            "/api/library/cover/" + "a".repeat(65),
            "/api/health",
        )
        for (path in bad) assertNull(path, MediaInfo.coverPath(path))
        assertNull(MediaInfo.coverPath(null))
        assertNull(MediaInfo.coverPath(5))
        assertEquals("/api/library/cover/" + "a".repeat(64), MediaInfo.coverPath("/api/library/cover/" + "a".repeat(64)))
        assertEquals("/api/library/cover/a_b-C9", MediaInfo.coverPath("/api/library/cover/a_b-C9"))
    }

    @Test
    fun textIsCleanedAndCapped() {
        assertEquals("a b", MediaInfo.cleanText("  a\u0000 \nb\u0007  ".replace("\n", "")))
        assertEquals("ab", MediaInfo.cleanText("a\nb"))
        assertEquals(200, MediaInfo.cleanText("x".repeat(500)).length)
        // não corta um emoji ao meio
        val cut = MediaInfo.cleanText("x".repeat(199) + "\uD83C\uDFB5")
        assertEquals(199, cut.length)
        assertEquals("", MediaInfo.cleanText(null))
        assertEquals("", MediaInfo.cleanText(42))
    }

    @Test
    fun nonStringTextIsEmpty() {
        val info = parse(title = "123", artist = "null")!!
        assertEquals("", info.title)
        assertEquals("", info.artist)
    }

    @Test
    fun badNumbersBecomeZero() {
        assertEquals(0L, parse(position = "-3")!!.positionMs)
        assertEquals(0L, parse(position = "\"5\"")!!.positionMs)
        assertEquals(0L, parse(duration = "null")!!.durationMs)
        assertEquals(0L, MediaInfo.seconds(Double.NaN))
        assertEquals(0L, MediaInfo.seconds(Double.POSITIVE_INFINITY))
        assertEquals(0L, MediaInfo.seconds("1"))
    }

    @Test
    fun numbersAreCappedAt24Hours() {
        assertEquals(86_400_000L, parse(position = "1e12")!!.positionMs)
        assertEquals(86_400_000L, parse(duration = "86400")!!.durationMs)
        assertEquals(86_400_000L, parse(duration = "90000")!!.durationMs)
    }

    @Test
    fun playingMustBeBoolean() {
        assertNull(parse(playing = "\"true\""))
        assertNull(parse(playing = "1"))
        assertNull(parse(playing = "null"))
        assertNull(MediaInfo.parse("""{"title":"x"}"""))
        assertNotNull(parse(playing = "false"))
        assertEquals(false, parse(playing = "false")!!.playing)
    }

    @Test
    fun notAnObjectIsRejected() {
        assertNull(MediaInfo.parse("not json"))
        assertNull(MediaInfo.parse("[]"))
        assertNull(MediaInfo.parse(""))
    }
}
