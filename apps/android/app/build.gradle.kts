// Runtime Lab for Android: apps/lab's twin. A loopback server answers the runtime's files, NodeFS's routes and the
// site's requests; one WebView hosts the runtime's page (host.html), another loads the site.
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
}

android {
    namespace = "app.repogo.runtimelab"
    compileSdk = 37
    defaultConfig {
        applicationId = "app.repogo.runtimelab"
        minSdk = 30
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildTypes {
        // A release build, not debuggable (ART runs a debuggable app's code far slower: a NodeFS stat took ~2 ms), and
        // without R8 so the timings are the app's code as written. Cases arrive through the app's external files folder.
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}
