package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualLensProjectService
import io.quallens.service.ResultBundleExporter
import io.quallens.service.ResultBundleKind
import java.awt.Component
import java.io.File
import java.nio.file.Files
import javax.swing.JFileChooser
import javax.swing.JOptionPane

/**
 * 报告导出：格式选择、覆盖确认与后台写入。
 * 不持有任务、页面或审批状态，控制器只负责选择“导出哪份 run”。
 */
internal class ReportExportController(private val parent: Component, private val service: QualLensProjectService) {
    fun exportRun(run: JsonObject, formats: Array<String>) {
        val format = JOptionPane.showInputDialog(parent, WorkbenchText.text("选择报告格式", "Select report format"),
            WorkbenchText.text("导出", "Export"), JOptionPane.PLAIN_MESSAGE,
            null, formats, formats.first()) as? String ?: return
        val type = run.get("taskType")?.asString.orEmpty()
        val name = if (format == "manifest") "quallens-components.json"
        else if (type == "docs" && format != "json") "quallens-components.$format"
        else "quallens-$type.${if (format == "checklist") "checklist.md" else format}"
        val chooser = JFileChooser().apply { selectedFile = File(name) }
        if (chooser.showSaveDialog(parent) != JFileChooser.APPROVE_OPTION) return
        val target = chooser.selectedFile.toPath()
        if (!java.nio.file.Files.exists(target) || JOptionPane.showConfirmDialog(parent,
                WorkbenchText.text("覆盖 ${target.fileName}？", "Overwrite ${target.fileName}?"),
                WorkbenchText.text("报告导出", "Export report"), JOptionPane.YES_NO_OPTION) == JOptionPane.YES_OPTION)
            service.exportResult(run.deepCopy(), target, format)
    }

    /** 文档页导出静态站点、机器清单与 Markdown；三者来自同一份文档报告。 */
    fun exportDocuments(run: JsonObject) {
        val data = run.getAsJsonObject("data")
        val formats = listOf("html" to "html", "manifest" to "json", "md" to "markdown")
            .filter { data?.has(it.second) == true }.map { it.first }
        require(formats.isNotEmpty()) { "没有可导出的报告" }
        exportRun(run, formats.toTypedArray())
    }

    /** 设计结果按目录导出，避免把设计板、合同与规格压成一份不可用的单文件。 */
    fun exportDesign(run: JsonObject) = exportBundle(run, ResultBundleKind.DESIGN)

    /** 发布素材包含逐版本 SVG/HTML/PNG；栅格器不可用时由后台任务明确报告缺口。 */
    fun exportAssets(run: JsonObject) = exportBundle(run, ResultBundleKind.ASSETS)

    private fun exportBundle(run: JsonObject, kind: ResultBundleKind) {
        val files = ResultBundleExporter.expectedFiles(run, kind)
        val chooser = JFileChooser().apply {
            fileSelectionMode = JFileChooser.DIRECTORIES_ONLY
            dialogTitle = if (kind == ResultBundleKind.DESIGN)
                WorkbenchText.text("选择设计包导出目录", "Choose design bundle directory")
            else WorkbenchText.text("选择素材包导出目录", "Choose asset bundle directory")
        }
        if (chooser.showSaveDialog(parent) != JFileChooser.APPROVE_OPTION) return
        val parentDirectory = chooser.selectedFile.toPath()
        val bundleName = ResultBundleExporter.bundleDirectoryName(run, kind)
        val target = parentDirectory.resolve(bundleName)
        val existing = files.count { Files.exists(target.resolve(it)) }
        if (existing > 0 && JOptionPane.showConfirmDialog(parent,
                WorkbenchText.text("$bundleName 中已有 $existing 个同名文件，覆盖后继续？",
                    "$existing files already exist in $bundleName. Overwrite them?"),
                WorkbenchText.text("导出文件包", "Export bundle"), JOptionPane.YES_NO_OPTION) != JOptionPane.YES_OPTION) return
        service.exportBundle(run.deepCopy(), parentDirectory, kind)
    }
}
