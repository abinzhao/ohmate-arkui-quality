const evidence = 'https://atomgit.com/mc_chenyang/ArkUIAITools/blob/bdaa857d0c2313309759a40a542356f474f76eea/quality-plugin/test/';
const repeat = '用相同产品、构建模式和工具链重新构建，确认该诊断消失，再查看是否有新的首错。';
const repeatEn = 'Rebuild with the same product, build mode and toolchain. Confirm this diagnostic is gone, then check for a new first error.';

/** 解释有稳定证据的消息，不按通用数字码推定根因，也不生成或执行命令。 */
export function buildGuidance(input: { compiler?: 'arkts' | 'hvigor'; severity: 'error' | 'warning'; message: string }) {
  const { compiler, severity, message } = input;
  if (compiler === 'arkts' && severity === 'error' &&
    /^Type .{1,500} is not assignable to type .{1,500}/.test(message)) {
    return { kind: 'type-mismatch', explanation: 'ArkTS 编译器拒绝把当前值用于目标类型。先核对报错表达式与目标参数、字段或返回值的声明。',
      explanationEn: 'ArkTS rejected the current value for the target type. Compare the expression with the declared parameter, field or return type.',
      verification: repeat, verificationEn: repeatEn,
      appliesTo: 'ArkTS Compiler Error / Type … is not assignable to type …',
      source: evidence + 'BuildDiagnosticsTest.java' };
  }
  if (compiler === 'arkts' && severity === 'error' &&
    /^Cannot find name ['"][^'"]{1,220}['"](?:\.|$)/.test(message)) {
    return { kind: 'undefined-symbol', explanation: 'ArkTS 编译器在当前作用域找不到这个名称。核对拼写、声明、导入和导出；不要先改类型或构建配置。',
      explanationEn: 'ArkTS could not resolve this name in the current scope. Check spelling, declarations, imports and exports first.',
      verification: repeat, verificationEn: repeatEn, appliesTo: 'ArkTS Compiler Error / Cannot find name',
      source: new URL('../src/com/arkquality/plugin/BuildExplanations.java#L49', evidence).href };
  }
  if (compiler === 'arkts' && severity === 'error' &&
    /^Property ['"][^'"\r\n]{1,220}['"] does not exist on type ['"][^'"\r\n]{1,320}['"]\.?$/.test(message)) {
    return { kind: 'missing-property', explanation: '编译器在接收者的声明类型上找不到该属性。核对字段拼写、联合类型收窄和当前 SDK 声明。',
      explanationEn: 'The property is absent from the declared receiver type. Check spelling, type narrowing and the active SDK declarations.',
      verification: repeat, verificationEn: repeatEn, appliesTo: 'ArkTS Compiler Error / Property … does not exist on type …',
      source: evidence + 'BuildExplanationTest.java#L78' };
  }
  if (compiler === 'arkts' && severity === 'error' &&
    /^Cannot find module ['"][^'"\r\n]{1,320}['"](?: or its corresponding type declarations)?\.?$/.test(message)) {
    return { kind: 'module-resolution', explanation: '当前编译找不到导入模块或对应声明。检查导入路径、模块导出及当前模块的依赖范围；日志未证明依赖安装失败。',
      explanationEn: 'This build could not resolve an import or its declarations. Check the path, exports and declared dependencies for this module.',
      verification: repeat, verificationEn: repeatEn, appliesTo: 'ArkTS Compiler Error / Cannot find module …',
      source: evidence + 'BuildExplanationTest.java#L77' };
  }
  if (compiler === 'hvigor' && severity === 'warning' &&
    /^(?:Will )?skip sign(?:ing)?(?: ['"][^'"]+['"])?(?:\. | because )?(?:No signingConfigs profile is configured)(?: in current project)?\.?$/i.test(message)) {
    return { kind: 'signing-skipped', explanation: 'Hvigor 提示这一签名步骤被跳过。它是告警，不能单独判构建失败或确认产物可安装。',
      explanationEn: 'Hvigor reports a skipped signing step. This warning alone does not indicate a failed build or an installable artifact.',
      verification: '若目标需要安装，核对当前产品的签名配置并重新构建；单独确认新产物的签名和安装结果。',
      verificationEn: 'If installation is needed, check signing for this product and rebuild. Verify the new artifact’s signature and installation separately.',
      appliesTo: 'Hvigor warning / No signingConfigs profile is configured',
      source: evidence + 'BuildExplanationTest.java' };
  }
  return { kind: 'unknown', explanation: '未匹配到已核验的构建错误类型，请查看原诊断和发生阶段。',
    explanationEn: 'No verified build signature matched. Inspect the original diagnostic and the build stage.',
    verification: '保留首错及其上下文、构建阶段和实际 SDK／工具版本；先补证再按相同条件验证。',
    verificationEn: 'Retain the first diagnostic, context, build stage and actual SDK/tool versions. Gather that evidence before retesting.' };
}
