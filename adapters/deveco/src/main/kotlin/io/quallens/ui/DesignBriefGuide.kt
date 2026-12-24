package io.quallens.ui

/** UI 设计输入区的模板与确定性完整性检查；模板是引导，不强制用户逐项填写。 */
object DesignBriefGuide {
    private val pageHints = Regex("首页|列表|详情|表单|仪表盘|工作台|设置|个人中心|我的|引导|登录|注册|订单|购物车|消息|通知|搜索|结果|编辑|创建|发布|统计|分析|看板|日历|任务|设备|告警|门店|课程|商品|客户|员工|审批|报表|home|list|detail|form|dashboard|settings|profile|onboarding|login|register|order|cart|message|notification|search|result|edit|create|publish|analytics|calendar|task|device|alert|store|course|product|customer|employee|approval|report", RegexOption.IGNORE_CASE)
    private val pageFlow = Regex("整套|全流程|多页|页面流程|→|->|首页.*列表|列表.*详情|详情.*设置|full flow|multi-page|page flow|home.*list|list.*detail|detail.*settings", RegexOption.IGNORE_CASE)

    private fun deviceLabel(value: String): String = when (value) {
        "phone" -> WorkbenchText.text("手机", "Phone")
        "foldable" -> WorkbenchText.text("折叠屏", "Foldable")
        "tablet" -> WorkbenchText.text("平板", "Tablet")
        "pc", "desktop" -> WorkbenchText.text("电脑", "PC")
        else -> value
    }

    private fun styleLabel(value: String): String = when (value) {
        "native" -> WorkbenchText.text("原生简洁", "Native")
        "spatial" -> WorkbenchText.text("空间层次", "Spatial")
        "professional" -> WorkbenchText.text("专业工具", "Professional")
        "immersive" -> WorkbenchText.text("沉浸深色", "Immersive")
        else -> value
    }

    private fun themeLabel(value: String): String = when (value) {
        "system" -> WorkbenchText.text("跟随系统", "System")
        "light" -> WorkbenchText.text("浅色", "Light")
        "dark" -> WorkbenchText.text("深色", "Dark")
        else -> value
    }

    private fun devices(options: DesignComposerOptions): List<String> =
        options.devices.ifEmpty { mutableListOf("phone") }

    fun template(options: DesignComposerOptions): String {
        val all = listOf("phone", "foldable", "tablet", "pc").joinToString(" / ", transform = ::deviceLabel)
        val selected = devices(options).joinToString(" + ", transform = ::deviceLabel)
        val pageHint = when (options.scope) {
            "suite" -> WorkbenchText.text(
                "整套：请逐页描述页面名称、目标、核心内容、关键操作和页面顺序",
                "Full flow: describe each page name, goal, key content, key actions and order")
            "single" -> WorkbenchText.text(
                "单页：请描述页面名称、目标、核心内容、关键操作",
                "Single page: describe the page name, goal, key content and key actions")
            else -> WorkbenchText.text(
                "单页或整套：请描述页面名称、目标、核心内容、关键操作；如果是完整应用，请列出页面顺序",
                "Single page or full flow: describe the page name, goal, key content and key actions; list the page order for a complete app")
        }
        return listOf(
            WorkbenchText.text("【产品/场景】例如：门店设备管理", "[Product/Scenario] e.g. store device management"),
            WorkbenchText.text("【目标用户】例如：门店店长", "[Target users] e.g. store managers"),
            WorkbenchText.text("【支持设备】$all（可多选；当前：$selected）", "[Supported devices] $all (multi-select; current: $selected)"),
            WorkbenchText.text("【页面描述】$pageHint", "[Page description] $pageHint"),
            WorkbenchText.text("【风格/主题】${styleLabel(options.style)}；${themeLabel(options.theme)}",
                "[Style/Theme] ${styleLabel(options.style)}; ${themeLabel(options.theme)}"),
            WorkbenchText.text("【约束】例如：必须保留的品牌元素、不要出现的页面、数据仅作示例等",
                "[Constraints] e.g. brand elements to keep, pages to avoid, sample-data only")
        ).joinToString("\n")
    }

    private fun lineValue(text: String, zhField: String, enField: String): String {
        val match = Regex("(?:【${Regex.escape(zhField)}】|\\[${Regex.escape(enField)}\\])([^\\n]*)").find(text) ?: return ""
        val value = match.groupValues[1].trim()
        return if (Regex("^(例如|例|如|请|单页：|整套：|单页或整套：|e\\.g\\.|single page:|full flow:|single page or full flow:)",
                RegexOption.IGNORE_CASE).containsMatchIn(value)) "" else value
    }

