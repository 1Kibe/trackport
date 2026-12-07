import java.nio.file.Files
import java.util.Base64
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

// ---- versão ------------------------------------------------------------------------------------
// uma só para o projeto inteiro: a da seção [project] do pyproject.toml
val pyproject = rootProject.file("../pyproject.toml")

fun projectVersion(): String {
    var inProject = false
    for (line in pyproject.readLines()) {
        val text = line.trim()
        if (text.startsWith("[")) {
            inProject = text.substringBefore('#').trim() == "[project]"
        } else if (inProject) {
            val found = Regex("""^version\s*=\s*"([^"]*)"\s*(#.*)?$""").find(text)
            if (found != null) return found.groupValues[1]
        }
    }
    throw GradleException("""Falta version = "X.Y.Z" na seção [project] de $pyproject.""")
}

val appVersion = projectVersion()

// versionCode = MAJOR*10000 + MINOR*100 + PATCH: cresce junto com a versão enquanto MINOR e PATCH
// couberem em dois dígitos. O Android aceita de 1 a 2100000000.
val appVersionCode: Int = run {
    val parts = Regex("""^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$""").find(appVersion)
        ?: throw GradleException(
            "Versão \"$appVersion\" no pyproject.toml: o app Android precisa do formato " +
                "MAJOR.MINOR.PATCH, só números e sem zeros à esquerda (ex.: 1.4.2).",
        )
    val (major, minor, patch) = parts.destructured.toList().map { it.toBigInteger() }
    val limit = 99.toBigInteger()
    if (minor > limit || patch > limit) {
        throw GradleException("Versão \"$appVersion\": MINOR e PATCH vão de 0 a 99 para o versionCode.")
    }
    val code = major * 10000.toBigInteger() + minor * 100.toBigInteger() + patch
    if (code < 1.toBigInteger() || code > 2_100_000_000.toBigInteger()) {
        throw GradleException(
            "Versão \"$appVersion\" daria versionCode $code; o Android aceita de 1 a 2100000000.",
        )
    }
    code.toInt()
}

// ---- assinatura do release ---------------------------------------------------------------------
// as quatro variáveis juntas assinam; sem nenhuma, o release sai sem assinatura. As mensagens citam
// só os nomes, nunca os valores. Passo a passo em packaging/android/ASSINATURA.md
val signingNames = listOf(
    "ANDROID_KEYSTORE_B64",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
)
val signingValues = signingNames.associateWith { providers.environmentVariable(it).orNull.orEmpty() }
val signingMissing = signingValues.filterValues { it.isBlank() }.keys
if (signingMissing.isNotEmpty() && signingMissing.size < signingNames.size) {
    throw GradleException(
        "Assinatura incompleta: falta ${signingMissing.joinToString()}. Defina as quatro variáveis " +
            "(${signingNames.joinToString()}) ou nenhuma, para um release sem assinatura.",
    )
}

/** Apaga a keystore temporária quando o build termina, tendo dado certo ou não. */
abstract class KeystoreCleanup : BuildService<KeystoreCleanup.Params>, AutoCloseable {
    interface Params : BuildServiceParameters {
        val keystore: RegularFileProperty
    }

    override fun close() {
        val file = parameters.keystore.get().asFile
        // No Windows, se a assinatura falhar o AGP pode deixar o arquivo aberto; o gc solta a
        // referência pendente e a segunda tentativa apaga
        repeat(10) {
            if (!file.exists() || file.delete()) return
            System.gc()
            Thread.sleep(100)
        }
        // não deu para apagar: pelo menos não fica material de chave no disco
        runCatching { file.writeBytes(ByteArray(0)) }
        System.err.println("Aviso: não consegui apagar a keystore temporária; o conteúdo foi zerado.")
    }
}

