package io.quallens.actions

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.quallens.ui.WorkbenchController

/**
 * 工具窗内容由宿主按需创建；动作通过这个服务拿到当前工作台实例。
 * 实例被释放后由 `isDisposed` 判断，动作回落到“打开工作台”。
 */
class QualLensWorkbenchService {
    @Volatile
    var controller: WorkbenchController? = null

    companion object {
        fun getInstance(project: Project): QualLensWorkbenchService = project.service()
    }
}
