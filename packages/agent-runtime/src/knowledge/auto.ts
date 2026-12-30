export interface KnowledgePlan { query: string; reason: string }
const DOMAIN = [
  'arkts', 'arkui', 'harmonyos', 'openharmony', 'deveco', 'jscrash', 'cppcrash', 'appfreeze', '.ets', 'struct', '@component', '@state',
  '@local', '@param', '@monitor', 'foreach', 'lazyforeach', 'repeat', 'list', 'grid', 'waterflow',
  'scroll', 'navigation', 'tabs', 'dialog', 'animation', 'gesture', '布局', '渲染', '组件', '状态管理',
  '性能', '卡顿', '掉帧', '启动', '内存', '泄漏', '崩溃', '卡死', '冻屏', '无响应', '错误码', '权限',
  '上架', '审核', '无障碍', '深色', '主题', '字体', '安全区', '适配', '多设备', '折叠屏', '平板'
];
const GREETING = /^(你好|您好|hi|hello|hey|谢谢|thanks|thank you|你是谁|你能做什么|早上好|晚上好)[!！。.\s]*$/i;
/** 普通聊天也按输入自动检索知识库；只在高置信领域/错误码/问题意图时触发，避免每轮都注入。 */
export function planKnowledge(prompt: string, files: string[] = []): KnowledgePlan | null {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length < 2 || GREETING.test(trimmed)) return null;
  const text = trimmed.toLowerCase();
  const terms = DOMAIN.filter(term => /^[a-z]+$/.test(term)
    ? new RegExp('(?:^|[^a-z0-9_])' + term + '(?![a-z0-9_])').test(text) : text.includes(term));
  const code = /\b\d{7,10}\b/.exec(trimmed)?.[0];
  const version = /\bapi\s*\d{1,3}\b/i.exec(trimmed)?.[0], skill = /\/skill[:\s]+([a-z0-9-]+)/i.exec(trimmed)?.[1];
  const file = files.find(f => /\.ets$/i.test(f));
  if (!terms.length && !code && !version && !skill && !file) return null;
  const query = [skill, version, code, ...terms.slice(0, 6), file, trimmed.slice(0, 160)].filter(Boolean).join(' ').slice(0, 500);
  return { query, reason: skill ? 'explicit-skill:' + skill : file ? 'file:' + file : code ? 'error-code:' + code :
    version ? 'api:' + version : 'terms:' + terms.slice(0, 4).join(',') };
}