    fun missing(prompt: String, options: DesignComposerOptions): List<String> {
        val text = prompt.trim()
        if (text.isEmpty()) return listOf(
            WorkbenchText.text("产品/场景", "product/scenario"),
            WorkbenchText.text("目标用户或使用场景", "target users or scenario"),
            WorkbenchText.text("页面描述", "page description"))
        val templateMode = Regex("【产品/场景】|【目标用户】|【支持设备】|【页面描述】|\\[Product/Scenario\\]|\\[Target users\\]|\\[Supported devices\\]|\\[Page description\\]",
            RegexOption.IGNORE_CASE).containsMatchIn(text)
        val product = lineValue(text, "产品/场景", "Product/Scenario")
        val target = lineValue(text, "目标用户", "Target users")
        val pageDescription = lineValue(text, "页面描述", "Page description")
        val body = if (templateMode) text.replace(Regex("【[^】]+】[^\\n]*"), "").replace(Regex("\\[[^\\]]+\\][^\\n]*"), "").trim() else text
        val detail = if (templateMode) "$pageDescription\n$body" else text
        val missing = mutableListOf<String>()
        val productPattern = Regex("产品|场景|应用|平台|系统|门店|设备|订单|课程|商城|工具|管理|服务|工作台|看板|为.{0,12}(设计|打造)|product|app|application|platform|system|store|device|order|course|shop|tool|service|dashboard|for .{0,24}(design|build)", RegexOption.IGNORE_CASE)
        val targetPattern = Regex("用户|面向|场景|目标|店长|员工|客户|开发者|学生|管理员|居民|人群|为.{0,12}(设计|打造|做|生成)|user|manager|admin|developer|student|customer|staff|resident|audience|for .{0,24}(design|build)", RegexOption.IGNORE_CASE)
        val pageTypePattern = Regex("首页|列表|详情|表单|仪表盘|设置|引导|工作台|个人中心|概览|登录|注册|home|list|detail|form|dashboard|settings|onboarding|profile|login|register", RegexOption.IGNORE_CASE)
        val taskPattern = Regex("登录|注册|管理|查看|创建|编辑|筛选|搜索|下单|预约|记录|处理|监控|配置|设置|提交|浏览|选择|完成|追踪|分析|购买|log.?in|sign.?in|register|manage|view|create|edit|filter|search|order|book|record|handle|monitor|configure|submit|browse|select|complete|track|analy", RegexOption.IGNORE_CASE)
        val contentPattern = Regex("列表|卡片|详情|表单|图表|状态|数据|告警|订单|设备|消息|任务|内容|入口|按钮|导航|页|指标|时间线|商品|客户|员工|课程|list|card|detail|form|chart|status|data|alert|order|device|message|task|content|entry|button|navigation|page|metric|timeline|product|customer|employee|course", RegexOption.IGNORE_CASE)
        val hasProduct = if (templateMode) product.isNotBlank() || productPattern.containsMatchIn(detail) || pageDescription.length >= 12
            else text.length >= 12 && (productPattern.containsMatchIn(text) || pageTypePattern.containsMatchIn(text))
        if (!hasProduct) missing += WorkbenchText.text("产品/场景", "product/scenario")
        val hasTarget = if (templateMode) target.isNotBlank() || targetPattern.containsMatchIn(detail) else targetPattern.containsMatchIn(text)
        if (!hasTarget) missing += WorkbenchText.text("目标用户或使用场景", "target users or scenario")
        if (options.pageType == "auto" && !pageTypePattern.containsMatchIn(detail) && !pageHints.containsMatchIn(detail))
            missing += WorkbenchText.text("页面类型", "page type")
        if (!taskPattern.containsMatchIn(detail)) missing += WorkbenchText.text("核心任务或操作", "core task or action")
        if (!contentPattern.containsMatchIn(detail)) missing += WorkbenchText.text("关键内容或数据", "key content or data")
        if (templateMode && pageDescription.isBlank() && !pageHints.containsMatchIn(detail))
            missing += WorkbenchText.text("页面描述", "page description")
        if (devices(options).isEmpty()) missing += WorkbenchText.text("支持设备", "supported devices")
        val scope = options.scope
        val suite = scope == "suite" || (scope == "auto" && (pageHints.findAll(detail).map { it.value.lowercase() }.toSet().size >= 2 || pageFlow.containsMatchIn(detail)))
        if (templateMode && suite && pageDescription.isBlank()) {
            val names = pageHints.findAll(detail).map { it.value.lowercase() }.toSet()
            if (names.size < 2 && !pageFlow.containsMatchIn(detail))
                missing += WorkbenchText.text("页面清单或流程（整套至少 2 页）", "page list or flow (at least 2 pages)")
        }
        return missing
    }

