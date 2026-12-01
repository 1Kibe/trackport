import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

android {
    namespace = "app.trackport"
    compileSdk = 36

    defaultConfig {
        // fixo: trocar o ID impede atualizar por cima da versão instalada
        applicationId = "app.trackport"
        minSdk = 30
        targetSdk = 36
        versionCode = 100
        versionName = "0.1.0"
        ndk {
            // o Chaquopy só oferece Python 3.12+ em 64 bits
            abiFilters += listOf("arm64-v8a")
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
}
