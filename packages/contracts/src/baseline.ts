/**
 * 问题基线合同。
 *
 * 基线把“已确认但本轮不修”的问题固定成项目文件，让门禁只对新增问题生效；
 * 它不删除发现，也不改变扫描结论，被抑制的数量必须随报告一起返回。
 */
export interface BaselineEntry {
  /** 规则、文件与消息的稳定指纹；不含行号，源码上下移动不会让条目失效。 */
  key: string;
  semanticAnchor?: string;
  ruleId: string;
  file: string;
  message: string;
  /** 已接受的出现次数；同一指纹新增的实例仍作为新问题出现在结果中。 */
  count: number;
  acceptedAt: string;
  reason?: string;
  /** 到期后条目不再抑制，对应问题重新出现在结果里。 */
  expiresAt?: string;
}

export interface BaselineSource {
  runId: string;
  status: string;
  inputHash: string;
  rulesVersion?: string;
  files: number;
}

export interface BaselineFile {
  schemaVersion: 'quallens.baseline/1' | 'quallens.baseline/2';
  createdAt: string;
  updatedAt: string;
  projectId: string;
  source: BaselineSource;
  entries: BaselineEntry[];
}

export interface BaselineSummary {
  /** 工程内相对路径；读取失败时保留请求路径。 */
  file: string;
  present: boolean;
  schemaVersion?: string;
  createdAt?: string;
  updatedAt?: string;
  /** 文件中的条目数，含已过期条目。 */
  entries: number;
  /** 命中当前发现的条目数。 */
  matched: number;
  needsReview?: number;
  /** 被抑制的发现数。 */
  suppressed: number;
  /** 剩余（新增）发现数。 */
  fresh: number;
  /** 已过期、不再抑制的条目数。 */
  expired: number;
  /** 当前发现中已不存在的条目数；可用 baseline write 修剪。 */
  stale: number;
  /** 被抑制发现按规则聚合，最多 20 条。 */
  byRule: { ruleId: string; count: number }[];
  /** 被抑制的具体位置，最多 200 条；用于审阅“到底豁免了什么”。 */
  suppressedFindings?: { ruleId: string; file: string; line?: number; message: string }[];
  suppressedTruncated?: boolean;
}
