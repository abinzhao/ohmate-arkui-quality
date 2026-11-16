设置无障碍虚拟子节点
accessibilityVirtualNode属性主要用于为系统无法识别为无障碍节点的自绘制组件添加虚拟无障碍节点，使屏幕朗读可以聚焦并读取该节点的信息。

本示例以Column组件下的Text('文本1')模拟系统无法识别的自绘制组件，为Column设置accessibilityVirtualNode后，Text('文本2')会在Text('文本1')的位置进行无障碍节点占位，屏幕朗读即可聚焦到Text('文本2')并进行播报。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

@Entry
@Component
struct VirtualNodeExample {
  @Builder customAccessibilityNode() {
    Text('文本2')
      .fontSize(50)
      .fontWeight(FontWeight.Bold)
  }

  build() {
    Column() {
      Text('文本1')
        .fontSize(50)
        .fontWeight(FontWeight.Bold)
    }
    .accessibilityVirtualNode(this.customAccessibilityNode)
  }
}
VirtualNodeExample.ets
