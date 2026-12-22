/** 识别设备布局树中已打开的系统文档另存窗口。 */
export function isSystemSavePicker(nodes) {
  if (!Array.isArray(nodes)) return false;
  if (nodes.some(node => node.id === 'dialog_confirm') && nodes.some(node => node.id === 'new_document_icon')) return true;

  // 平板使用独立的底部窗口；标记必须同属一个 SheetPage，避免拼接普通页面上的同名控件。
  const descendants = node => (node.children ?? []).flatMap(child => [child, ...descendants(child)]);
  return nodes.some(node => {
    if (node.type !== 'SheetPage') return false;
    const sheet = descendants(node);
    return sheet.some(child => child.type === 'TextInput' && child.id === 'pickerFileNameTextInput') &&
      sheet.some(child => child.type === 'Button' && child.text === '保存') &&
      sheet.some(child => child.type === 'Text' && child.text === '选择路径');
  });
}
