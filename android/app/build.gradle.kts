plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.personal.scream"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.personal.scream"
        minSdk = 24
        targetSdk = 34 // 35 forces edge-to-edge on Android 15: the page would slide under the status bar
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt() // each build counts as newer, so it installs as an update
        versionName = "1.0"
    }
    // One fixed key (the standard debug key, password "android", not a secret) so every new APK installs over
    // the old one: a different key forces an uninstall, which wipes the watch history kept in the app.
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    // torrent streaming (TorrentStream.java): libtorrent, with its native library for 64- and 32-bit ARM phones
    implementation("org.libtorrent4j:libtorrent4j:2.1.0-39")
    implementation("org.libtorrent4j:libtorrent4j-android-arm64:2.1.0-39")
    implementation("org.libtorrent4j:libtorrent4j-android-arm:2.1.0-39")
}
