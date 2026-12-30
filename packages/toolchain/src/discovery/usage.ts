/** 帮助可能回落到父命令；按完整命令词匹配，支持 Commander 的 name|alias 格式。 */
export function matchesCommandUsage(usage: string | null | undefined, command: readonly string[]): boolean {
  const words = usage?.trim().split(/\s+/) ?? [];
  return command.length > 0 && command.every((name, i) => words[i]?.split('|').includes(name));
}

/** 透传工具本机未安装时，CLI 已识别命令，但无法返回下游帮助。 */
export function helpFailureReason(usage: string | null | undefined, diagnostic: string): string {
  if (/未找到 DevEco Testing 安装|DevEco Testing (?:is )?not (?:installed|found)|AppAnalyzer CLI is not available/i.test(diagnostic))
    return 'DEPENDENCY_MISSING';
  return usage ? 'USAGE_MISMATCH' : 'USAGE_MISSING';
}
