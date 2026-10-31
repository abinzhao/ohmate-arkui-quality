import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins { kotlin("jvm") version "2.2.0" }
version = "0.1.0"
group = "io.ohmate"
repositories { mavenCentral() }
val devecoHome = providers.environmentVariable("DEVECO_HOME").orElse("/Applications/DevEco-Studio.app/Contents")
val sdk = fileTree("${devecoHome.get()}/lib") { include("*.jar") }
dependencies {
    compileOnly(sdk)
    testImplementation(kotlin("test"))
    testImplementation("junit:junit:4.13.2")
    testImplementation(sdk)
}
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_21) }
}
java {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
}
val bundleCore = tasks.register<Exec>("bundleCore") {
    inputs.files(fileTree("../../packages") { include("**/src/**") }, file("../../scripts/build.mjs"), file("../../scripts/build-kit.mjs"), file("../../scripts/build-knowledge.mjs"),
        fileTree("../../../.trae/skills") { include("**/*.md"); exclude("**/node_modules/**") },
        file("../../scripts/restore.mjs"), file("../../package.json"),
        fileTree("../../packages/OHMateDebugKit") {
            include("**/*.json5", "**/hvigorfile.ts", "**/Index.ets")
            exclude("**/build/**", "**/.hvigor/**", "**/oh_modules/**", "**/.ohmate/**", "**/.idea/**")
        })
    outputs.dir("../../build/node")
    workingDir("../..")
    commandLine("${devecoHome.get()}/tools/node/bin/node", "scripts/build.mjs")
}
tasks.processResources {
    dependsOn(bundleCore)
    from("../../build/node") { into("core") }
}
tasks.jar {
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
}
tasks.test {
    // Swing tests use the same native JNA library as the SDK; full windows are covered by the host harness.
    systemProperty("java.awt.headless", "true")
    val jna = file("${devecoHome.get()}/lib/jna/${System.getProperty("os.arch")}")
    if (jna.isDirectory) systemProperty("jna.boot.library.path", jna.absolutePath)
    jvmArgs("--add-opens=java.desktop/javax.swing=ALL-UNNAMED")
}
tasks.register<Zip>("pluginZip") {
    dependsOn(tasks.jar)
    archiveFileName.set("ohmate-deveco-plugin-${project.version}.zip")
    destinationDirectory.set(layout.buildDirectory.dir("distributions"))
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
    into("ohmate/lib") { from(tasks.jar) }
    into("ohmate/core") { from("../../build/node") }
    into("ohmate") { from("../../LICENSE") }
}
// 宿主验收源码独立编译与安装，不成为发行 ZIP 的依赖或内容。
val hostVerification = sourceSets.create("hostVerification")
kotlin.sourceSets.getByName("hostVerification").kotlin.srcDir("../../scripts/host-verification")
dependencies {
    add(hostVerification.compileOnlyConfigurationName, sdk)
    add(hostVerification.compileOnlyConfigurationName, sourceSets.main.get().output)
}
tasks.register<Jar>("hostVerificationJar") {
    dependsOn(tasks.named(hostVerification.classesTaskName))
    from(hostVerification.output)
    into("META-INF") { from("../../scripts/host-verification/plugin.xml") }
    archiveFileName.set("ohmate-host-verification.jar")
}
