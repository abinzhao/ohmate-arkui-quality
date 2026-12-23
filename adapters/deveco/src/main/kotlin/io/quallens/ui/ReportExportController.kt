package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.ExportFileChange
import io.quallens.service.ExportFilePreview
import io.quallens.service.QualLensProjectService
import io.quallens.service.ResultBundleExport
import io.quallens.service.ResultBundleExporter
import io.quallens.service.ResultBundleKind
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Dimension
import java.awt.Window
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletionException
import java.util.concurrent.atomic.AtomicBoolean
import javax.swing.BoxLayout
import javax.swing.JButton
import javax.swing.JCheckBox
import javax.swing.JDialog
import javax.swing.JFileChooser
import javax.swing.JLabel
import javax.swing.JOptionPane
import javax.swing.JPanel
import javax.swing.JProgressBar
import javax.swing.JScrollPane
import javax.swing.SwingUtilities

/**
 * 报告导出：格式选择、逐文件选择、差异预览、进度/取消与后台写入。
 * 不持有任务、页面或审批状态，控制器只负责选择“导出哪份 run”。
 */
internal class ReportExportController(private val parent: Component, private val service: QualLensProjectService) {
    fun exportRun(run: JsonObject, formats: Array<String>, validate: (Path) -> Unit = {}) {
        val siteLabel = WorkbenchText.text("离线站点（ZIP）", "Offline site (ZIP)")
        val choices = formats.map { if (it == "site") siteLabel else it }.toTypedArray()
        val selected = JOptionPane.showInputDialog(parent, WorkbenchText.text("选择报告格式", "Select report format"),
            WorkbenchText.text("导出", "Export"), JOptionPane.PLAIN_MESSAGE,
            null, choices, choices.first()) as? String ?: return
        val format = if (selected == siteLabel) "site" else selected
        val type = run.get("taskType")?.asString.orEmpty()
        val name = if (format == "site") "quallens-component-site.zip"
        else if (format == "manifest") "quallens-components.json"
        else if (type == "docs" && format != "json") "quallens-components.$format"
        else "quallens-$type.${if (format == "checklist") "checklist.md" else format}"
        val chooser = JFileChooser().apply { selectedFile = File(name) }
        if (chooser.showSaveDialog(parent) != JFileChooser.APPROVE_OPTION) return
        val target = chooser.selectedFile.toPath()
        if (!Files.exists(target) || JOptionPane.showConfirmDialog(parent,
                WorkbenchText.text("覆盖 ${target.fileName}？", "Overwrite ${target.fileName}?"),
                WorkbenchText.text("报告导出", "Export report"), JOptionPane.YES_NO_OPTION) == JOptionPane.YES_OPTION)
            service.exportResult(run.deepCopy(), target, format, validate)
    }

    /** 文档页导出静态站点、机器清单与 Markdown；三者来自同一份文档报告。 */
    fun exportDocuments(run: JsonObject) {
        val data = run.getAsJsonObject("data")
        val formats = buildList {
            if (data?.getAsJsonObject("site")?.has("index.html") == true) add("site")
            listOf("html" to "html", "manifest" to "json", "md" to "markdown")
                .filter { data?.has(it.second) == true }.forEach { add(it.first) }
        }
        require(formats.isNotEmpty()) { "没有可导出的报告" }
        exportRun(run, formats.toTypedArray())
    }

    /** 设计结果按目录导出，避免把设计板、合同与规格压成一份不可用的单文件。 */
    fun exportDesignReview(run: JsonObject) = exportBundle(run, ResultBundleKind.DESIGN_REVIEW)

    /** 发布素材包含逐版本 SVG/HTML/PNG；栅格器不可用时由后台任务明确报告缺口。 */
    fun exportAssets(run: JsonObject) = exportBundle(run, ResultBundleKind.ASSETS)

    private data class ExportOptions(val selected: Set<String>, val zip: Boolean, val openAfter: Boolean)

    private fun exportBundle(run: JsonObject, kind: ResultBundleKind) {
        val files = ResultBundleExporter.expectedFiles(run, kind)
        val chooser = JFileChooser().apply {
            fileSelectionMode = JFileChooser.DIRECTORIES_ONLY
            dialogTitle = if (kind == ResultBundleKind.DESIGN_REVIEW)
                WorkbenchText.text("选择设计包导出目录", "Choose design bundle directory")
            else WorkbenchText.text("选择素材包导出目录", "Choose asset bundle directory")
        }
        val parentDirectory = chooseExportDirectory(chooser) ?: return
        val bundleName = ResultBundleExporter.bundleDirectoryName(run, kind)
        val preview = runCatching { ResultBundleExporter.preview(run, parentDirectory, kind, service.projectRoot) }
            .getOrElse { files.map { ExportFilePreview(it, ExportFileChange.NEW, null, null) } }
        val options = chooseOptions(bundleName, preview) ?: return
        runExport(run, parentDirectory, kind, options)
    }

