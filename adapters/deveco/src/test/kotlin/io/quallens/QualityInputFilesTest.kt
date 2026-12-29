package io.quallens

import io.quallens.service.QualityInputFiles
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path

class QualityInputFilesTest {
    @TempDir
    lateinit var project: Path

    private fun lockHash(text: String): String {
        val name = "oh-package-lock.json5"
        val file = Files.writeString(project.resolve(name), text)
        return requireNotNull(QualityInputFiles.dependencyHash(project, name, Files.size(file),
            Files.getLastModifiedTime(file).toMillis()))
    }

    @Test
    fun `equivalent OHPM serialization and local override bookkeeping keep the same dependency identity`() {
        val original = """{"lockfileVersion":3,"specifiers":{"kit@file:../kit":"kit@../kit"},
            "packages":{"kit@../kit":{"name":"kit","version":"0.8.7","resolved":"../kit","registryType":"local"}}}"""
        val regenerated = """{
          "packages": { "kit@../kit": { "version": "0.8.7", "maskedByOverrideDependencyMap": true,
            "resolved": "../kit", "name": "kit", "registryType": "local" } },
          "specifiers": {"kit@file:../kit":"kit@../kit"}, "lockfileVersion": 3
        }"""
        assertEquals(lockHash(original), lockHash(regenerated))
    }

    @Test
    fun `changes to versions source integrity and transitive edges cannot reuse the lock identity`() {
        val original = """{"lockfileVersion":3,"specifiers":{"kit@^1":"kit@1.0.0"},
            "packages":{"kit@1.0.0":{"name":"kit","version":"1.0.0","registryType":"ohpm",
            "resolved":"kit-v1.tgz","integrity":"sha512-example","dependencies":{"leaf":"^1"}}}}"""
        val before = lockHash(original)
        for ((old, changed) in listOf("\"version\":\"1.0.0\"" to "\"version\":\"1.0.1\"",
            "kit-v1.tgz" to "kit-v2.tgz", "sha512-example" to "sha512-other", "\"leaf\":\"^1\"" to "\"leaf\":\"^2\"")) {
            assertNotEquals(before, lockHash(original.replace(old, changed)), changed)
        }
    }
}
