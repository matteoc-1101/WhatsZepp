plugins {
    id("com.android.application") version "8.5.2"
    id("org.jetbrains.kotlin.android") version "1.9.24"
}

android {
    namespace = "org.whatszepp.companion"
    compileSdk = 34

    defaultConfig {
        applicationId = "org.whatszepp.companion"
        minSdk = 26
        targetSdk = 34
        versionCode = 16
        versionName = "0.9 Beta"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/engine"))
}

tasks.named("preBuild") {
    doFirst {
        check(layout.buildDirectory.file("generated/engine/engine.js").get().asFile.isFile) {
            "Generate the pinned local WASM engine with prepare-engine.ps1 before building."
        }
    }
}

dependencies {
    implementation("org.nanohttpd:nanohttpd:2.3.1")
    implementation("com.google.code.gson:gson:2.11.0")
}

