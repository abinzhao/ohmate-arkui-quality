export interface KnowledgePlan { query: string; reason: string }
const DOMAIN = [
  'arkts', 'arkui', 'harmonyos', 'openharmony', 'deveco', '.ets', 'struct', '@component', '@state',
  '@local', '@param', '@monitor', 'foreach', 'lazyforeach', 'repeat', 'list', 'grid', 'waterflow',
  'scroll', 'navigation', 'tabs', 'dialog', 'animation', 'gesture', '布局', '渲染', '组件', '状态管理',
  '性能', '卡顿', '掉帧', '启动', '内存', '泄漏', '崩溃', '卡死', '冻屏', '无响应', '错误码', '权限',
  '上架', '审核', '无障碍', '深色', '主题', '字体', '安全区', '适配', '多设备', '折叠屏', '平板'
];
const GREETING = /^(你好|您好|hi|hello|hey|谢谢|thanks|thank you|你是谁|你能做什么|早上好|晚上好)[!！。.\s]*$/i;
/** 普通聊天也按输入自动检索知识库；只在高置信领域/错误码/问题意图时触发，避免每轮都注入。 */
export function planKnowledge(prompt: string): KnowledgePlan | null {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length < 2 || GREETING.test(trimmed)) return null;
  const greeting = /^(你好|您好|hi|hello|hey)[,，!！。.\s]+(.+)$/i.exec(trimmed);
  if (greeting && !DOMAIN.some(term => greeting[2].toLowerCase().includes(term)) && !/\b\d{7,10}\b/.test(greeting[2])) return null;
  const text = trimmed.toLowerCase();
  const terms = DOMAIN.filter(term => text.includes(term));
  const code = /\b\d{7,10}\b/.exec(trimmed)?.[0];
  const question = /(怎么|如何|为什么|什么|是否|报错|错误|异常|失败|崩溃|卡死|冻屏|泄漏|性能|优化|布局|渲染|组件|权限|上架|审核|api|foreach|list|grid|waterflow|arkts|arkui|harmonyos|deveco)/i.test(trimmed);
  if (!terms.length && !code && !question) return null;
  const query = [code, ...terms.slice(0, 6), trimmed.slice(0, 160)].filter(Boolean).join(' ').slice(0, 500);
  return { query, reason: code ? `error-code:${code}` : terms.length ? `terms:${terms.slice(0, 4).join(',')}` : 'question' };
}
