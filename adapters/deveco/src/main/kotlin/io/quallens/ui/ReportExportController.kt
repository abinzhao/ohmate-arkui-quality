package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualLensProjectService
import java.awt.Component
import java.io.File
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
}
