package app.trackport

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageRulesTest {

    // o mesmo valor que o servidor manda hoje (CSP em src/trackport/web/app.py)
    private val serverPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: https:; font-src 'self'; connect-src 'self'; " +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

    @Test
    fun homePageIsTheRootOfThisServer() {
        assertTrue(PageRules.isHomePage("http://127.0.0.1:5000/", 5000))
        assertTrue(PageRules.isHomePage("http://127.0.0.1:5000/?android=1", 5000))
        assertTrue(PageRules.isHomePage("http://127.0.0.1:5000/?android=1#/biblioteca", 5000))
        assertTrue(PageRules.isHomePage("http://127.0.0.1:5000/?android=1&v=0.3.4#/biblioteca", 5000))
    }

    @Test
    fun otherPagesAreNotTheHomePage() {
        val others = listOf(
            null,
            "",
            "about:blank",
            "data:text/html,<p>x</p>",
            "https://127.0.0.1:5000/",
            "http://127.0.0.1:5001/",
            "http://127.0.0.1/",
            "http://localhost:5000/",
            "http://127.0.0.1.example.com:5000/",
            "http://127.0.0.1:5000@example.com/",
            "http://user@127.0.0.1:5000/",
            "http://127.0.0.1:5000",
            "http://127.0.0.1:5000/api/health",
            "http://127.0.0.1:5000/assets/x.html",
            "http://127.0.0.1:5000/%2e%2e/",
            "http://127.0.0.1:5000/ com espaço",
        )
        for (url in others) assertFalse("aceitou $url", PageRules.isHomePage(url, 5000))
    }

    @Test
    fun serverPolicyBlocksForeignFrames() {
        assertTrue(PageRules.blocksForeignFrames(listOf(serverPolicy)))
    }

    @Test
    fun frameDirectiveFallsBackInOrder() {
        assertTrue(PageRules.blocksForeignFrames(listOf("default-src 'none'")))
        assertTrue(PageRules.blocksForeignFrames(listOf("default-src https:; frame-src 'none'")))
        assertTrue(PageRules.blocksForeignFrames(listOf("default-src https:; child-src 'self'")))
        assertTrue(PageRules.blocksForeignFrames(listOf("FRAME-SRC 'SELF'")))
        // lista vazia de origens vale como 'none'
        assertTrue(PageRules.blocksForeignFrames(listOf("frame-src")))
    }

    @Test
    fun loosePoliciesDoNotCount() {
        val loose = listOf(
            "",
            "img-src 'self'",
            "frame-ancestors 'none'",
            "default-src *",
            "default-src 'self' https:",
            "default-src 'self'; frame-src https://www.youtube.com",
            "default-src 'self'; child-src data:",
            "frame-src 'self' blob:",
            // vale a primeira ocorrência da diretiva
            "frame-src *; frame-src 'none'",
        )
        for (policy in loose) {
            assertFalse("aceitou $policy", PageRules.blocksForeignFrames(listOf(policy)))
        }
        assertFalse(PageRules.blocksForeignFrames(emptyList()))
    }

    @Test
    fun oneStrictPolicyAmongManyIsEnough() {
        // o navegador aplica todas as políticas juntas: a mais restrita vale
        assertTrue(PageRules.blocksForeignFrames(listOf("img-src *", "frame-src 'none'")))
        assertTrue(PageRules.blocksForeignFrames(listOf("img-src *, frame-src 'self'")))
    }
}
