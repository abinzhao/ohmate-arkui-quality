package io.quallens.ui

import com.intellij.DynamicBundle
import java.util.Locale

/** 采用IDE界面语言，操作系统区域不覆盖宿主的语言选择。原始Evidence不翻译。 */
object WorkbenchText {
    val locale: Locale get() = DynamicBundle.getLocale()
    val contentLocale: String get() = if (isChinese) "zh-CN" else "en"
    val isChinese: Boolean get() = locale.language == "zh"
    fun text(zh: String, en: String): String = if (isChinese) zh else en
    private val labels = mapOf(
        "product / target API 未确定" to "Product / target API is undetermined",
        "工程扫描" to "Project scan", "当前文件" to "Current file", "组件用法" to "Component usage",
        "组件/方法文档" to "Component/method docs", "组件文档" to "Component docs",
        "设计" to "Design", "设计审阅" to "Design review", "UI 设计" to "UI design", "发布素材" to "Release assets",
        "分析故障" to "Analyze a fault",
        "Crash 分析" to "Crash analysis", "工程配置" to "Project configuration", "质量接入" to "Quality integration",
        "构建检查" to "Build check", "设置" to "Settings", "工程记忆" to "Project memory",
        "工程规则" to "Project rules", "取消任务" to "Cancel task", "重新执行" to "Run again",
        "组件与工具文档" to "Component and utility docs", "质量接入预览" to "Integration preview",
        "应用质量接入" to "Apply integration", "工程依赖与配置同步" to "Sync project dependencies and configuration",
        "Hvigor 构建与质量检查" to "Hvigor build and quality check",
        "发现工程文件" to "Discovering project files", "工程扫描失败" to "Project scan failed",
        "后台任务队列已满，请稍后重试" to "Background queue is full. Try again later",
        "后台队列已满" to "Background queue is full", "部分输入已变化，旧结果失效" to "Some inputs changed. Previous results are stale",
        "正在自动识别本机工具…" to "Discovering local tools…", "正在识别 Node 与解析器…" to "Discovering Node and the parser…",
        "解析器" to "Parser", "未发现，需检查工程 SDK" to "Not found. Check the project SDK",
        "包元数据超过读取上限" to "Package metadata exceeds the read limit", "版本未知" to "Unknown version",
        "API 能力由实际任务解析核验" to "API support is verified by the actual analysis",
        "重连 Core" to "Reconnect Core", "当前结果" to "Current result", "导出接入包" to "Export integration bundle",
        "撤销接入" to "Remove integration", "恢复接入" to "Recover integration", "依赖同步" to "Sync dependencies", "产品" to "Product",
        "查看" to "View", "工程接入" to "Project integration", "会话" to "Session", "知识库" to "Knowledge",
        "历史报告" to "History",
        "完整文档" to "Full docs", "预览完整站点" to "Preview full site",
        "生成" to "Generate", "重新生成" to "Regenerate",
        "导出文档/站点/JSON" to "Export docs/site/JSON", "静态站点" to "Static site",
        "分析与工具" to "Analysis & tools", "改进候选" to "Improvement candidates",
        "尚未检查" to "Not checked", "任务已排队" to "Queued", "正在执行" to "Running",
        "已完成" to "Completed", "结果不完整" to "Incomplete", "任务失败" to "Failed",
        "已取消" to "Cancelled", "未知状态" to "Unknown", "历史归档，仅供阅读" to "Archived · read only",
        "Core 未启动" to "Core stopped", "Core 就绪" to "Core ready", "Core 连接中" to "Connecting to Core",
        "Core 不可用" to "Core unavailable", "未检查" to "Not checked", "不使用模型" to "No model",
        "操作失败" to "Action failed", "配置无效" to "Invalid configuration",
        "请选择已配置的模型；可在设置 > 模型中添加，草稿已保留" to
            "Select a configured model in Settings > Models; your draft is retained",
        "模型配置已变化，请重新发送；草稿已保留" to
            "Model configuration changed. Send again; your draft is retained",
        "已保存当前工程设置" to "Project settings saved", "输入 / 选择命令：扫描、文档、Crash、工程检查、设置、记忆或规则" to
            "Type / to select a scan, docs, crash, project, settings, memory or rules command",
        "请选择工程内的相对文件路径" to "Select a relative path inside the project",
        "请用 @ 候选选择文件，等待引用加载完成" to "Select a file using @ and wait for it to load",
        "引用文件已变化，请重新选择 @ 文件或开始新任务" to "The referenced file changed. Select it again using @ or start a new task",
        "当前文件扫描支持 .ets / .ts；请重新选择文件" to "File scanning supports .ets / .ts. Select a source file",
        "该结果不再对应当前文件，请重新扫描后定位" to "This result is stale. Scan the current file before navigating",
        "输入已变化，请重新扫描后定位" to "Inputs changed. Rescan before navigating",
        "归档结果不能定位当前文件，请重新扫描" to "Archived results cannot locate current files. Rescan first",
        "未保存质量输入超过 1 MiB" to "Unsaved quality inputs exceed 1 MiB",
        "请选择需要取消的任务" to "Select the task to cancel", "请先等待或取消当前任务" to "Wait for or cancel the current task",
        "该历史任务不含可重试上下文，请重新选择任务与输入" to "This archived task cannot be retried. Select a task and input again",
        "请先在编辑器选择工程内 ArkTS 文件" to "Select an ArkTS file inside the project in the editor",
        "源文件不可用" to "Source file unavailable", "文件文档不可用" to "File document unavailable",
        "文件超过引用大小限制" to "File exceeds the reference size limit",
        "文件不在工程内或超过引用上限" to "File is outside the project or exceeds the reference limit",
        "请选择工程内的文件" to "Select a file inside the project", "文件不可用" to "File unavailable",
        "文件不可引用" to "File cannot be referenced", "没有可导出的报告" to "No report to export",
        "Evidence 引用已失效，请重新选择或移除引用" to "The Evidence reference is stale. Select it again or remove it",
        "文档超过预览上限" to "Document exceeds the preview limit", "HTML 预览失败" to "HTML preview failed",
        "请先选择当前报告" to "Select a current report first", "当前报告没有 Evidence" to "This report has no Evidence",
        "请先生成当前工程的质量接入预览" to "Generate a quality integration preview for the current project first",
        "接入预览已失效，请重新生成" to "Integration preview is stale. Generate it again",
        "缺少源码帧或 SourceMap，无法定位" to "Source frames or SourceMap are missing. Navigation is unavailable",
        "帧路径不在当前工程，需要匹配源码或 SourceMap" to "Frame path is outside the project. Matching sources or SourceMap are required"
    )
    fun localize(value: String): String {
        if (isChinese) return value
        labels[value]?.let { return it }
        return value.split('\n').joinToString("\n") { line ->
            labels[line] ?: line.split(" · ").joinToString(" · ") { part ->
                labels[part] ?: when {
                    part.startsWith("自动检查 ") -> "Auto check ${part.removePrefix("自动检查 ")}"
                    part.startsWith("扫描 ") -> "Scan ${part.removePrefix("扫描 ")}"
                    part.startsWith("历史 ") -> "History ${part.removePrefix("历史 ")}"
                    Regex("^分析 \\d+ 个文件$").matches(part) -> "Analyzing ${Regex("\\d+").find(part)!!.value} files"
                    Regex("^\\d+ 条风险$").matches(part) -> "${part.substringBefore(' ')} findings"
                    else -> part
                }
            }
        }
    }
    fun finding(finding: com.google.gson.JsonObject, key: String): String =
        if (!isChinese && finding.has("${key}En")) finding.get("${key}En").asString else localize(finding.get(key)?.asString.orEmpty())
}
