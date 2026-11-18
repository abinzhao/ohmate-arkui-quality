package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.application.ApplicationManager
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensProjectService
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Dimension
import javax.swing.JLabel
import javax.swing.JOptionPane
import javax.swing.JPanel
import javax.swing.ScrollPaneConstants

/** 规则依据原文：按技能ID与章节名读取内置知识快照；只在本地展示，不联网、不执行脚本。 */
class RuleSourceController(private val service: QualLensProjectService, private val parent: Component,
                           private val failure: (String) -> Unit) {
    private val window = 160
    private val maxPages = 4

    fun open(finding: JsonObject) {
        val source = finding.getAsJsonObject("ruleSource")
        val skill = source?.get("skill")?.asString
        val path = source?.get("path")?.asString
        val section = source?.get("section")?.asString.orEmpty()
        if (skill.isNullOrBlank() || path.isNullOrBlank()) {
            failure(WorkbenchText.text("该发现没有技能来源。", "This finding has no skill source."))
            return
        }
        read(skill, path, section, 1, 1)
    }

    private fun read(skill: String, path: String, section: String, start: Int, page: Int) {
        service.skillSource(skill, path, start, start + window - 1).whenComplete { result, error ->
            ApplicationManager.getApplication().invokeLater {
                if (error != null) {
                    failure(WorkbenchText.localize(error.cause?.message ?: error.message ?: "读取依据失败"))
                    return@invokeLater
                }
                val text = result?.get("text")?.asString.orEmpty()
                val first = result?.get("startLine")?.asInt ?: start
                val last = result?.get("endLine")?.asInt ?: start
                val total = result?.get("totalLines")?.asInt ?: last
                val located = matches(text, section)
                if (!located && last < total && page < maxPages) {
                    read(skill, path, section, last + 1, page + 1)
                    return@invokeLater
                }
                show(skill, path, section, result, located, page)
            }
        }
    }

    /** 章节名可能是英文短句或中文短语：只要求最长实词出现在窗口内，避免逐字匹配失败。 */
    private fun matches(text: String, section: String): Boolean {
        if (section.isBlank()) return true
        val tokens = section.split(Regex("[\\s/、，,;；:：()（）\\[\\]【】]+")).filter { it.length >= 3 }
        val needle = tokens.maxByOrNull { it.length }?.lowercase() ?: return true
        return text.lowercase().contains(needle)
    }

    private fun show(skill: String, path: String, section: String, result: JsonObject?, located: Boolean, page: Int) {
        val first = result?.get("startLine")?.asInt ?: 1
        val last = result?.get("endLine")?.asInt ?: 1
        val total = result?.get("totalLines")?.asInt ?: last
        val body = result?.get("text")?.asString.orEmpty()
        val area = JBTextArea(body).apply {
            name = "quallens.rule-source-text"
            isEditable = false; lineWrap = false
            font = java.awt.Font(java.awt.Font.MONOSPACED, java.awt.Font.PLAIN, WorkbenchStyles.font(10f).size)
            foreground = WorkbenchStyles.text; background = WorkbenchStyles.surface
            caretPosition = 0
        }
        val scroll = JBScrollPane(area).apply {
            name = "quallens.rule-source-scroll"
            preferredSize = Dimension(JBUI.scale(760), JBUI.scale(520))
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_AS_NEEDED
            border = JBUI.Borders.empty()
        }
        val header = JLabel(buildString {
            append(skill).append(" · ").append(path)
            if (section.isNotBlank()) append("\n").append(section)
            append("\nL").append(first).append("–L").append(last).append(" / ").append(total)
            if (!located) append(WorkbenchText.text(
                "\n未在已读取范围内定位到章节名；可继续阅读下方原文。",
                "\nThe section name was not found in the read range; continue reading below."))
        }).apply {
            font = WorkbenchStyles.font(9.5f)
            foreground = WorkbenchStyles.muted
            name = "quallens.rule-source-header"
        }
        val content = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
            isOpaque = false
            add(header, BorderLayout.NORTH)
            add(scroll, BorderLayout.CENTER)
        }
        JOptionPane.showMessageDialog(parent, content,
            WorkbenchText.text("规则依据原文", "Rule source"), JOptionPane.PLAIN_MESSAGE)
    }
}
