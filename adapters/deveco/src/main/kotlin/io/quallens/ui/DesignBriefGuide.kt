package io.quallens.ui

/** 输入区先做一次确定性完整性检查，避免空泛需求直接进入生成。 */
object DesignBriefGuide {
    fun missing(prompt: String, options: DesignComposerOptions): List<String> {
        val text = prompt.trim()
        val missing = mutableListOf<String>()
        if (!Regex("用户|面向|场景|目标|店长|员工|客户|开发者|学生|管理员|人群|为.{0,12}(设计|打造)", RegexOption.IGNORE_CASE)
                .containsMatchIn(text)) missing += WorkbenchText.text("目标用户或使用场景", "target users or scenario")
        if (options.pageType == "auto" && !Regex("首页|列表|详情|表单|仪表盘|设置|引导|工作台|个人中心|概览")
                .containsMatchIn(text)) missing += WorkbenchText.text("页面类型", "page type")
        if (!Regex("管理|查看|创建|编辑|筛选|搜索|下单|预约|记录|处理|监控|配置|设置|提交|浏览|选择|完成|追踪|分析",
                RegexOption.IGNORE_CASE).containsMatchIn(text)) missing += WorkbenchText.text("核心任务或操作", "core task or action")
        if (!Regex("列表|卡片|详情|表单|图表|状态|数据|告警|订单|设备|消息|任务|内容|入口|按钮|导航|页|指标|时间线",
                RegexOption.IGNORE_CASE).containsMatchIn(text)) missing += WorkbenchText.text("关键内容或数据", "key content or data")
        return missing
    }

    fun guidance(missing: List<String>): String = WorkbenchText.text(
        "还需要补充：${missing.joinToString("、")}。例如：为门店店长设计一个设备管理首页，展示在线状态、告警和处理入口。",
        "Still needed: ${missing.joinToString(", ")}. Example: design a device management home for store managers, showing online status, alerts and quick actions.")
}