    fun guidance(missing: List<String>): String = WorkbenchText.text(
        "还需要补充：${missing.joinToString("、")}。也可以直接描述应用，我会自行规划页面。",
        "Still needed: ${missing.joinToString(", ")}. You can also describe the app directly and I will plan the pages.")

    fun styleLabelText(value: String): String = styleLabel(value)
    fun themeLabelText(value: String): String = themeLabel(value)
    fun deviceLabelText(value: String): String = deviceLabel(value)
    fun paletteLabelText(value: String): String = when (value) {
        "harmony" -> WorkbenchText.text("鸿蒙蓝", "Harmony blue")
        "sea-blue" -> WorkbenchText.text("海盐蓝", "Sea blue")
        "teal" -> WorkbenchText.text("青黛", "Teal")
        "amber" -> WorkbenchText.text("琥珀", "Amber")
        "coral" -> WorkbenchText.text("珊瑚", "Coral")
        "jade" -> WorkbenchText.text("翡翠", "Jade")
        "custom" -> WorkbenchText.text("自定义", "Custom")
        else -> value
    }

    /** 对话内需求卡的结构化草稿；提交时仍序列化为既有的模板文本与 DesignComposerOptions。 */
    data class BriefDraft(
        var product: String = "",
        var users: String = "",
        var description: String = "",
        var constraints: String = "",
        var revisionText: String = "",
        var options: DesignComposerOptions = DesignComposerOptions()
    ) {
        val revising: Boolean get() = options.targetPageId != null
        fun copyDeep(): BriefDraft = BriefDraft(product, users, description, constraints, revisionText,
            options.copy(devices = options.devices.toMutableList()))
        fun allDevicesSelected(): List<String> = options.devices.toMutableList()
    }

    fun prompt(draft: BriefDraft): String {
        if (draft.product.isBlank() && draft.users.isBlank()) return listOf(draft.description.trim(),
            draft.constraints.trim().takeIf { it.isNotBlank() }?.let { WorkbenchText.text("约束：", "Constraints: ") + it }.orEmpty())
            .filter { it.isNotBlank() }.joinToString("\n")
        val options = draft.options
        val all = listOf("phone", "foldable", "tablet", "pc").joinToString(" / ", transform = ::deviceLabel)
        val selected = devices(options).joinToString(" + ", transform = ::deviceLabel)
        val deviceHint = if (WorkbenchText.isChinese) "$all（可多选；当前：$selected）" else "$all (multi-select; current: $selected)"
        val lines = mutableListOf(
            WorkbenchText.text("【产品/场景】", "[Product/Scenario] ") + draft.product.trim(),
            WorkbenchText.text("【目标用户】", "[Target users] ") + draft.users.trim(),
            WorkbenchText.text("【支持设备】", "[Supported devices] ") + deviceHint,
            WorkbenchText.text("【页面描述】", "[Page description] ") + draft.description.trim(),
            WorkbenchText.text("【风格/主题】", "[Style/Theme] ") + styleLabel(options.style) + "；" + themeLabel(options.theme)
        )
        if (draft.constraints.isNotBlank()) lines += WorkbenchText.text("【约束】", "[Constraints] ") + draft.constraints.trim()
        return lines.joinToString("\n")
    }

    fun missing(draft: BriefDraft): List<String> {
        if (draft.revising) return if (draft.revisionText.isBlank()) listOf(WorkbenchText.text("修改要求", "what to change")) else emptyList()
        return missing(prompt(draft), draft.options)
    }

    fun missingField(missing: List<String>, field: String): Boolean = missing.any { label ->
        when (field) {
            "product" -> label.contains("产品") || label.contains("product", true) || label.contains("scenario", true)
            "users" -> label.contains("用户") || label.contains("target", true) || label.contains("scenario", true)
            "description" -> label.contains("页面") || label.contains("page", true) || label.contains("任务", true) ||
                label.contains("内容", true) || label.contains("task", true) || label.contains("content", true)
            "revision" -> label.contains("修改") || label.contains("change", true)
            else -> false
        }
    }
}
