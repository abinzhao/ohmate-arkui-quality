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
