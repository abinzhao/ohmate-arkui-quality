package io.ohmate.host

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.codeInspection.InspectionManager
import com.intellij.codeInspection.ProblemsHolder
import com.intellij.psi.PsiManager
import io.ohmate.service.OhmateProjectService
import io.ohmate.fix.SafeLocalQuickFix
import io.ohmate.inspection.OhmateInspection
import java.awt.Component
import java.awt.Container
import java.awt.Window
import java.awt.image.BufferedImage
import java.nio.file.Files
import java.nio.file.Path
import java.lang.reflect.Proxy
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO
import javax.swing.*
import javax.swing.text.JTextComponent

/** 独立测试插件。仅在明确传入临时目录和验收副本根路径时启用，不进入产品 ZIP。 */
class Harness : Disposable {
    private val executor = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "OHMate-host-verification").apply { isDaemon = true } }
    private val folder = System.getProperty("ohmate.host.output")?.let(Path::of)
    private val root = System.getProperty("ohmate.host.project")?.let { Path.of(it).toRealPath() }
    private var sequence = ""
    @Volatile private var commitResult: JsonObject? = null
    @Volatile private var commitJob: kotlinx.coroutines.Job? = null
    private var pendingFix: Pair<com.intellij.codeInspection.ProblemDescriptor, SafeLocalQuickFix>? = null
    init {
        if (folder != null && root != null) executor.scheduleWithFixedDelay({
            try {
                val command = folder.resolve("command.json")
                if (!Files.isRegularFile(command) || Files.size(command) > 1024 * 1024) return@scheduleWithFixedDelay
                val input = JsonParser.parseString(Files.readString(command)).asJsonObject
                val id = input.get("id").asString
                if (id == sequence) return@scheduleWithFixedDelay
                sequence = id
                ApplicationManager.getApplication().invokeLater({
                    val result = JsonObject().apply { addProperty("id", id) }
                    val started = System.nanoTime()
                    try { result.add("data", execute(input)); result.addProperty("status", "completed") }
                    catch (e: Throwable) {
                        result.addProperty("status", "failed"); result.addProperty("error", "${e.javaClass.name}: ${e.message}")
                        result.addProperty("stack", e.stackTraceToString().take(16000))
                    }
                    result.addProperty("edtMs", (System.nanoTime() - started) / 1_000_000.0)
                    val pending = folder.resolve("result-$id.pending")
                    Files.writeString(pending, result.toString())
                    Files.move(pending, folder.resolve("result-$id.json"), java.nio.file.StandardCopyOption.ATOMIC_MOVE)
                }, if (input.get("op").asString in setOf("state", "click", "dialog-values")) ModalityState.any() else ModalityState.nonModal())
            } catch (_: Exception) { /* 部分写入在下一次定时检查读取，不作成功。 */ }
        }, 0, 300, TimeUnit.MILLISECONDS)
    }
    private fun components(): List<Component> {
        val all = ArrayList<Component>()
        fun walk(c: Component) { all.add(c); if (c is Container) c.components.forEach(::walk) }
        Window.getWindows().filter { it.isDisplayable }.forEach(::walk)
        return all
    }
    private fun execute(input: JsonObject): JsonObject {
        val out = JsonObject()
        val op = input.get("op").asString
        val root = input.get("project")?.asString?.let { name ->
            require(name.matches(Regex("project-[a-z0-9-]+"))) { "PROJECT_SCOPE" }
            folder!!.resolve(name).toRealPath().also { require(Files.isDirectory(it)) { "PROJECT_PATH" } }
        } ?: this.root
        val targetProject = ProjectManager.getInstance().openProjects.singleOrNull {
            it.basePath?.let { path -> Path.of(path).toRealPath() } == root
        }
        fun ui() = ToolWindowManager.getInstance(requireNotNull(targetProject)).getToolWindow("OHMate")!!
            .contentManager.contents.single().disposer as io.ohmate.ui.WorkbenchController
        fun uiComponents(): List<Component> {
            fun walk(c: Component): List<Component> = listOf(c) + if (c is Container) c.components.flatMap(::walk) else emptyList()
            return walk(ui().panel)
        }
        fun nativeActions(): List<com.intellij.openapi.actionSystem.impl.ActionButton> {
            if (targetProject == null) return emptyList()
            val window = ToolWindowManager.getInstance(targetProject).getToolWindow("OHMate") ?: return emptyList()
            fun walk(c: Component): List<Component> = listOf(c) + if (c is Container) c.components.flatMap(::walk) else emptyList()
            // ToolWindow.component 只暴露内容；原生标题栏是装饰器中的兄弟节点。
            var scope: Component? = window.component
            while (scope != null) {
                val actions = walk(scope).filterIsInstance<com.intellij.openapi.actionSystem.impl.ActionButton>()
                    .filter { it.action is io.ohmate.ui.WorkbenchTitleAction }
                if (actions.isNotEmpty()) return actions
                scope = scope.parent
            }
            return emptyList()
        }
        fun selected(task: io.ohmate.service.QualityTask?) {
            if (ToolWindowManager.getInstance(requireNotNull(targetProject)).getToolWindow("OHMate")?.contentManager?.contentCount == 1)
                task?.let { ui().selectTask(it) }
        }
        if (op == "open-project") {
            val candidate = root ?: error("PROJECT_PATH")
            ApplicationManager.getApplication().executeOnPooledThread {
                com.intellij.ide.impl.ProjectUtil.openOrImport(candidate, null, true)
            }
        }
        if (op == "click") {
            val native = nativeActions().filter { input.has("name") &&
                (it.action as io.ohmate.ui.WorkbenchTitleAction).actionId == input.get("name").asString && it.isShowing }
            if (native.isNotEmpty()) {
                require(native.size == 1 && native.single().isEnabled) { "NATIVE_ACTION" }
                native.single().click()
            } else {
            val scope = if (input.has("name")) (uiComponents() + components().filter {
                SwingUtilities.getWindowAncestor(it) is java.awt.Dialog
            }).distinct() else components()
            val buttons = scope.filterIsInstance<AbstractButton>().filter {
                (if (input.has("name")) it.name == input.get("name").asString else it.text == input.get("text").asString) && it.isShowing
            }
            require(buttons.size == 1) { "BUTTON: ${buttons.size} matches" }
            require(buttons.single().isEnabled) { "BUTTON_DISABLED" }
            buttons.single().doClick()
            }
        }
        if (op == "dialog-values") {
            val dialog = Window.getWindows().filterIsInstance<java.awt.Dialog>().single { it.isShowing && it.title == input.get("title").asString }
            fun walk(c: Component): List<Component> = listOf(c) + if (c is Container) c.components.flatMap(::walk) else emptyList()
            input.getAsJsonArray("fields")?.let { values ->
                val fields = walk(dialog).filterIsInstance<JTextField>()
                require(fields.size == values.size()) { "DIALOG_FIELDS" }
                fields.zip(values).forEach { (field, value) -> field.text = value.asString }
            }
            input.getAsJsonObject("namedFields")?.entrySet()?.forEach { (name, value) ->
                walk(dialog).filterIsInstance<JTextComponent>().single { it.name == name }.text = value.asString
            }
            input.get("choice")?.let { choice ->
                walk(dialog).filterIsInstance<JComboBox<*>>().single().selectedItem = choice.asString
            }
        }
        val project = ProjectManager.getInstance().openProjects.singleOrNull { it.basePath?.let { path -> Path.of(path).toRealPath() } == root }
        if (op !in setOf("state", "click", "open-project", "dialog-values")) {
            require(project != null) { "PROJECT_NOT_OPEN" }
            val service = OhmateProjectService.get(project)
            fun file() = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root!!.resolve(input.get("file").asString).normalize().also {
                require(it.startsWith(root) && !Files.isSymbolicLink(it)) { "PATH" }
            }) ?: error("FILE")
            when (op) {
                "show" -> ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.show()
                "hover-toolbar" -> {
                    val tool = ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!
                    fun walk(c: Component): List<Component> = listOf(c) + if (c is Container) c.components.flatMap(::walk) else emptyList()
                    var scope: Component? = tool.component
                    var header: Component? = null
                    while (scope != null && header == null) {
                        header = walk(scope).firstOrNull {
                            it.javaClass.name == "com.intellij.toolWindow.InternalDecoratorImpl\$1" && it.isShowing
                        }
                        scope = scope.parent
                    }
                    val target = requireNotNull(header) { "HEADER" }
                    val frame = SwingUtilities.getWindowAncestor(target)
                    val screen = frame.graphicsConfiguration.bounds
                    // 大屏布局可宽于本机屏幕；保证待交互的右侧标题栏仍在实际屏幕内。
                    if (frame.x + frame.width > screen.x + screen.width)
                        frame.setLocation(screen.x + screen.width - frame.width, maxOf(frame.y, screen.y))
                    frame.toFront()
                    val origin = target.locationOnScreen
                    java.awt.Robot().mouseMove(origin.x + target.width - 70, origin.y + target.height / 2)
                }
                "hide" -> ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.hide()
                "pointer-away" -> {
                    val frame = SwingUtilities.getWindowAncestor(ui().panel)
                    val origin = frame.locationOnScreen
                    java.awt.Robot().mouseMove(origin.x + 100, origin.y + 160)
                }
                "focus-input" -> {
                    val field = ui().panel.composer.command
                    SwingUtilities.getWindowAncestor(field).toFront()
                    ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.activate {
                        field.requestFocusInWindow()
                    }
                }
                "focus-style" -> {
                    // Rendering-only fixture; never use this as evidence of foreground keyboard focus.
                    val field = ui().panel.composer.command
                    val gained = input.get("focused").asBoolean
                    val event = java.awt.event.FocusEvent(field,
                        if (gained) java.awt.event.FocusEvent.FOCUS_GAINED else java.awt.event.FocusEvent.FOCUS_LOST,
                        false, if (gained) null else ui().panel.preferences)
                    field.focusListeners.forEach { if (gained) it.focusGained(event) else it.focusLost(event) }
                    out.addProperty("renderingOnly", true)
                }
                "combo-popup" -> {
                    ui().panel.composer.model.isPopupVisible = input.get("visible").asBoolean
                }
                "open-dialog" -> {
                    val text = input.get("text").asString
                    val native = nativeActions().singleOrNull { input.has("name") &&
                        (it.action as io.ohmate.ui.WorkbenchTitleAction).actionId == input.get("name").asString && it.isShowing }
                    if (native != null) {
                        ApplicationManager.getApplication().invokeLater({ native.click() }, ModalityState.nonModal())
                    } else {
                    if (text in setOf("@ 文件", "@ Evidence", "移除引用"))
                        ui().referenceMenu(ui().panel.composer)
                    val button = (uiComponents() + components().filter {
                        SwingUtilities.getWindowAncestor(it) is java.awt.Dialog
                    }).filterIsInstance<AbstractButton>().distinct().single {
                        (if (input.has("name")) it.name == input.get("name").asString else it.text == text) && it.isShowing
                    }
                    ApplicationManager.getApplication().invokeLater({ button.doClick() }, ModalityState.nonModal())
                    }
                }
                "reference-file" -> ui().referenceFile(input.get("file").asString)
                "reference-clear-race" -> {
                    ui().referenceFile(input.get("file").asString)
                    ui().panel.composer.clearReference()
                }
                "ui" -> {
                    input.get("page")?.asString?.let {
                        when (it) { "home" -> ui().newTask(); "history" -> ui().showHistory(); "settings" -> ui().showSettings(); "documents" -> ui().showDocuments(); else -> ui().back() }
                    }
                    input.get("taskIndex")?.asInt?.let { ui().selectTask(service.tasks[it]) }
                    input.get("cancel")?.asBoolean?.takeIf { it }?.let { ui().submit() }
                    input.get("retry")?.asBoolean?.takeIf { it }?.let { ui().retryTask() }
                    input.get("caret")?.asInt?.let { ui().panel.result.reader.caretPosition = minOf(it, ui().panel.result.reader.document.length) }
                    input.get("draft")?.asString?.let { ui().panel.composer.command.text = it }
                    input.get("submit")?.asBoolean?.takeIf { it }?.let { ui().submit() }
                    input.get("findingIndex")?.asInt?.let { ui().panel.result.findings.selectedIndex = it }
                    input.get("documentIndex")?.asInt?.let { ui().panel.documents.symbols.selectedIndex = it }
                    input.get("documentSearch")?.asString?.let { ui().panel.documents.search.text = it }
                    input.get("settingsSection")?.asString?.let { ui().panel.preferences.focusSection(it) }
                    input.get("homeScroll")?.asDouble?.let { fraction ->
                        val pane = uiComponents().filterIsInstance<JScrollPane>().single { it.name == "ohmate.home-scroll" && it.isShowing }
                        pane.verticalScrollBar.value = ((pane.verticalScrollBar.maximum - pane.verticalScrollBar.visibleAmount) * fraction).toInt()
                    }
                    input.get("reference")?.asString?.let {
                        ui().referenceMenu(ui().panel.composer)
                        components().filterIsInstance<JMenuItem>().single { item -> item.isShowing && item.text == it }.doClick()
                    }
                }
                "completion" -> {
                    SwingUtilities.getWindowAncestor(ui().panel).toFront()
                    ui().panel.composer.command.apply {
                        text = input.get("text").asString; caretPosition = document.length
                    }
                    ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.activate {
                        com.intellij.openapi.wm.IdeFocusManager.getInstance(project).requestFocus(ui().panel.composer.command, true)
                    }
                }
                "completion-key" -> {
                    val field = ui().panel.composer.command
                    require(field.isFocusOwner) { "COMPOSER_NOT_FOCUSED" }
                    val id = when (input.get("key").asString) { "enter" -> "ohmate.accept"; "up" -> "ohmate.previous"; "down" -> "ohmate.next"; else -> "ohmate.dismiss" }
                    field.actionMap.get(id).actionPerformed(java.awt.event.ActionEvent(field, 0, id))
                }
                "combo" -> {
                    val combo = uiComponents().filterIsInstance<JComboBox<*>>().single { it.name == input.get("name").asString }
                    combo.selectedIndex = input.get("index").asInt
                }
                "composer-choice" -> {
                    val command = input.get("command").asString
                    require(command in io.ohmate.ui.TaskCommand.choices.values) { "COMMAND_SCOPE" }
                    ui().panel.composer.choose(command)
                }
                "document-layout" -> {
                    val reader = ui().panel.documents.reader
                    require(reader.isShowing && reader.document.length <= 20000) { "DOCUMENT_LAYOUT_SCOPE" }
                    out.addProperty("maxTextRight", (0 until reader.document.length).maxOfOrNull {
                        reader.modelToView2D(it)?.maxX ?: 0.0
                    } ?: 0.0)
                    out.addProperty("readerWidth", reader.width)
                    out.addProperty("text", reader.document.getText(0, reader.document.length))
                }
                "background-context" -> service.inspectContext()
                "ui-bound-cancel" -> {
                    val workers = service.javaClass.getDeclaredField("workers").apply { isAccessible = true }
                        .get(service) as java.util.concurrent.ThreadPoolExecutor
                    val ready = java.util.concurrent.CountDownLatch(2)
                    val release = java.util.concurrent.CountDownLatch(1)
                    val blockers = (0 until 2).map { workers.submit { ready.countDown(); release.await(5, TimeUnit.SECONDS) } }
                    try {
                        require(ready.await(2, TimeUnit.SECONDS)) { "WORKERS_NOT_IDLE" }
                        ui().panel.composer.choose("/context"); ui().submit()
                        val first = requireNotNull(ui().state.selectedTask)
                        ui().newTask()
                        out.addProperty("newTaskKeptActive", first.status == "queued" && first in service.tasks)
                        ui().panel.composer.choose("/docs"); ui().submit()
                        val second = requireNotNull(ui().state.selectedTask)
                        ui().selectTask(first); ui().submit()
                        out.addProperty("selectedCancelled", first.status == "cancelled")
                        out.addProperty("otherStillQueued", second.status == "queued")
                        out.addProperty("selectedIndex", service.tasks.indexOf(ui().state.selectedTask))
                        service.cancel(second)
                    } finally { release.countDown(); blockers.forEach { it.cancel(true) } }
                }
                "ui-scale" -> {
                    val settings = com.intellij.ide.ui.UISettings.getInstance()
                    settings.ideScale = input.get("scale").asFloat
                    settings.fireUISettingsChanged()
                    com.intellij.ide.ui.LafManager.getInstance().updateUI()
                }
                "settings-values" -> {
                    if (ui().panel.page != "settings") ui().showSettings()
                    mapOf("node" to ui().panel.preferences.node, "endpoint" to ui().panel.preferences.endpoint,
                        "model" to ui().panel.preferences.model, "modelName" to ui().panel.preferences.modelName).forEach { (key, field) ->
                        input.get(key)?.let { value -> field.text = value.asString }
                    }
                    input.get("memory")?.asString?.let { ui().panel.preferences.memory.text = it }
                    input.get("rules")?.asString?.let { ui().panel.preferences.rules.text = it }
                    input.get("memoryEnabled")?.asBoolean?.let { ui().panel.preferences.memoryEnabled.isSelected = it }
                    input.get("rulesEnabled")?.asBoolean?.let { ui().panel.preferences.rulesEnabled.isSelected = it }
                    input.get("traeEnabled")?.asBoolean?.let { ui().panel.preferences.traeEnabled.isSelected = it }
                    input.get("save")?.asBoolean?.takeIf { it }?.let { ui().saveSettings() }
                }
                "close-project" -> out.addProperty("closed", ProjectManager.getInstance().closeAndDispose(project))
                "preferences" -> service.updatePreferences(input.get("node")?.asString ?: "",
                    input.get("endpoint")?.asString ?: "", input.get("model")?.asString ?: "",
                    input.get("automatic")?.asBoolean ?: false)
                "bridge-crash" -> service.bridge.pid?.let { pid -> ProcessHandle.of(pid).ifPresent { it.destroyForcibly() } }
                "retry" -> service.retryCurrent()
                "theme" -> {
                    val laf = com.intellij.ide.ui.LafManager.getInstance()
                    laf.setCurrentLookAndFeel(requireNotNull(if (input.get("dark").asBoolean) laf.defaultDarkLaf else laf.defaultLightLaf), false)
                    laf.updateUI()
                }
                "history" -> {
                    ui().showHistory()
                    val list = ui().panel.history
                    list.selectedIndex = input.get("index")?.asInt ?: 0
                    (list.selectedValue as? io.ohmate.service.QualityTask)?.let { ui().selectTask(it) }
                }
                "commit-check" -> {
                    val scope = input.getAsJsonArray("files").map { name ->
                        val candidate = root!!.resolve(name.asString).normalize()
                        require(candidate.startsWith(root) && !Files.isSymbolicLink(candidate)) { "PATH" }
                        LocalFileSystem.getInstance().refreshAndFindFileByNioFile(candidate) ?: error("FILE")
                    }
                    val context = com.intellij.openapi.vcs.changes.CommitContext()
                    val panel = Proxy.newProxyInstance(com.intellij.openapi.vcs.CheckinProjectPanel::class.java.classLoader,
                        arrayOf(com.intellij.openapi.vcs.CheckinProjectPanel::class.java)) { _, method, _ ->
                        when (method.name) {
                            "getProject" -> project
                            "getVirtualFiles" -> scope
                            "getComponent", "getPreferredFocusedComponent" -> JPanel()
                            "getCommitMessage", "getCommitActionName" -> "host verification only"
                            "hasDiffs", "vcsIsAffected" -> false
                            "getFiles", "getRoots", "getSelectedChanges" -> emptyList<Any>()
                            else -> null
                        }
                    } as com.intellij.openapi.vcs.CheckinProjectPanel
                    val handler = io.ohmate.ui.QualityCheckinHandlerFactory().createHandler(panel, context)
                    if (input.get("legacy")?.asBoolean == true) out.addProperty("decision", handler.beforeCheckin().name)
                    else {
                        val info = Proxy.newProxyInstance(com.intellij.openapi.vcs.checkin.CommitInfo::class.java.classLoader,
                            arrayOf(com.intellij.openapi.vcs.checkin.CommitInfo::class.java)) { _, method, _ ->
                            when (method.name) {
                                "getCommitContext" -> context
                                "isVcsCommit" -> true
                                "getCommitMessage", "getCommitActionText" -> "host verification only"
                                "getCommittedChanges", "getAffectedVcses" -> emptyList<Any>()
                                else -> null
                            }
                        } as com.intellij.openapi.vcs.checkin.CommitInfo
                        commitResult = JsonObject().apply { addProperty("status", "running") }
                        ApplicationManager.getApplication().executeOnPooledThread {
                            val result = JsonObject()
                            try {
                                val problem = kotlinx.coroutines.runBlocking {
                                    commitJob = coroutineContext[kotlinx.coroutines.Job]
                                    (handler as com.intellij.openapi.vcs.checkin.CommitCheck).runCheck(info)
                                }
                                result.addProperty("blocked", problem != null)
                                result.addProperty("message", problem?.text)
                                result.addProperty("status", "completed")
                            } catch (error: Throwable) {
                                result.addProperty("status", if (error is kotlinx.coroutines.CancellationException) "cancelled" else "failed")
                                result.addProperty("error", error.toString())
                            }
                            finally { commitJob = null }
                            commitResult = result
                        }
                    }
                }
                "commit-cancel" -> commitJob?.cancel()
                "vcs-enable" -> {
                    require(root!!.startsWith(folder!!.toRealPath()) && Files.isDirectory(root.resolve(".git"))) { "VCS_SCOPE" }
                    com.intellij.openapi.vcs.ProjectLevelVcsManager.getInstance(project).directoryMappings =
                        listOf(com.intellij.openapi.vcs.VcsDirectoryMapping(project.basePath!!, "Git"))
                }
                "commit-ui", "native-commit-checks" -> {
                    val action = com.intellij.openapi.actionSystem.ActionManager.getInstance()
                        .getAction(if (op == "commit-ui") "CheckinProject" else "Vcs.RunCommitChecks")
                    require(action != null) { "COMMIT_ACTION" }
                    val context = if (op == "commit-ui") com.intellij.openapi.actionSystem.impl.SimpleDataContext.getProjectContext(project)
                    else {
                        components().filterIsInstance<com.intellij.openapi.vcs.ui.CommitMessage>()
                            .filter { it.isShowing }.forEach { it.setText("host verification: checks only") }
                        val manager = com.intellij.ide.DataManager.getInstance()
                        val candidates = components().filter { it.isShowing }.map { manager.getDataContext(it) }
                        candidates.firstOrNull {
                            it.getData(com.intellij.openapi.vcs.VcsDataKeys.COMMIT_WORKFLOW_HANDLER) != null
                        } ?: error("COMMIT_CONTEXT: 真实面板尚未提供提交检查上下文")
                    }
                    val event = com.intellij.openapi.actionSystem.AnActionEvent.createFromAnAction(action, null,
                        "OHMateVerification", context)
                    out.addProperty("contextKeys", context.getData(com.intellij.openapi.vcs.VcsDataKeys.COMMIT_WORKFLOW_HANDLER)?.javaClass?.name)
                    out.add("commitContextMethods", com.google.gson.JsonArray().apply {
                        context.getData(com.intellij.openapi.vcs.VcsDataKeys.COMMIT_WORKFLOW_HANDLER)?.javaClass?.methods
                            ?.filter { it.name.matches(Regex("getUi|getPanel|getCommit.*|is.*|run.*")) }
                            ?.forEach { add(it.toGenericString()) }
                    })
                    context.getData(com.intellij.openapi.vcs.VcsDataKeys.COMMIT_WORKFLOW_HANDLER)?.let { handler ->
                        val ui = handler.javaClass.methods.first { it.name == "getUi" }.invoke(handler)
                        out.addProperty("commitUiClass", ui.javaClass.name)
                        out.add("commitUiMethods", com.google.gson.JsonArray().apply {
                            ui.javaClass.methods.filter {
                                it.name.matches(Regex("get.*(Files|Changes|Tree|Inclusion).*|set.*(Files|Changes).*"))
                            }.forEach { add(it.toGenericString()) }
                        })
                        fun included() = listOf("getIncludedChanges", "getIncludedUnversionedFiles").flatMap { name ->
                            (ui.javaClass.methods.first { it.name == name }.invoke(ui) as List<*>).map { it.toString() }
                        }
                        out.addProperty("includedBefore", included().joinToString("\n"))
                        if (input.get("select")?.asBoolean == true) {
                            val trees = components().filterIsInstance<JTree>().filter { it.isShowing && it.javaClass.name.contains("Changes") }
                            val matches = trees.flatMap { tree ->
                                val node = tree.model.root as? javax.swing.tree.DefaultMutableTreeNode
                                node?.depthFirstEnumeration()?.asSequence()?.filterIsInstance<javax.swing.tree.DefaultMutableTreeNode>()
                                    ?.filter { it.userObject.toString().endsWith("Index.ets") }
                                    ?.map { tree to it }?.toList() ?: emptyList()
                            }
                            require(matches.size == 1) { "COMMIT_FILE: ${matches.size} matches" }
                            val (tree, node) = matches.single()
                            tree.selectionPath = javax.swing.tree.TreePath(node.path)
                            tree.javaClass.getMethod("setIncludedChanges", Collection::class.java).invoke(tree, listOf(node.userObject))
                        }
                        out.addProperty("includedAfter", included().joinToString("\n"))
                    }
                    ApplicationManager.getApplication().invokeLater { action.actionPerformed(event) }
                }
                "layout" -> {
                    val tool = ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!
                    input.get("frameWidth")?.asInt?.let { width ->
                        val frame = SwingUtilities.getWindowAncestor(ui().panel)
                        frame.setSize(width, frame.height)
                    }
                    input.get("delta")?.asInt?.let { (tool as com.intellij.openapi.wm.ex.ToolWindowEx).stretchWidth(it) }
                    input.get("height")?.asInt?.let { height ->
                        val frame = SwingUtilities.getWindowAncestor(ui().panel)
                        frame.setSize(frame.width, frame.height + height - ui().panel.height)
                    }
                }
                "drop-content" -> ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.contentManager.removeAllContents(true)
                "bundle" -> {
                    val name = input.get("file")?.asString ?: "quality-bundle.zip"
                    require(Regex("[a-zA-Z0-9-]+\\.zip").matches(name)) { "PATH" }
                    io.ohmate.service.BundleExporter.export(folder!!.resolve(name))
                }
                "open" -> {
                    val target = file()
                    target.refresh(false, false)
                    FileEditorManager.getInstance(project).openFile(target, true)
                }
                "edit" -> {
                    val f = file()
                    require(input.get("file").asString in setOf("entry/src/main/ets/pages/Index.ets", "hvigorfile.ts", "ohmate.config.json5",
                        "oh-package.json5", "entry/src/main/resources/en_US/element/string.json",
                        "entry/src/main/resources/dark/element/color.json")) { "EDIT_SCOPE" }
                    val doc = FileDocumentManager.getInstance().getDocument(f) ?: error("DOCUMENT")
                    WriteCommandAction.runWriteCommandAction(project, "验收输入", null, Runnable { doc.setText(input.get("text").asString) })
                }
                "scan" -> selected(service.scanCurrent())
                "scan-project" -> selected(service.scanProject())
                "discover-cancel" -> {
                    val workers = service.javaClass.getDeclaredField("workers").apply { isAccessible = true }
                        .get(service) as java.util.concurrent.ThreadPoolExecutor
                    val ready = java.util.concurrent.CountDownLatch(2)
                    val release = java.util.concurrent.CountDownLatch(1)
                    val blockers = (0 until 2).map { workers.submit { ready.countDown(); release.await(5, TimeUnit.SECONDS) } }
                    try {
                        require(ready.await(2, TimeUnit.SECONDS)) { "WORKERS_NOT_IDLE" }
                        val previous = service.tasks.toSet()
                        service.scanProject()
                        val task = service.tasks.singleOrNull { it !in previous }
                        out.addProperty("visibleDuringDiscovery", task != null)
                        task?.let { service.cancel(it); out.addProperty("cancelled", it.status == "cancelled") }
                    } finally { release.countDown(); blockers.forEach { it.cancel(true) } }
                }
                "queue-cancel" -> {
                    val workers = service.javaClass.getDeclaredField("workers").apply { isAccessible = true }
                        .get(service) as java.util.concurrent.ThreadPoolExecutor
                    val ready = java.util.concurrent.CountDownLatch(2)
                    val release = java.util.concurrent.CountDownLatch(1)
                    val blockers = (0 until 2).map { workers.submit { ready.countDown(); release.await(5, TimeUnit.SECONDS) } }
                    try {
                        require(ready.await(2, TimeUnit.SECONDS)) { "WORKERS_NOT_IDLE" }
                        val previous = service.tasks.toSet()
                        repeat(30) { service.inspectContext() }
                        out.addProperty("queuePeak", workers.queue.size)
                        val created = service.tasks.filter { it !in previous }
                        out.addProperty("rejected", created.count { it.status == "failed" })
                        created.forEach(service::cancel)
                        out.addProperty("cancelled", created.count { it.status == "cancelled" })
                    } finally { release.countDown(); blockers.forEach { it.cancel(true) } }
                }
                "edit-burst" -> {
                    val f = file()
                    val document = FileDocumentManager.getInstance().getDocument(f) ?: error("DOCUMENT")
                    val original = document.text
                    repeat(input.get("count").asInt.coerceIn(1, 200)) { n ->
                        WriteCommandAction.runWriteCommandAction(project, "连续输入验收", null, Runnable {
                            document.setText(original + "\n// burst $n\n")
                        })
                    }
                    out.addProperty("after", document.text)
                }
                "gc" -> System.gc()
                "context" -> selected(service.inspectContext())
                "project-marker" -> ReadAction.run<RuntimeException> {
                    val f = file()
                    val settings = com.intellij.ide.projectView.ViewSettings.DEFAULT
                    val node = if (f.isDirectory)
                        com.intellij.ide.projectView.impl.nodes.PsiDirectoryNode(project, PsiManager.getInstance(project).findDirectory(f)!!, settings)
                    else com.intellij.ide.projectView.impl.nodes.PsiFileNode(project, PsiManager.getInstance(project).findFile(f)!!, settings)
                    val data = com.intellij.ide.projectView.PresentationData()
                    io.ohmate.ui.QualityProjectDecorator().decorate(node, data)
                    out.addProperty("location", data.locationString)
                    out.addProperty("tooltip", data.tooltip)
                }
                "project-tree" -> {
                    val pane = com.intellij.ide.projectView.ProjectView.getInstance(project).currentProjectViewPane!!
                    val tree = pane.tree
                    input.get("expand")?.asBoolean?.takeIf { it }?.let {
                        var row = 0
                        while (row < tree.rowCount && row < 2000) tree.expandRow(row++)
                    }
                    out.addProperty("rows", (0 until tree.rowCount).take(2000).joinToString("\n") { n ->
                        val value = tree.getPathForRow(n).lastPathComponent
                        val user = (value as? javax.swing.tree.DefaultMutableTreeNode)?.userObject
                        val presentation = (user as? com.intellij.ide.projectView.ProjectViewNode<*>)?.presentation
                        "$value ${value.javaClass.name} user=${user?.javaClass?.name} location=${presentation?.locationString}"
                    })
                }
                "select-product" -> selected(service.selectProduct(input.get("product").asString))
                "docs" -> selected(service.generateDocs())
                "integration" -> selected(service.previewIntegration(input.get("action")?.asString ?: "apply",
                    input.getAsJsonArray("kitModules")?.map { it.asString }))
                "apply-integration" -> selected(service.applyIntegration(
                    input.getAsJsonObject("plan") ?: service.lastResult!!.getAsJsonObject("data")))
                "apply-integration-cancel", "apply-integration-conflict" -> {
                    service.applyIntegration(service.lastResult!!.getAsJsonObject("data"))
                    if (op == "apply-integration-cancel") service.cancel(service.tasks.last())
                    else if (input.get("file")?.asString == ".ohmate/hvigor-plugin.cjs") {
                        val sidecar = LocalFileSystem.getInstance().findFileByNioFile(root!!.resolve(".ohmate/hvigor-plugin.cjs"))!!
                        val bytes = sidecar.contentsToByteArray()
                        bytes[0] = if (bytes[0] == 32.toByte()) 33 else 32
                        ApplicationManager.getApplication().runWriteAction { sidecar.setBinaryContent(bytes) }
                    }
                    else {
                        val document = FileDocumentManager.getInstance().getDocument(
                            LocalFileSystem.getInstance().findFileByNioFile(root!!.resolve("hvigorfile.ts"))!!)!!
                        WriteCommandAction.runWriteCommandAction(project, "接入预览变化验收", null, Runnable {
                            document.setText(document.text + "\n// changed while integration prepared\n")
                        })
                    }
                }
                "arm-integration-exit" -> {
                    require(root!!.startsWith(folder!!.toRealPath()) && root.fileName.toString() == "project-recovery") { "EXIT_SCOPE" }
                    val plan = service.lastResult!!.getAsJsonObject("data")
                    val expected = plan.getAsJsonArray("files").map { it.asJsonObject }
                        .single { it.get("path").asString == ".ohmate/hvigor-plugin.cjs" }.get("newText").asString
                    project.messageBus.connect(this).subscribe(com.intellij.openapi.vfs.VirtualFileManager.VFS_CHANGES,
                        object : com.intellij.openapi.vfs.newvfs.BulkFileListener {
                            override fun after(events: List<com.intellij.openapi.vfs.newvfs.events.VFileEvent>) {
                                if (events.any { it is com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent &&
                                    Path.of(it.path).toRealPath() == root.resolve(".ohmate/hvigor-plugin.cjs") } &&
                                    Files.readString(root.resolve(".ohmate/hvigor-plugin.cjs")) == expected &&
                                    !Files.exists(root.resolve(".ohmate/integration.json"))) {
                                    require(Files.isRegularFile(root.resolve(".ohmate/recovery.json"))) { "JOURNAL_MISSING" }
                                    Files.writeString(folder.resolve("integration-process-exit.json"), JsonObject().apply {
                                        addProperty("pid", ProcessHandle.current().pid())
                                        addProperty("project", root.toString())
                                        addProperty("phase", "package-written-before-record")
                                    }.toString())
                                    Runtime.getRuntime().halt(77)
                                }
                            }
                        })
                }
                "build" -> selected(service.buildProject())
                "sync" -> selected(service.syncProject())
                "save" -> FileDocumentManager.getInstance().saveAllDocuments()
                "profiler" -> {
                    val manager = ToolWindowManager.getInstance(project)
                    out.add("toolWindows", com.google.gson.JsonArray().apply {
                        manager.toolWindowIds.forEach { add(it) }
                    })
                    // 当前宿主同时注册 GPU Profiler；用官方插件描述符的确切 ID。
                    val tool = manager.getToolWindow("Profiler") ?: error("PROFILER_TOOLWINDOW_UNAVAILABLE")
                    tool.show()
                    fun walk(c: Component): List<Component> = listOf(c) +
                        if (c is Container) c.components.flatMap(::walk) else emptyList()
                    out.add("components", com.google.gson.JsonArray().apply {
                        walk(tool.component).forEach { node ->
                            add(JsonObject().apply {
                                addProperty("class", node.javaClass.name)
                                addProperty("width", node.width); addProperty("height", node.height)
                                if (node is JLabel) addProperty("text", node.text?.take(1000))
                            })
                        }
                    })
                }
                "preview-click" -> {
                    val name = "com.huawei.deveco.previewer.ohos.ui.JcefManager"
                    val type = com.intellij.ide.plugins.PluginManagerCore.loadedPlugins.asSequence().mapNotNull {
                        runCatching { it.pluginClassLoader?.loadClass(name) }.getOrNull()
                    }.firstOrNull() ?: error("PREVIEW_BROWSER_UNAVAILABLE")
                    val manager = (type.getMethod("getInstance", com.intellij.openapi.project.Project::class.java)
                        .invoke(null, project) as java.util.Optional<*>).orElseThrow()
                    val panel = type.getMethod("getComponent").invoke(manager) as JComponent
                    fun walk(c: Component): List<Component> = listOf(c) +
                        if (c is Container) c.components.flatMap(::walk) else emptyList()
                    val browser = walk(panel).filterIsInstance<JComponent>().mapNotNull {
                        it.getClientProperty(com.intellij.ui.jcef.JBCefBrowserBase.JBCEFBROWSER_INSTANCE_PROP)
                            as? com.intellij.ui.jcef.JBCefBrowserBase
                    }.distinct().single().cefBrowser
                    val x = input.get("x").asInt; val y = input.get("y").asInt
                    require(x in 0..panel.width && y in 0..panel.height) { "PREVIEW_CLICK_BOUNDS" }
                    val prefix = folder!!.resolve("preview-click-${input.get("id").asString}")
                    browser.devToolsClient.executeDevToolsMethod("Input.dispatchMouseEvent",
                        """{"type":"mousePressed","x":$x,"y":$y,"button":"left","clickCount":1}""")
                        .thenCompose {
                            browser.devToolsClient.executeDevToolsMethod("Input.dispatchMouseEvent",
                                """{"type":"mouseReleased","x":$x,"y":$y,"button":"left","clickCount":1}""")
                        }.whenComplete { value, error ->
                            Files.writeString(Path.of("$prefix.json"), error?.toString() ?: value)
                        }
                }
                "profiler-import" -> {
                    val candidate = folder!!.resolve("cpu-profile.json").toRealPath()
                    require(candidate.startsWith(folder.toRealPath()) && Files.isRegularFile(candidate) &&
                        Files.size(candidate) in 1..8 * 1024 * 1024) { "PROFILE_FILE" }
                    val action = com.intellij.openapi.actionSystem.ActionManager.getInstance()
                        .getAction("Profiler.Import") ?: error("PROFILER_IMPORT_ACTION_UNAVAILABLE")
                    val context = com.intellij.openapi.actionSystem.DataContext { key ->
                        when (key) {
                            com.intellij.openapi.actionSystem.CommonDataKeys.PROJECT.name -> project
                            "filePath" -> candidate.toString()
                            else -> null
                        }
                    }
                    action.actionPerformed(com.intellij.openapi.actionSystem.AnActionEvent.createFromAnAction(
                        action, null, "OHMate isolated CPU profile verification", context))
                    out.addProperty("action", "Profiler.Import")
                    out.addProperty("file", candidate.fileName.toString())
                    out.addProperty("bytes", Files.size(candidate))
                    out.addProperty("limitation", "Action invocation only; rendered import result must be verified.")
                }
                "preview-surface", "profiler-surface" -> {
                    val surfaceName = if (op == "profiler-surface") "profiler-surface" else "preview-surface"
                    val panel = if (op == "profiler-surface") {
                        ToolWindowManager.getInstance(project).getToolWindow("Profiler")!!.component
                    } else {
                        val name = "com.huawei.deveco.previewer.ohos.ui.JcefManager"
                        val type = com.intellij.ide.plugins.PluginManagerCore.loadedPlugins.asSequence().mapNotNull {
                            runCatching { it.pluginClassLoader?.loadClass(name) }.getOrNull()
                        }.firstOrNull() ?: error("PREVIEW_BROWSER_UNAVAILABLE")
                        val manager = (type.getMethod("getInstance", com.intellij.openapi.project.Project::class.java)
                            .invoke(null, project) as java.util.Optional<*>).orElseThrow()
                        type.getMethod("getComponent").invoke(manager) as JComponent
                    }
                    fun walk(c: Component): List<Component> = listOf(c) +
                        if (c is Container) c.components.flatMap(::walk) else emptyList()
                    val nodes = walk(panel)
                    out.add("surface", com.google.gson.JsonArray().apply { nodes.forEach { node ->
                        add(JsonObject().apply {
                            addProperty("class", node.javaClass.name)
                            addProperty("width", node.width); addProperty("height", node.height)
                            addProperty("showing", node.isShowing)
                        })
                    } })
                    val browsers = nodes.filterIsInstance<JComponent>().mapNotNull {
                        it.getClientProperty(com.intellij.ui.jcef.JBCefBrowserBase.JBCEFBROWSER_INSTANCE_PROP)
                            as? com.intellij.ui.jcef.JBCefBrowserBase
                    }.distinct()
                    out.addProperty("browsers", browsers.size)
                    if (browsers.size == 1) {
                        val browser = browsers.single().cefBrowser
                        out.addProperty("url", browser.url.substringBefore('?'))
                        out.addProperty("hasDocument", browser.hasDocument())
                        val prefix = folder!!.resolve("$surfaceName-${input.get("id").asString}")
                        browser.getText { text -> Files.writeString(Path.of("$prefix.txt"), text) }
                        out.addProperty("captureApi", "CefDevToolsClient.Page.captureScreenshot")
                        browser.devToolsClient.executeDevToolsMethod("Runtime.evaluate",
                            """{"expression":"JSON.stringify({readyState:document.readyState,text:document.body.innerText,canvases:Array.from(document.querySelectorAll('canvas'),c=>({width:c.width,height:c.height}))})","returnByValue":true}""")
                            .whenComplete { value, error ->
                                if (error != null) Files.writeString(Path.of("$prefix.error.txt"), error.toString())
                                else Files.writeString(Path.of("$prefix.dom.json"), value)
                            }
                        browser.devToolsClient.executeDevToolsMethod("Page.captureScreenshot",
                            """{"format":"png","fromSurface":true,"captureBeyondViewport":false}""").whenComplete { value, error ->
                            if (error != null) Files.writeString(Path.of("$prefix.error.txt"), error.toString())
                            else {
                                try {
                                    val encoded = JsonParser.parseString(value).asJsonObject.get("data").asString
                                    require(encoded.length <= 24 * 1024 * 1024) { "PREVIEW_CAPTURE_SIZE" }
                                    Files.write(Path.of("$prefix.png"), java.util.Base64.getDecoder().decode(encoded))
                                } catch (failure: Exception) {
                                    Files.writeString(Path.of("$prefix.error.txt"), failure.toString())
                                }
                            }
                        }
                    }
                }
                "reset-preview-fixture" -> {
                    val relative = input.get("file").asString
                    require(relative.matches(Regex("entry/src/main/ets/ohmate_examples/OHMate_[a-f0-9]{12}\\.ets"))) { "PREVIEW_FIXTURE_PATH" }
                    val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root!!.resolve(relative))
                    if (file != null) {
                        FileEditorManager.getInstance(project).closeFile(file)
                        WriteCommandAction.runWriteCommandAction(project) { file.delete(this) }
                    }
                }
                "command" -> {
                    val field = ui().panel.composer.command
                    require(field.isShowing) { "COMMAND_FIELD" }
                    field.text = input.get("text").asString
                    val key = field.inputMap.get(KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_ENTER, java.awt.event.InputEvent.META_DOWN_MASK))
                    field.actionMap.get(key).actionPerformed(java.awt.event.ActionEvent(field, 0, "Cmd+Enter"))
                }
                "navigate", "navigate-key" -> {
                    val list = ui().panel.result.findings
                    require(list.model.size > 0 && list.isShowing) { "FINDING_LIST" }
                    list.selectedIndex = input.get("index")?.asInt ?: 0
                    if (op == "navigate-key") {
                        val action = list.inputMap.get(KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_ENTER, 0))
                        list.actionMap.get(action).actionPerformed(java.awt.event.ActionEvent(list, 0, "Enter"))
                    } else list.mouseListeners.forEach { it.mouseClicked(java.awt.event.MouseEvent(list,
                        java.awt.event.MouseEvent.MOUSE_CLICKED, System.currentTimeMillis(), 0, 1, 1, 2, false)) }
                }
                "export" -> {
                    val format = input.get("format").asString
                    require(format in setOf("json", "md", "html")) { "FORMAT" }
                    service.exportResult(service.lastResult!!.deepCopy(), folder!!.resolve("export.$format"), format)
                }
                "tab" -> {
                    if (input.get("text").asString == "任务") ui().showHistory()
                    else if (input.get("text").asString == "结果" && ui().state.selectedTask == null) ui().back()
                    else {
                        ui().back()
                        val id = when (input.get("text").asString) { "结果" -> "ohmate.show-result"; "Evidence" -> "ohmate.show-evidence"; else -> "ohmate.show-reader" }
                        uiComponents().filterIsInstance<AbstractButton>().single { it.name == id }.doClick()
                    }
                }
                "cancel" -> service.tasks.lastOrNull { it.status in setOf("queued", "running") }?.let(service::cancel)
                "crash" -> selected(service.runTask("验收 Crash", "crash", JsonObject().apply { addProperty("importPath", folder!!.resolve("crash.log").toString()) }))
                "crash-issue" -> selected(service.runTask("验收问题包", "crash", JsonObject().apply { addProperty("importPath", folder!!.resolve("crash-issue.zip").toString()) }))
                "undo" -> UndoManager.getInstance(project).undo(FileEditorManager.getInstance(project).selectedEditor)
                "redo" -> UndoManager.getInstance(project).redo(FileEditorManager.getInstance(project).selectedEditor)
                "undo-start", "redo-start" -> ApplicationManager.getApplication().invokeLater({
                    val manager = UndoManager.getInstance(project)
                    val editor = if (input.get("global")?.asBoolean == true) null
                        else FileEditorManager.getInstance(project).selectedEditor
                    if (op == "undo-start") manager.undo(editor) else manager.redo(editor)
                }, ModalityState.nonModal())
                "stale-fix" -> pendingFix!!.let { (descriptor, fix) -> fix.applyFix(project, descriptor) }
                "inspect", "preview", "fix" -> {
                    val f = file()
                    val descriptors = ReadAction.compute<Array<com.intellij.codeInspection.ProblemDescriptor>, RuntimeException> {
                        val psi = PsiManager.getInstance(project).findFile(f) ?: error("PSI")
                        val holder = ProblemsHolder(InspectionManager.getInstance(project), psi, true)
                        OhmateInspection().buildVisitor(holder, true).visitFile(psi)
                        holder.resultsArray
                    }
                    out.addProperty("problems", descriptors.size)
                    out.addProperty("descriptions", descriptors.joinToString("\n") { it.descriptionTemplate })
                    if (op != "inspect") {
                        val descriptor = descriptors.first { it.fixes?.any { fix -> fix is SafeLocalQuickFix } == true }
                        val fix = descriptor.fixes!!.first { it is SafeLocalQuickFix } as SafeLocalQuickFix
                        pendingFix = descriptor to fix
                        val before = FileDocumentManager.getInstance().getDocument(f)!!.text
                        if (op == "preview") out.addProperty("previewClass", ReadAction.compute<String, RuntimeException> {
                            fix.generatePreview(project, descriptor).javaClass.name
                        }) else fix.applyFix(project, descriptor)
                        val after = FileDocumentManager.getInstance().getDocument(f)!!.text
                        out.addProperty("before", before); out.addProperty("after", after)
                    }
                }
                else -> require(op in setOf("state", "click", "open-project")) { "OP" }
            }
        }
        out.addProperty("windows", Window.getWindows().filter { it.isDisplayable }.joinToString("\n") {
            "${it.javaClass.name} ${it.width}x${it.height} showing=${it.isShowing} ${(it as? java.awt.Frame)?.title ?: (it as? java.awt.Dialog)?.title ?: ""}"
        })
        // 按钮信息独立于有界富文本快照，长报告/历史不能遮掉模态操作目标。
        out.add("visibleButtons", com.google.gson.JsonArray().apply {
            components().filterIsInstance<AbstractButton>().filter { it.isShowing }.forEach { button ->
                add(JsonObject().apply {
                    addProperty("name", button.name); addProperty("text", button.text)
                    addProperty("enabled", button.isEnabled)
                })
            }
        })
        out.addProperty("controls", components().mapNotNull {
            when (it) {
                is AbstractButton -> "${it.javaClass.simpleName}: ${it.text} enabled=${it.isEnabled} showing=${it.isShowing}"
                is JLabel -> it.text?.takeIf { s -> s.isNotBlank() }?.let { s -> "Label: $s" }
                is JTextComponent -> it.text?.take(12000)?.let { s -> "${it.javaClass.simpleName}: $s" }
                is JList<*> -> "List: " + (0 until it.model.size).joinToString("\n") { n -> it.model.getElementAt(n).toString() }.take(12000)
                else -> null
            }
        }.joinToString("\n").take(100000))
        if (project != null && !project.isDisposed) {
            val service = OhmateProjectService.get(project)
            val history = com.intellij.history.LocalHistory.getInstance()
            out.addProperty("localHistory", listOf("hvigorfile.ts", ".ohmate", ".ohmate/integration.json", ".ohmate/hvigor-plugin.cjs")
                .joinToString("\n") { name ->
                    val f = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root!!.resolve(name))
                    "$name: ${f?.let(history::isUnderControl)}"
                })
            out.addProperty("bridge", service.bridge.state)
            out.add("commit", commitResult)
            val listenerField = service.javaClass.getDeclaredField("listeners").apply { isAccessible = true }
            out.addProperty("subscriptions", (listenerField.get(service) as Collection<*>).size)
            for (name in listOf("waiting", "running")) {
                val field = service.javaClass.getDeclaredField(name).apply { isAccessible = true }
                out.addProperty(name + "Count", (field.get(service) as Map<*, *>).size)
            }
            val workers = service.javaClass.getDeclaredField("workers").apply { isAccessible = true }.get(service) as java.util.concurrent.ThreadPoolExecutor
            out.addProperty("workerQueue", workers.queue.size)
            val bridgePending = service.bridge.javaClass.getDeclaredField("pending").apply { isAccessible = true }.get(service.bridge) as Map<*, *>
            out.addProperty("bridgePending", bridgePending.size)
            out.addProperty("contentCount", ToolWindowManager.getInstance(project).getToolWindow("OHMate")?.contentManager?.contentCount)
            out.addProperty("toolWidth", ToolWindowManager.getInstance(project).getToolWindow("OHMate")?.component?.width)
            out.addProperty("bridgePid", service.bridge.pid)
            out.addProperty("cache", service.cache.size)
            out.addProperty("memoryBytes", Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory())
            out.addProperty("threads", Thread.getAllStackTraces().keys.filter { it.name.startsWith("OHMate") }.joinToString("\n") { it.name })
            out.addProperty("tasks", service.tasks.joinToString("\n"))
            out.add("taskDetails", com.google.gson.JsonArray().apply { service.tasks.forEach { task ->
                add(JsonObject().apply {
                    addProperty("type", task.type); addProperty("status", task.status); addProperty("message", task.message)
                    task.result?.let { addProperty("inputEligible", service.findingEligible(it)) }
                    task.uiMutationMs?.let { addProperty("uiMutationMs", it) }
                    task.childPid?.let { addProperty("childPid", it) }
                })
            } })
            out.addProperty("archives", service.tasks.count { it.archived })
            out.addProperty("disposed", project.isDisposed)
            out.addProperty("preferences", io.ohmate.service.OhmatePreferences.get(project).state.toString())
            out.add("projectContext", service.projectContext)
            out.add("lastResult", service.lastResult)
            if (ToolWindowManager.getInstance(project).getToolWindow("OHMate")?.contentManager?.contentCount == 1) {
                val controller = ui()
                out.add("ui", JsonObject().apply {
                    addProperty("page", controller.panel.page)
                    addProperty("selectedIndex", service.tasks.indexOf(controller.state.selectedTask))
                    addProperty("type", controller.state.selectedTask?.type)
                    addProperty("status", controller.panel.result.status.text)
                    addProperty("reportId", controller.state.report?.get("runId")?.asString)
                    addProperty("draft", controller.panel.composer.command.text)
                    addProperty("submission", controller.panel.composer.submissionText())
                    addProperty("selectedFile", controller.panel.composer.selectedFile)
                    addProperty("locale", io.ohmate.ui.WorkbenchText.locale.toLanguageTag())
                    add("toolbar", com.google.gson.JsonArray().apply { nativeActions().forEach { button ->
                        val action = button.action as io.ohmate.ui.WorkbenchTitleAction
                        add(JsonObject().apply {
                            addProperty("id", action.actionId); addProperty("visible", button.isShowing)
                            addProperty("label", action.templatePresentation.text)
                            addProperty("width", button.width); addProperty("height", button.height)
                            addProperty("visibleWidth", button.visibleRect.width); addProperty("visibleHeight", button.visibleRect.height)
                        })
                    } })
                    addProperty("keepHeaderVisible", ToolWindowManager.getInstance(project).getToolWindow("OHMate")!!.component
                        .getClientProperty(com.intellij.openapi.wm.impl.content.ToolWindowContentUi.DONT_HIDE_TOOLBAR_IN_HEADER) == true)
                    add("toolbarParents", com.google.gson.JsonArray().apply { nativeActions().take(1).forEach { button ->
                        var ancestor: Component? = button
                        while (ancestor != null) {
                            val current = ancestor
                            add("${current.javaClass.name} ${current.width}x${current.height} showing=${current.isShowing}")
                            ancestor = current.parent
                        }
                    } })
                    add("settingsTabs", com.google.gson.JsonArray().apply {
                        uiComponents().filterIsInstance<JTabbedPane>().forEach { tabs ->
                            (0 until tabs.tabCount).forEach { add(tabs.getTitleAt(it)) }
                        }
                    })
                    addProperty("error", controller.panel.composer.error.text)
                    addProperty("settingsError", controller.panel.preferences.error.text)
                    addProperty("settingsSummary", controller.panel.preferences.summary.text)
                    addProperty("settingsDirty", controller.panel.preferences.dirty())
                    addProperty("settingsModelCount", controller.panel.preferences.draft().models.size)
                    addProperty("rendererComponents", uiComponents().filterIsInstance<CellRendererPane>().sumOf { it.componentCount })
                    addProperty("caret", controller.panel.result.reader.caretPosition)
                    addProperty("reference", controller.panel.composer.reference.text)
                    addProperty("findingCount", controller.panel.result.findings.model.size)
                    addProperty("findingId", controller.panel.result.findings.selectedValue?.id)
                    addProperty("readerText", controller.panel.result.reader.document.let { it.getText(0, it.length) })
                    add("conversation", com.google.gson.JsonArray().apply {
                        uiComponents().filterIsInstance<JEditorPane>().filter { it.name?.startsWith("ohmate.conversation-") == true }.forEach { pane ->
                            add(JsonObject().apply {
                                addProperty("name", pane.name); addProperty("visible", pane.isShowing)
                                addProperty("text", pane.document.let { it.getText(0, it.length).take(16000) })
                            })
                        }
                    })
                    addProperty("scale", com.intellij.ide.ui.UISettings.getInstance().currentIdeScale)
                    addProperty("send", controller.panel.composer.send.text)
                    addProperty("tools", controller.panel.preferences.tools.text)
                    addProperty("documentCount", controller.panel.documents.symbols.model.size)
                    addProperty("documentStatus", controller.panel.documents.status.text)
                    addProperty("documentText", controller.panel.documents.reader.document.let { it.getText(0, it.length) })
                    addProperty("documentDetail", controller.panel.documents.reader.isShowing)
                    addProperty("models", (0 until controller.panel.composer.model.itemCount).joinToString("|") { controller.panel.composer.model.getItemAt(it).toString() })
                    addProperty("activeModel", (controller.panel.composer.model.selectedItem as? io.ohmate.service.OhmatePreferences.ModelOptions)?.id)
                    addProperty("product", io.ohmate.service.OhmatePreferences.get(project).state.product)
                    addProperty("completions", components().filterIsInstance<JList<*>>().firstOrNull { it.name == "ohmate.completions" && it.isShowing }
                        ?.let { list -> (0 until list.model.size).joinToString("\n") { list.model.getElementAt(it).toString() } } ?: "")
                    addProperty("commandFocused", controller.panel.composer.command.isFocusOwner)
                    addProperty("focusOwner", java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner?.javaClass?.name)
                    addProperty("hostActive", SwingUtilities.getWindowAncestor(controller.panel)?.isActive == true)
                    addProperty("resultScrolls", uiComponents().filterIsInstance<JScrollPane>().count { it.name == "ohmate.result-scroll" })
                    add("bounds", com.google.gson.JsonArray().apply {
                        uiComponents().filterIsInstance<JComponent>().filter { it.name?.startsWith("ohmate.") == true && it.isShowing }.forEach { c ->
                            val p = SwingUtilities.convertPoint(c, 0, 0, controller.panel)
                            add(JsonObject().apply {
                                addProperty("name", c.name); addProperty("x", p.x); addProperty("y", p.y)
                                addProperty("width", c.width); addProperty("height", c.height)
                                addProperty("visibleWidth", c.visibleRect.width); addProperty("visibleHeight", c.visibleRect.height)
                            })
                        }
                    })
                    addProperty("width", controller.panel.width); addProperty("height", controller.panel.height)
                })
                if (input.get("screenshot")?.asBoolean == true && controller.panel.width > 0 && controller.panel.height > 0) {
                    val panel = controller.panel
                    val buffer = BufferedImage(panel.width, panel.height, BufferedImage.TYPE_INT_ARGB)
                    val g = buffer.createGraphics(); panel.printAll(g); g.dispose()
                    ImageIO.write(buffer, "png", folder!!.resolve("${input.get("id").asString}-workbench.png").toFile())
                }
            }
            FileEditorManager.getInstance(project).selectedFiles.firstOrNull()?.let {
                out.addProperty("selectedFile", it.path)
                out.addProperty("document", FileDocumentManager.getInstance().getCachedDocument(it)?.text)
            }
        }
        if (input.get("screenshot")?.asBoolean == true) Window.getWindows().filter { it.isShowing && it.width > 0 && it.height > 0 }.forEachIndexed { n, window ->
            val buffer = BufferedImage(window.width, window.height, BufferedImage.TYPE_INT_ARGB)
            val graphics = buffer.createGraphics()
            window.printAll(graphics); graphics.dispose()
            ImageIO.write(buffer, "png", folder!!.resolve("${input.get("id").asString}-$n.png").toFile())
        }
        return out
    }
    override fun dispose() { executor.shutdownNow() }
}