    private fun chooseExportDirectory(chooser: JFileChooser): Path? {
        while (chooser.showDialog(parent, WorkbenchText.text("选择目录", "Choose directory")) == JFileChooser.APPROVE_OPTION) {
            val path = chooser.selectedFile.toPath()
            val directory = runCatching { path.toRealPath() }.getOrNull()
            if (directory != null && java.nio.file.Files.isDirectory(directory) &&
                java.nio.file.Files.isWritable(directory)) return directory
            JOptionPane.showMessageDialog(parent, WorkbenchText.text(
                "请选择已存在且可写的文件夹：\n$path", "Choose an existing, writable folder:\n$path"),
                WorkbenchText.text("无法使用该目录", "Cannot use this directory"), JOptionPane.WARNING_MESSAGE)
        }
        return null
    }

    private fun chooseOptions(bundleName: String, preview: List<ExportFilePreview>): ExportOptions? {
        while (true) {
            val checks = preview.map { item -> item to JCheckBox(fileLabel(item), item.change != ExportFileChange.SAME).apply {
                isOpaque = false; font = WorkbenchStyles.font(10.5f)
            } }
            val filePanel = JPanel().apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS); isOpaque = false
                checks.forEach { add(it.second) }
            }
            val scroll = JScrollPane(filePanel).apply {
                preferredSize = Dimension(620, 280); border = javax.swing.BorderFactory.createLineBorder(WorkbenchStyles.line)
            }
            val selectAll = JButton(WorkbenchText.text("全选", "Select all")).apply {
                addActionListener { checks.forEach { it.second.isSelected = true } }
            }
            val selectNone = JButton(WorkbenchText.text("全不选", "Select none")).apply {
                addActionListener { checks.forEach { it.second.isSelected = false } }
            }
            val changed = preview.count { it.change == ExportFileChange.CHANGED }
            val existing = preview.count { it.change != ExportFileChange.NEW }
            val warning = if (existing == 0) WorkbenchText.text("目标目录没有同名文件", "No same-name files in the target directory")
            else WorkbenchText.text("$existing 个同名文件；$changed 个内容不同，确认后会覆盖",
                "$existing same-name files; $changed differ and will be overwritten")
            val zip = JCheckBox(WorkbenchText.text("同时生成 ZIP", "Also create a ZIP"), true).apply { isOpaque = false }
            val open = JCheckBox(WorkbenchText.text("完成后打开目录", "Open the directory when finished"), true).apply { isOpaque = false }
            val actions = JPanel(BorderLayout()).apply {
                isOpaque = false
                add(JPanel().apply {
                    isOpaque = false; layout = BoxLayout(this, BoxLayout.X_AXIS); add(selectAll); add(selectNone)
                }, BorderLayout.WEST)
                add(JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.X_AXIS); add(zip); add(open) }, BorderLayout.EAST)
            }
            val options = JPanel().apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS); isOpaque = false
                add(JLabel(WorkbenchText.text("将导出到 $bundleName", "Export to $bundleName")))
                add(JLabel(warning).apply { foreground = if (changed > 0) WorkbenchStyles.warning else WorkbenchStyles.tertiary })
                add(scroll); add(actions)
            }
            val result = JOptionPane.showConfirmDialog(parent, options, WorkbenchText.text("导出选项", "Export options"),
                JOptionPane.OK_CANCEL_OPTION, JOptionPane.PLAIN_MESSAGE)
            if (result != JOptionPane.OK_OPTION) return null
            val selected = checks.filter { it.second.isSelected }.map { it.first.name }.toSet()
            if (selected.isEmpty()) {
                JOptionPane.showMessageDialog(parent, WorkbenchText.text("至少选择一个文件", "Select at least one file"),
                    WorkbenchText.text("导出文件包", "Export bundle"), JOptionPane.WARNING_MESSAGE)
                continue
            }
            return ExportOptions(selected, zip.isSelected, open.isSelected)
        }
    }

    private fun runExport(run: JsonObject, parentDirectory: java.nio.file.Path, kind: ResultBundleKind,
        options: ExportOptions) {
        val title = if (kind == ResultBundleKind.DESIGN_REVIEW) WorkbenchText.text("导出审阅报告", "Export review report")
        else WorkbenchText.text("导出素材包", "Export asset bundle")
        val dialog = BundleProgressDialog(parent, title, options.selected.size)
        dialog.showDialog()
        val future = service.exportBundle(run.deepCopy(), parentDirectory, kind, options.zip, options.openAfter,
            options.selected, { dialog.cancelled.get() }) { done, total, name -> dialog.update(done, total, name) }
        future.whenComplete { result, error -> SwingUtilities.invokeLater {
            dialog.closeDialog()
            if (error == null) {
                showSuccess(result)
            } else {
                val cause = unwrap(error)
                if (cause is InterruptedException) {
                    JOptionPane.showMessageDialog(parent, WorkbenchText.text("导出已取消；已写入的部分文件保留",
                        "Export cancelled; files already written were kept"), title, JOptionPane.INFORMATION_MESSAGE)
                } else {
                    val retry = JOptionPane.showOptionDialog(parent,
                        WorkbenchText.text("无法写出文件或创建归档。\n目标：$parentDirectory\n原因：${cause.message ?: "未知错误"}",
                            "Could not write files or create the archive.\nDestination: $parentDirectory\nCause: ${cause.message ?: "unknown error"}"),
                        title, JOptionPane.YES_NO_OPTION, JOptionPane.ERROR_MESSAGE, null,
                        arrayOf(WorkbenchText.text("重选目录", "Choose another folder"), WorkbenchText.text("关闭", "Close")),
                        WorkbenchText.text("重选目录", "Choose another folder")) == 0
                    if (retry) exportBundle(run, kind)
                }
            }
        } }
    }

    private fun showSuccess(result: ResultBundleExport) {
        val message = if (result.missing.isEmpty())
            WorkbenchText.text("已导出 ${result.files.size} 个文件到\n${result.directory}${result.archive?.let { "\nZIP：${it.fileName}" } ?: ""}",
                "Exported ${result.files.size} files to\n${result.directory}${result.archive?.let { "\nZIP: ${it.fileName}" } ?: ""}")
        else WorkbenchText.text("已导出 ${result.files.size} 个文件到\n${result.directory}\n${result.missing.size} 个 PNG 未生成",
            "Exported ${result.files.size} files to\n${result.directory}\n${result.missing.size} PNG files were not generated")
        JOptionPane.showMessageDialog(parent, message, WorkbenchText.text("导出完成", "Export complete"), JOptionPane.INFORMATION_MESSAGE)
    }

    private fun unwrap(error: Throwable): Throwable = if (error is CompletionException && error.cause != null) unwrap(error.cause!!) else error

    private fun fileLabel(item: ExportFilePreview): String = when (item.change) {
        ExportFileChange.NEW -> "${item.name}  ·  ${WorkbenchText.text("新增", "new")}"
        ExportFileChange.SAME -> "${item.name}  ·  ${WorkbenchText.text("相同", "same")}"
        ExportFileChange.CHANGED -> "${item.name}  ·  ${WorkbenchText.text("将覆盖", "overwrite")} (${item.existingBytes ?: 0} → ${item.sourceBytes ?: 0} B)"
        ExportFileChange.GENERATED -> "${item.name}  ·  ${WorkbenchText.text("重新生成", "regenerate")}"
    }
}

