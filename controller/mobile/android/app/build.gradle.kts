// app 模块：单 Activity + OkHttp WebSocket + SensorManager
plugins {
    id("com.android.application")
}

android {
    namespace = "com.tideharbor.controller"
    compileSdk = 37          // OkHttp 5.5.1 (okhttp-android) 要求依赖方 compileSdk ≥ 37

    defaultConfig {
        applicationId = "com.tideharbor.controller"
        minSdk = 26          // Android 8.0+：传感器帧率 API / 现代 WebSocket 均可用
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// AGP 9 内置 Kotlin：用 kotlin { compilerOptions { } } 配置（kotlinOptions 已移除）
kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("com.google.android.material:material:1.14.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
}
