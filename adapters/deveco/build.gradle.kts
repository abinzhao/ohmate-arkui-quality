import org.gradle.api.tasks.testing.Test
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins { kotlin("jvm") version "2.2.0" }
version = "0.8.9-rc.1"
group = "io.quallens"
repositories { mavenCentral() }
val devecoHome = providers.environmentVariable("DEVECO_HOME").orElse("/Applications/DevEco-Studio.app/Contents")
val sdk = fileTree("${devecoHome.get()}/lib") { include("*.jar") }
dependencies {
    compileOnly(sdk)
    testImplementation(kotlin("stdlib"))
    testImplementation(files("${devecoHome.get()}/lib/intellij.libraries.gson.jar"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher:1.11.4")
}
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_21) }
}
java {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
}
// 纯逻辑单测：不依赖 IDE 运行时，覆盖命令解析与修复编辑等安全边界。
tasks.named<Test>("test") { useJUnitPlatform() }
tasks.register("unitTest") { group = "verification"; dependsOn(tasks.named("test")) }
val validation = sourceSets.create("validation") {
    java.setSrcDirs(listOf("../../packages/QualLensDebugKit/validation/ide"))
    compileClasspath += sourceSets.main.get().output.classesDirs + sdk
    runtimeClasspath += output + compileClasspath
}
tasks.register<JavaExec>("validateConversation") {
    dependsOn(tasks.named(validation.classesTaskName))
    classpath = validation.runtimeClasspath
    mainClass.set("ConversationCheck")
}
tasks.register<JavaExec>("validateModelMigration") {
    dependsOn(tasks.named(validation.classesTaskName))
    classpath = validation.runtimeClasspath
    mainClass.set("ModelMigrationCheck")
}
tasks.register<JavaExec>("validateNodeBootstrap") {
    dependsOn(tasks.named(validation.classesTaskName), tasks.processResources)
    classpath = validation.runtimeClasspath + sourceSets.main.get().output
    mainClass.set("NodeBootstrapCheck")
}
tasks.register<JavaExec>("validateBridgeConfig") {
    dependsOn(tasks.named(validation.classesTaskName), tasks.processResources)
    classpath = validation.runtimeClasspath + sourceSets.main.get().output
    mainClass.set("BridgeConfigCheck")
    args(file("../../packages/QualLensDebugKit/validation/bridge-v21-cases.json").absolutePath)
    environment("QUALLENS_VALIDATION_NODE", providers.environmentVariable("QUALLENS_VALIDATION_NODE")
        .orElse("${devecoHome.get()}/tools/node/bin/node").get())
    environment("QUALLENS_VALIDATION_BRIDGE", providers.environmentVariable("QUALLENS_VALIDATION_BRIDGE")
        .orElse(file("../../build/node/bridge.mjs").absolutePath).get())
}
tasks.register<JavaExec>("validateSessionInteraction") {
    dependsOn(tasks.named(validation.classesTaskName))
    classpath = validation.runtimeClasspath
    mainClass.set("SessionInteractionCheck")
}
tasks.register<JavaExec>("validateQuickFix") {
    dependsOn(tasks.named(validation.classesTaskName), tasks.named("classes"))
    classpath = validation.runtimeClasspath + sourceSets.main.get().output
    mainClass.set("QuickFixCheck")
}
tasks.register<JavaExec>("validateNativeComponents") {
    dependsOn(tasks.named(validation.classesTaskName))
    classpath = validation.runtimeClasspath + files("src/main/resources")
    mainClass.set("NativeComponentsCheck")
    systemProperty("java.awt.headless", "false")
    jvmArgs(Regex("\"(--add-opens=[^\"]+)\"")
        .findAll(file("${devecoHome.get()}/Resources/product-info.json").readText())
        .map { it.groupValues[1] }.distinct().toList())
    systemProperty("jna.boot.library.path", "${devecoHome.get()}/lib/jna/${System.getProperty("os.arch")}")
    systemProperty("jna.nosys", "true")
    systemProperty("jna.noclasspath", "true")
}
tasks.register<JavaExec>("validateBundleResources") {
    dependsOn(tasks.named(validation.classesTaskName), tasks.processResources)
    classpath = validation.runtimeClasspath + sourceSets.main.get().output
    mainClass.set("BundleResourcesCheck")
}
tasks.register<JavaExec>("validateRuntimeReport") {
    dependsOn(tasks.named(validation.classesTaskName), tasks.named("classes"))
    classpath = validation.runtimeClasspath + sourceSets.main.get().output
    mainClass.set("RuntimeReportCheck")
}
tasks.register<Jar>("validationHostAgent") {
    dependsOn(tasks.named(validation.classesTaskName))
    from(validation.output) { include("HostUiCheck*.class") }
    archiveFileName.set("quallens-host-validation.jar")
    manifest { attributes("Agent-Class" to "HostUiCheck", "Main-Class" to "HostUiCheck") }
}
tasks.register<Jar>("validationHostPresentation") {
    dependsOn(tasks.named(validation.classesTaskName))
    from(validation.output) { include("HostPresentationCheck*.class") }
    archiveFileName.set("quallens-host-presentation.jar")
    manifest { attributes("Agent-Class" to "HostPresentationCheck", "Main-Class" to "HostPresentationCheck") }
}
tasks.register<Jar>("validationHostEnvironment") {
    dependsOn(tasks.named(validation.classesTaskName))
    from(validation.output) { include("HostEnvironmentCheck*.class") }
    archiveFileName.set("quallens-host-environment.jar")
    manifest { attributes("Agent-Class" to "HostEnvironmentCheck", "Main-Class" to "HostEnvironmentCheck") }
}
tasks.register<Jar>("validationHostTools") {
    dependsOn(tasks.named(validation.classesTaskName))
    from(validation.output) { include("HostToolsCheck*.class") }
    archiveFileName.set("quallens-host-tools.jar")
    manifest { attributes("Agent-Class" to "HostToolsCheck", "Main-Class" to "HostToolsCheck") }
}
tasks.register<Jar>("validationHostStream") {
    dependsOn(tasks.named(validation.classesTaskName))
    from(validation.output) { include("HostStreamCheck*.class") }
    archiveFileName.set("quallens-host-stream.jar")
    manifest { attributes("Agent-Class" to "HostStreamCheck", "Main-Class" to "HostStreamCheck") }
}
val bundleCore = tasks.register<Exec>("bundleCore") {
    inputs.files(fileTree("../../packages") { include("**/src/**") }, file("../../scripts/build.mjs"), file("../../scripts/build-kit.mjs"), file("../../scripts/build-knowledge.mjs"),
        file("../../scripts/knowledge-sources.mjs"),
        file("../../scripts/build-heavy.mjs"), fileTree("../../packages/toolchain/resources/heavy") { include("**/*") },
        fileTree("../../packages/core/resources") { include("**/*.json", "**/*.gz", "**/*.md") },
        file("../../scripts/restore.mjs"), file("../../package.json"), file("../../NOTICE"), file("../../LICENSE"),
        file("../../pnpm-lock.yaml"),
        fileTree("../../packages/QualLensDebugKit") {
            include("**/*.json5", "**/hvigorfile.ts", "**/Index.ets")
            exclude("**/build/**", "**/.hvigor/**", "**/oh_modules/**", "**/.quallens/**", "**/.idea/**")
        })
    outputs.dir("../../build/node")
    workingDir("../..")
    commandLine("${devecoHome.get()}/tools/node/bin/node", "scripts/build.mjs")
}
tasks.processResources {
    dependsOn(bundleCore)
    from("../../build/node") { into("core") }
    from("../../packages/toolchain/src/node-release.json") { into("toolchains") }
}
tasks.jar {
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
}
tasks.register<Zip>("pluginZip") {
    dependsOn(tasks.jar)
    archiveFileName.set("quallens-deveco-plugin-${project.version}.zip")
    destinationDirectory.set(layout.buildDirectory.dir("distributions"))
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
    into("quallens/lib") { from(tasks.jar) }
    into("quallens") { from("../../LICENSE", "../../README.md", "../../README.en.md") }
    into("quallens/docs/user") { from("../../docs/user/ide-plugin.md") }
}
