import { qualityRuleSource, qualityRuleSourceIds, type QualityRuleSource } from './quality-rule-sources.js';
import { qualityRulePolicyIds, qualityRuleSeverity, qualityRuleConfidence, type QualityRuleSeverity } from './quality-rule-severity.js';

type RuleMetadata = Readonly<{ severity: QualityRuleSeverity; confidence: number; source?: QualityRuleSource }>;
const defaultMetadata: RuleMetadata = Object.freeze({ severity: 'medium', confidence: 1 });
// 来源目录继续供技能检查读取；扫描使用已合并的元数据，规则执行顺序由各分析器保留。
const registry = new Map<string, RuleMetadata>(
  [...new Set([...qualityRuleSourceIds(), ...qualityRulePolicyIds()])].map(id =>
    [id, Object.freeze({ severity: qualityRuleSeverity(id), confidence: qualityRuleConfidence(id), source: qualityRuleSource(id) })])
);

export function qualityRuleMetadata(ruleId: string): RuleMetadata {
  return registry.get(ruleId) ?? defaultMetadata;
}

type RuleDetail = Readonly<{ phase: string; phaseEn: string; example: string; exampleEn: string;
  nearMiss: string; nearMissEn: string; boundary: string; boundaryEn: string }>;
const renderDetails: Record<string, RuleDetail> = {
  'ARKUI-RENDER-ARRAY-SORT': {
    phase: 'build 或 Builder 的直接求值', phaseEn: 'Direct build or Builder evaluation',
    example: '在组件渲染表达式调用已声明数组字段的 this.items.sort()。', exampleEn: 'Render evaluation calls this.items.sort() on a declared array field.',
    nearMiss: '同名自定义方法，或点击回调中排序。', nearMissEn: 'A custom method with the same name, or sorting inside a click callback.',
    boundary: '区分原地排序和复制排序；是否有性能影响需测量。', boundaryEn: 'In-place and copy sorting differ; measure the actual performance impact.'
  },
  'ARKUI-LIST-UNSTABLE-KEY': {
    phase: 'SDK ForEach／LazyForEach 的内联键求值', phaseEn: 'SDK ForEach/LazyForEach inline key evaluation',
    example: '键生成器直接读取 Date.now() 或 Math.random()。', exampleEn: 'The key generator directly reads Date.now() or Math.random().',
    nearMiss: '返回数据已有的稳定业务 ID，或在事件回调里读取时间。', nearMissEn: 'The key generator returns a stable data ID, or time is read in an event callback.',
    boundary: '只检查确定的直接调用；不推断辅助函数或同名局部绑定。', boundaryEn: 'Only direct calls with a known binding are checked; helpers and shadowed names are excluded.'
  },
  'ARKUI-STATE-RENDER-WRITE': {
    phase: 'build 或 Builder 的直接求值', phaseEn: 'Direct build or Builder evaluation',
    example: '渲染表达式对可识别的响应式字段或其成员／索引执行写入。', exampleEn: 'A render expression writes a recognized reactive field, member or index.',
    nearMiss: '只读取字段、写普通字段的成员，或在点击回调里更新。', nearMissEn: 'A read, a write to a non-reactive member, or an update in a click callback.',
    boundary: '报告具体写点；不证明深层更新一定刷新，也不为新范围增加默认阻断。', boundaryEn: 'Reports the write site without proving a deep refresh or expanding default gate blocking.'
  }
};
/** 只给报告中出现的规则附一次说明；不参与执行、分级、比较或门禁。 */
export function scanRuleDetails(findings: readonly { ruleId: string }[]): Record<string, RuleDetail> {
  return Object.fromEntries([...new Set(findings.map(finding => finding.ruleId))]
    .filter(id => Object.hasOwn(renderDetails, id)).map(id => [id, renderDetails[id]]));
}
