// 根 Gradle 配置：只声明插件版本，不应用
// 注意：AGP 9.x 内置 Kotlin 支持（built-in Kotlin），不再需要 kotlin-android 插件
plugins {
    id("com.android.application") version "9.5.3" apply false
}