// a keystore chega em base64 e vira um arquivo no diretório temporário do sistema, fora do
// repositório e de tudo o que o build guarda ou publica
val releaseKeystore: File? = if (signingMissing.isNotEmpty()) {
    null
} else {
    val bytes = try {
        Base64.getDecoder().decode(signingValues.getValue("ANDROID_KEYSTORE_B64").filterNot { it.isWhitespace() })
    } catch (_: IllegalArgumentException) {
        // sem a causa: a mensagem original cita um caractere do valor
        throw GradleException("ANDROID_KEYSTORE_B64 não é um base64 válido.")
    }
    // createTempFile já cria o arquivo só para o próprio usuário
    val file = Files.createTempFile("trackport-assinatura-", ".keystore").toFile()
    file.deleteOnExit()
    gradle.sharedServices.registerIfAbsent("keystoreCleanup", KeystoreCleanup::class.java) {
        parameters.keystore.set(file)
    }.get() // só serviço instanciado é fechado no fim do build
    file.writeBytes(bytes)
    file
}

android {
    namespace = "app.trackport"
    compileSdk = 36

    defaultConfig {
        // fixo: trocar o ID impede atualizar por cima da versão instalada
        applicationId = "app.trackport"
        minSdk = 30
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersion
        ndk {
            // o Chaquopy só oferece Python 3.12+ em 64 bits
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = signingValues.getValue("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = signingValues.getValue("ANDROID_KEY_ALIAS")
                keyPassword = signingValues.getValue("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            signingConfig = signingConfigs.findByName("release")
            buildConfigField("String", "LIBRARY_FOLDER", "\"TrackPort\"")
        }
        getByName("debug") {
            // a versão de depuração nunca mexe na biblioteca de verdade, só numa pasta própria de testes
            buildConfigField("String", "LIBRARY_FOLDER", "\"TrackPort-Teste\"")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    // ffmpeg e qjs vão como libXXX.so em jniLibs: só a pasta de bibliotecas nativas do app pode
    // ter executáveis (Android 10+), e eles precisam existir lá como arquivos, fora do APK
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

chaquopy {
    defaultConfig {
        version = "3.13"
        pip {
            // dependências do pyproject.toml. Não existe pydantic-core para Android: o pip fica com o
            // pydantic 1.10 (Python puro) e o FastAPI 0.125, o último que aceita essa versão
            install("yt-dlp[default]>=2025.11.12")
            install("ytmusicapi>=1.10")
            install("mutagen>=1.47")
            install("requests>=2.32")
            install("fastapi>=0.115,<0.126")
            install("uvicorn>=0.32")
            install("pydantic<2")
        }
        // a interface compilada é lida por caminho relativo ao pacote: precisa existir como arquivo
        extractPackages("trackport")
    }
    // o próprio TrackPort (src/trackport), sem cópia; a interface precisa estar compilada antes
    // (npm run build em web/ gera src/trackport/web/static)
    sourceSets {
        getByName("main") {
            srcDir("../../src")
        }
    }
}

// o aviso de licenças vai dentro do APK, em assets/THIRD-PARTY.txt
abstract class CopyNotice : DefaultTask() {
    @get:InputFile
    abstract val notice: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        notice.get().asFile.copyTo(outputDir.get().file("THIRD-PARTY.txt").asFile, overwrite = true)
    }
}

androidComponents {
    onVariants { variant ->
        val name = variant.name.replaceFirstChar { it.uppercase() }
        val copyNotice = tasks.register<CopyNotice>("copy${name}Notice") {
            notice.set(rootProject.file("../packaging/android/THIRD-PARTY.txt"))
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyNotice, CopyNotice::outputDir)
    }
}

// sem a interface compilada o APK sairia com o servidor mas sem a tela: melhor falhar aqui
val webIndex = rootProject.file("../src/trackport/web/static/index.html")
tasks.named("preBuild") {
    doFirst {
        if (!webIndex.isFile) {
            throw GradleException("Falta a interface compilada ($webIndex): rode npm run build em web/.")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.browser:browser:1.8.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    testImplementation("junit:junit:4.13.2")
    // o org.json do android.jar é só um esqueleto nos testes da JVM
    testImplementation("org.json:json:20240303")
}