private class BundleProgressDialog(owner: Component, title: String, total: Int) : JDialog(
    SwingUtilities.getWindowAncestor(owner) as? Window, title, ModalityType.MODELESS) {
    val cancelled = AtomicBoolean(false)
    private val bar = JProgressBar(0, 100).apply { value = 0; isStringPainted = true }
    private val status = JLabel(WorkbenchText.text("准备导出 $total 个文件", "Preparing $total files"))
    private val cancel = JButton(WorkbenchText.text("取消", "Cancel")).apply {
        addActionListener { cancelled.set(true); isEnabled = false; status.text = WorkbenchText.text("正在取消…", "Cancelling…") }
    }
    init {
        defaultCloseOperation = DO_NOTHING_ON_CLOSE
        addWindowListener(object : java.awt.event.WindowAdapter() {
            override fun windowClosing(e: java.awt.event.WindowEvent) { cancelled.set(true) }
        })
        val content = JPanel(BorderLayout(0, 8)).apply {
            border = javax.swing.BorderFactory.createEmptyBorder(12, 14, 12, 14)
            add(status, BorderLayout.NORTH); add(bar, BorderLayout.CENTER); add(cancel, BorderLayout.SOUTH)
        }
        preferredSize = Dimension(440, 120)
        setContentPane(content); pack(); setLocationRelativeTo(owner)
    }
    fun showDialog() { isVisible = true }
    fun update(done: Int, total: Int, name: String) {
        SwingUtilities.invokeLater {
            bar.value = if (total <= 0) 0 else (done * 100 / total).coerceIn(0, 100)
            bar.string = "$done / $total"
            status.text = name
        }
    }
    fun closeDialog() { isVisible = false; dispose() }
}
