import type { QualityRun } from '@quallens/contracts';
import type { AppGalleryData } from './appgallery-types.js';

interface NoteTemplate { ruleId: string; title: string; clause: string; template: string }

/** 提审备注模板只覆盖需要人工填写的差异说明；不代替材料本身。 */
const TEMPLATES: NoteTemplate[] = [
  { ruleId: 'AG-UR-01', title: '审核访问方式', clause: '用户权益 TOP1',
    template: '本应用需要登录后使用。审核测试账号：____ / ____（VIP 权限：有 / 无）。若需连接设备或内网环境，演示录屏见附件（从桌面开始，覆盖核心功能）。' },
  { ruleId: 'AG-UR-06', title: '应用内展示信息与提交信息差异', clause: '用户权益 TOP6',
    template: '应用内展示的名称/主体/图标与提交信息存在以下差异：____；差异原因：____；已确认不影响功能与用户识别。' },
  { ruleId: 'AG-UR-08', title: '名称与图标一致性', clause: '用户权益 TOP8',
    template: '提交名称与图标已与安装后桌面、最近任务列表保持一致（版本 ____）。' },
  { ruleId: 'AG-FL-01', title: 'APP 备案', clause: '速通攻略 Q7',
    template: '备案主体：____；备案类型：APP 服务器在中国大陆；备案通过日期：____（已等待 1 个工作日）。' },
  { ruleId: 'AG-FL-02', title: '单机应用声明', clause: '速通攻略 Q8',
    template: '本应用为单机应用，断网后核心功能均可正常使用；联网仅用于：广告 / 登录验证 / 隐私政策托管（勾选实际项）。' },
  { ruleId: 'AG-FL-05', title: '应用内广告', clause: '速通攻略 Q11',
    template: '应用内广告位于 ____；均提供明显、清晰、有效的一键关闭入口；无强制安装、捆绑下载与诱导点击。' },
  { ruleId: 'AG-FL-06', title: '生成式 AI 资质', clause: '速通攻略 Q12',
    template: '本应用包含生成式人工智能服务：场景一（无导出下载，附内容显式标识截图）/ 场景二（提供导出下载，附标识说明函）；' +
      '算法备案编号：____；安全评估报告提交结果：____。' },
  { ruleId: 'AG-PR-04', title: '隐私政策同意方式', clause: '隐私合规 TOP4',
    template: '隐私政策以弹窗方式征得同意，勾选框默认未选中，提供拒绝选项；未登录即同意。' },
  { ruleId: 'AG-PR-07', title: '首次启动阅读提示', clause: '隐私合规 TOP7',
    template: '首次启动与注册登录页均显著提示阅读隐私政策，链接可正常打开。' },
  { ruleId: 'AG-INFO-05', title: '专业或硬件提示', clause: '应用信息 TOP5',
    template: '本应用含 ____ 能力，已在应用信息与功能界面注明“结果仅供参考，不作为诊断依据”/“需配合指定硬件使用”。' }
];

export function appGalleryNotes(run: QualityRun): string {
  const data = run.data as unknown as AppGalleryData;
  const items = data.results ? [...data.results.nonCompliant, ...data.results.missing] : [];
  const triggered = new Map<string, { status: string; reason: string }>();
  for (const item of items) {
    const current = triggered.get(item.ruleId);
    const status = item.verdict === 'fail' ? '确定不符合' : item.verdict === 'candidate' ? '待确认' :
      item.verdict === 'manual' ? '待人工核验' : '材料缺口';
    if (!current || status === '确定不符合') triggered.set(item.ruleId, { status, reason: item.reason });
  }
  const notes = TEMPLATES.filter(template => triggered.has(template.ruleId));
  const body = notes.length ? notes.map((note, index) => {
    const state = triggered.get(note.ruleId)!;
    return `### ${index + 1}. ${note.title}（${note.ruleId} · ${note.clause}）\n\n` +
      `- 触发原因：${state.status} — ${state.reason.replace(/[\r\n]/g, ' ').slice(0, 240)}\n` +
      `- 备注草稿：${note.template}\n`;
  }).join('\n') : '当前没有需要写入提审备注的已触发项。\n';
  return `# 提审备注草稿\n\n输入：${run.inputHash}\n\n` +
    `${data.disclaimer}\n\n备注只解释差异与访问方式，不证明材料已通过审核；账号密码、证件号等凭据不得写入本文件。\n\n` +
    `${body}\n## 复制到 AGC 备注栏\n\n` +
    (notes.length ? notes.map(note => `- ${note.template}`).join('\n') : '- 无') + '\n';
}
