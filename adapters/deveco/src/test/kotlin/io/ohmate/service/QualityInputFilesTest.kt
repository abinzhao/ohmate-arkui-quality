package io.ohmate.service

import io.ohmate.bridge.Protocol
import org.junit.Assert.*
import org.junit.Test
import org.junit.Rule
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.Path

class QualityInputFilesTest {
    @get:Rule val temporary = TemporaryFolder()
    private val root: Path get() = temporary.root.toPath()
    @Test fun `resource identity uses original CRLF text and detects changed length`() {
        val text = "{\r\n\"string\":[]\r\n}"
        Files.writeString(root.resolve("resource.json"), text)
        val input = QualityInputFiles.text(root, "resource.json", text.toByteArray().size.toLong())
        assertEquals(text, input.first)
        assertEquals(Protocol.hash(text), input.second)
        assertTrue(QualityInputFiles.savedDocumentMatches(text, text.replace("\r\n", "\n")))
        assertNotEquals(Protocol.hash(text), Protocol.hash(text.replace("\r\n", "\n")))
        assertFalse(QualityInputFiles.savedDocumentMatches(text, "changed"))
        Files.writeString(root.resolve("resource.json"), "{}")
        assertThrows(IllegalArgumentException::class.java) { QualityInputFiles.text(root, "resource.json", text.toByteArray().size.toLong()) }
    }
    @Test fun `quality inputs include resource and lock changes and reject escaping or linked paths`() {
        assertTrue(QualityInputFiles.relevant("entry/src/main/resources/en_US/element/string.json"))
        assertTrue(QualityInputFiles.configuration("entry/oh-package-lock.json5"))
        assertFalse(QualityInputFiles.relevant("entry/src/main/ets/pages/Index.ets"))
        Files.writeString(root.resolve("target"), "x")
        Files.createSymbolicLink(root.resolve("linked"), root.resolve("target"))
        assertThrows(IllegalArgumentException::class.java) { QualityInputFiles.guarded(root, "linked") }
        assertThrows(IllegalArgumentException::class.java) { QualityInputFiles.guarded(root, "../target") }
    }
}
