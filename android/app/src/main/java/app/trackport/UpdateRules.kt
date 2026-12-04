package app.trackport

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

/** Regras do botão "Atualizar": qual Release serve, quais arquivos e de onde baixar. */
object UpdateRules {
    private const val REPOSITORY = "1Kibe/trackport"
    private const val RELEASES = "https://github.com/$REPOSITORY/releases"
    const val LATEST_RELEASE_URL = "https://api.github.com/repos/$REPOSITORY/releases/latest"

    val API_HOSTS = setOf("api.github.com")

    // o download começa no github.com, que redireciona para um dos servidores de arquivos dele
    val DOWNLOAD_HOSTS = setOf("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")

    const val MAX_RELEASE_BYTES = 1024L * 1024
    const val MAX_CHECKSUM_BYTES = 1024L
    const val MAX_APK_BYTES = 200L * 1024 * 1024

    private const val NUMBER = "(0|[1-9][0-9]{0,3})"
    private val VERSION = Regex("v?$NUMBER\\.$NUMBER\\.$NUMBER")
    private val CHECKSUM_LINE = Regex("([0-9a-fA-F]{64})(?:[ \\t]+\\*?(\\S+))?")

    data class Version(val major: Int, val minor: Int, val patch: Int) : Comparable<Version> {
        override fun compareTo(other: Version) =
            compareValuesBy(this, other, Version::major, Version::minor, Version::patch)

        override fun toString() = "$major.$minor.$patch"
    }

    data class Asset(val name: String, val size: Long)

    data class Release(val tag: String, val draft: Boolean, val prerelease: Boolean, val assets: List<Asset>)

    /** Uma versão nova que dá para instalar. Os endereços são montados pelo app, não copiados. */
    data class Update(
        val version: String,
        val apkName: String,
        val apkUrl: String,
        val checksumUrl: String,
        val pageUrl: String,
    )

    /** "1.2.3" ou "v1.2.3"; qualquer outra coisa (inclusive sufixo de pré-lançamento) é null. */
    fun parseVersion(text: String): Version? {
        val (major, minor, patch) = VERSION.matchEntire(text)?.destructured ?: return null
        return Version(major.toInt(), minor.toInt(), patch.toInt())
    }

    /** O que o Release oferece a quem tem a versão `installed`, ou null se não há o que instalar. */
    fun select(release: Release, installed: String): Update? {
        if (release.draft || release.prerelease) return null
        val offered = parseVersion(release.tag) ?: return null
        val current = parseVersion(installed) ?: return null
        if (offered <= current) return null
        val apkName = "TrackPort-$offered-android.apk"
        val checksumName = "$apkName.sha256"
        fun has(name: String, limit: Long) = release.assets.any { it.name == name && it.size in 1..limit }
        if (!has(apkName, MAX_APK_BYTES) || !has(checksumName, MAX_CHECKSUM_BYTES)) return null
        val base = "$RELEASES/download/${release.tag}"
        return Update(
            version = offered.toString(),
            apkName = apkName,
            apkUrl = "$base/$apkName",
            checksumUrl = "$base/$checksumName",
            pageUrl = "$RELEASES/tag/${release.tag}",
        )
    }

    /** Só https, em um dos hosts da lista, na porta padrão e sem usuário no endereço. */
    fun isAllowed(url: String, hosts: Set<String>): Boolean {
        val uri = try {
            URI(url)
        } catch (e: URISyntaxException) {
            return false
        }
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        val authority = uri.rawAuthority?.lowercase(Locale.ROOT)
        return uri.scheme == "https" && host in hosts && (authority == host || authority == "$host:443")
    }

    /**
     * O conteúdo do .sha256: uma única linha com o hash, sozinho ou seguido do nome do APK (formato
     * do sha256sum). Devolve o hash em minúsculas, ou null se não for isso.
     */
    fun parseChecksum(text: String, apkName: String): String? {
        val line = text.trimEnd().lines().singleOrNull() ?: return null
        val match = CHECKSUM_LINE.matchEntire(line) ?: return null
        val name = match.groups[2]?.value
        if (name != null && name != apkName) return null
        return match.groupValues[1].lowercase(Locale.ROOT)
    }

    /** A resposta de checkUpdate() que a interface lê. Os valores só têm números, pontos e o "v". */
    /**
     * O GitHub responde 404 no último Release quando nenhum foi publicado (ou só há rascunhos e
     * pré-lançamentos): para quem procura, é o mesmo que não haver versão nova.
     */
    fun noRelease(code: Int): Boolean = code == 404

    fun checkAnswer(update: Update?): String =
        if (update == null) {
            """{"latest":null}"""
        } else {
            """{"latest":"${update.version}","url":"${update.pageUrl}"}"""
        }
}
