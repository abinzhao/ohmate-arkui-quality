import { stableHash, type TextSnapshot } from '@quallens/contracts';
import { GovernanceAnalysis } from '../governance/model.js';
import { APPGALLERY_RULES, APPGALLERY_MANUAL_CHECKS, APPGALLERY_AUTO_CHECKS, APPGALLERY_POLICY_COVERAGE,
  appGalleryRule, primaryLocator } from './appgallery-rules.js';
import { APPGALLERY_DIMENSIONS, type AppGalleryAnalysisInput, type AppGalleryData, type AppGalleryCheck, type AppGalleryDetector } from './appgallery-types.js';

export class AppGalleryAnalysis {
  readonly ast: GovernanceAnalysis;
  readonly data: AppGalleryData;
  readonly literals = new Map<string, string>();
  readonly components = new Map<string, string[]>();
  constructor(readonly input: AppGalleryAnalysisInput) {
    const maxFindings = input.limits?.maxFindings ?? 1000;
    if (!Number.isInteger(maxFindings) || maxFindings < 1 || maxFindings > 1000) throw Error('APPGALLERY_LIMIT');
    this.ast = new GovernanceAnalysis({ operation: 'privacy', files: input.files, signal: input.signal });
    this.data = { schemaVersion: 'quallens.appgallery/1.0', status: 'incomplete',
      disclaimer: '本检查不替代华为审核，结果仅供上架前自查；completed 仅表示本地检查执行完成。',
      checks: [], dimensions: [], findings: [], evidence: [], missing: [], scanGaps: [], scanScope: input.scanScope,
      policyCoverage: APPGALLERY_POLICY_COVERAGE,
      results: { compliant: [], nonCompliant: [], missing: [] }, analysisBasis: 'project-evidence',
      features: { pages: 0, pageFiles: [], rootComponents: [], dependencies: [], importedKits: [], sensitiveApis: [],
        webOnly: null, singlePage: null, featureEvidence: {} },
      ai: { status: 'disabled', assessments: [], requested: [] },
      summary: { high: 0, medium: 0, low: 0, manual: 0, blockers: 0, gaps: 0,
        compliant: 0, nonCompliant: 0, missing: 0, triggeredRules: 0 } };
    for (const f of this.ast.files) this.data.evidence.push({
      id: this.ref(f), source: f.file, sourceVersion: 'workspace', inputHash: f.contentHash,
      contentHash: f.contentHash, createdAt: new Date().toISOString(), environment: { origin: 'workspace', revision: f.revision },
      result: '本地文件身份；正文未自动发送至模型', missing: []
    });
    for (const [label, value] of [['metadata', input.metadata], ['portfolio', input.portfolio]] as const) if (value)
      this.data.evidence.push({ id: `supplied:${label}`, source: label, sourceVersion: 'caller-supplied',
        inputHash: stableHash(value), contentHash: stableHash(value), createdAt: new Date().toISOString(),
        environment: { origin: 'caller-supplied' }, result: '用户提供的材料声明，不是官方认证', missing: [] });
    for (const asset of [...(input.screenshots ?? []), ...[input.icons?.app, input.icons?.submission, ...(input.icons?.recent ?? [])]
      .filter((item): item is NonNullable<typeof item> => !!item)]) {
      if (this.data.evidence.some(e => e.id === `asset:${asset.file}`)) continue;
      const { base64: _modelInput, ...meta } = asset as typeof asset & { base64?: string };
      this.data.evidence.push({ id: `asset:${asset.file}`, source: asset.file, sourceVersion: 'workspace',
        inputHash: asset.contentHash, contentHash: asset.contentHash, createdAt: new Date().toISOString(),
        environment: { origin: 'workspace', ...meta }, result: `素材身份和文件头：${asset.format}；渲染内容未验证`, missing: [] });
    }
    if (input.artifact) this.data.evidence.push({ id: `artifact:${input.artifact.file}`, source: input.artifact.file,
      sourceVersion: 'workspace', inputHash: input.artifact.contentHash, contentHash: input.artifact.contentHash,
      createdAt: new Date().toISOString(), environment: { origin: 'workspace', kind: 'hap' },
      result: 'HAP 内 module.json 已解析；签名、安装与运行行为未验证', missing: [] });
  }
  ref(file: TextSnapshot) { return `file:${file.file}:${file.contentHash.slice(0, 12)}`; }
  artifactRef() { return this.input.artifact ? `artifact:${this.input.artifact.file}` : undefined; }
  file(name: string) { return this.ast.files.find(f => f.file === name); }
  json(file: TextSnapshot | undefined): Record<string, any> | undefined { return file ? this.ast.json(file) : undefined; }
  gap(text: string) { if (!this.data.missing.includes(text)) this.data.missing.push(text); }
  /** 规则目录是查询资料；只有实际输入触发时才创建检测项。 */
  check(id: string): AppGalleryCheck {
    const existing = this.data.checks.find(c => c.checkId === id);
    if (existing) return existing;
    const [ruleId, name] = id.split(':'), rule = appGalleryRule(ruleId);
    const detector = APPGALLERY_AUTO_CHECKS[ruleId].find(c => c[0] === name)?.[1];
    if (!detector) throw Error('APPGALLERY_CHECK_NOT_FOUND');
    const check: AppGalleryCheck = { ruleId, checkId: id, label: rule.title, detector,
      applicability: 'applicable', status: 'missing', risk: false, evidenceRefs: [], missing: [],
      verdict: 'material-gap', severity: rule.severity, confidence: 0, sourceClause: primaryLocator(rule) };
    this.data.checks.push(check); return check;
  }
  checked(id: string, refs: string[], risk = false, reason = '已核对本次输入中的配置或文本线索；范围以证据为准') {
    const check = this.check(id);
    Object.assign(check, { applicability: 'applicable', risk: check.risk || risk,
      evidenceRefs: [...new Set([...check.evidenceRefs, ...refs])] });
      if (!check.risk && check.outcome !== 'missing')
        Object.assign(check, { status: 'checked', outcome: 'compliant', certainty: 'confirmed', verdict: 'pass', reason, missing: [] });
  }
  needed(id: string, refs: string[], reason: string, suggestion?: string) {
    const check = this.check(id);
    check.evidenceRefs = [...new Set([...check.evidenceRefs, ...refs])];
    if (!check.missing.includes(reason)) check.missing.push(reason);
    if (!check.risk) Object.assign(check, { status: 'missing', outcome: 'missing', certainty: 'unverified',
      verdict: check.detector === 'manual' ? 'manual' : 'material-gap', confidence: 0,
      reason: check.missing.join('；'), suggestion: suggestion ?? appGalleryRule(check.ruleId).suggestion,
      requiredEvidence: [...check.missing] });
  }
  add(id: string, file: TextSnapshot | undefined, message: string, detector?: AppGalleryDetector,
      range?: { start: number; end: number }, extraRefs?: string[]) {
    const check = this.check(id), rule = appGalleryRule(check.ruleId);
    const refs = extraRefs?.length ? extraRefs : file ? [this.ref(file)] : check.evidenceRefs;
    this.checked(id, refs, true);
    const method = detector ?? check.detector, candidate = method === 'heuristic' || method === 'ai';
    Object.assign(check, { status: 'checked', outcome: 'non-compliant', certainty: candidate ? 'candidate' : 'confirmed',
      verdict: candidate ? 'candidate' : 'fail', severity: rule.severity, confidence: method === 'static' ? 1 : method === 'metadata' ? 0.8 : 0.65,
      sourceClause: primaryLocator(rule), impact: rule.evidenceBoundary, verification: rule.suggestion,
      reason: check.reason && check.outcome === 'non-compliant' ? `${check.reason}；${message}` : message,
      suggestion: rule.suggestion });
    if (this.data.findings.length >= (this.input.limits?.maxFindings ?? 1000)) {
      this.gap('审核发现达到上限；结果截断，不能视为完整检查'); return;
    }
    this.data.findings.push({ id: stableHash([id, file?.file, range, message]).slice(0, 24), ruleId: rule.id,
      category: 'compliance', severity: rule.severity, confidence: method === 'static' ? 1 : method === 'metadata' ? 0.8 : 0.65,
      file: file?.file ?? 'quallens.appgallery.json5', range: range ?? { start: 0, end: 0 },
      message: message + (candidate ? '；启发式候选，需人工确认' : '；仅证明本次输入中的声明事实，行为与真实性另验'),
      messageEn: `${rule.titleEn}; ${candidate ? 'candidate requiring manual review' : 'input fact only; behavior remains unverified'}`,
      suggestion: rule.suggestion, suggestionEn: rule.suggestionEn,
      applicableVersions: '当前工程输入与资料快照；实际目标 SDK 和审核版本另行核验',
      evidence: refs, fixCapability: 'manual', status: 'open',
      compliance: { ruleId: rule.id, checkId: id, clause: primaryLocator(rule), dimension: rule.dimension, detector: method, blocking: rule.blocking,
        sourceUrl: rule.policy.url, sourceSection: primaryLocator(rule), evidenceBoundary: rule.evidenceBoundary } });
  }
  async parse() {
    await this.ast.parse();
    this.data.parserVersion = this.ast.result.parserVersion;
    for (const { snapshot, ast } of this.ast.sources) {
      const texts: string[] = [], components: string[] = [], imports = this.ast.imports(ast), k = this.ast.parser!.SyntaxKind;
      for (const origin of imports.values()) if (origin.startsWith('@kit.') || origin.startsWith('@ohos.'))
        this.data.features.importedKits.push(origin.split(':')[0]);
      this.ast.walk(ast, n => {
        if (n.kind === k.StringLiteral || n.kind === k.NoSubstitutionTemplateLiteral) texts.push(n.text);
        if (n.kind === k.EtsComponentExpression && n.expression?.kind === k.Identifier &&
          !this.ast.shadowed(n.expression.text, n)) components.push(n.expression.text);
        if (n.kind === k.CallExpression) {
          const api = this.ast.api(n, imports);
          if (api && /LocationKit|CameraKit|deviceInfo|identifier|requestPermissions/.test(api)) this.data.features.sensitiveApis.push(api);
        }
      });
      this.literals.set(snapshot.file, texts.join('\n')); this.components.set(snapshot.file, components);
    }
    for (const snapshot of this.ast.files.filter(f => /\/element\/.*\.json$/.test(f.file))) {
      const values = this.json(snapshot)?.string;
      if (Array.isArray(values)) this.literals.set(snapshot.file, values.filter(v => typeof v?.value === 'string').map(v => v.value).join('\n'));
    }
    this.data.features.importedKits = [...new Set(this.data.features.importedKits)];
    this.data.features.sensitiveApis = [...new Set(this.data.features.sensitiveApis)];
  }
  corpus() { return [...this.literals.values()].join('\n'); }
  matching(pattern: RegExp) { return this.ast.files.find(f => pattern.test(this.literals.get(f.file) ?? '')); }
  featureRefs(...names: string[]) {
    return [...new Set(names.flatMap(name => this.data.features.featureEvidence[name]?.evidenceRefs ?? []))];
  }
  feature(name: string, files: TextSnapshot[]) {
    this.data.features[name] = files.length ? true : null;
    this.data.features.featureEvidence[name] = { state: files.length ? 'present' : 'unknown',
      evidenceRefs: files.map(f => this.ref(f)), missing: files.length ? [] : ['未找到线索不能证明功能缺失；动态页面、依赖与运行行为未验证'] };
  }
  finish() {
    if (this.input.modelPolicy === 'required' && this.data.status !== 'cancelled' && this.data.ai.status !== 'completed') {
      const message = `本轮要求的 AI 复核未完整完成（${this.data.ai.status}）；本地结果保留`;
      this.data.scanGaps!.push(message); this.gap(message);
    }
    this.data.missing.push(...this.ast.result.missing);
    this.data.scanGaps!.push(...this.ast.result.missing);
    const f = this.data.features, submission = this.input.metadata?.submission as Record<string, any> | undefined;
    const materials = this.input.metadata?.materials as Record<string, any> | undefined;
    const atomic = this.json(this.file('AppScope/app.json5'))?.app?.bundleType === 'atomicService';
    const permissions = this.ast.files.filter(file => file.file.endsWith('/src/main/module.json5')).some(file => {
      const declarations = this.json(file)?.module?.requestPermissions;
      return Array.isArray(declarations) && declarations.length > 0;
    });
    const recovery = typeof submission?.description === 'string' && /数据恢复/.test(submission.description);
    // 父规则中包含多种业务分支，不能把一个已存在的分支扩展为全部场景的强制清单。
    const manualConditions: Record<string, Record<string, boolean>> = {
      'AG-UR-01': { '注册通道': f.hasLogin === true, '测试账号可用': submission?.testAccount?.provided === true,
        'VIP覆盖': !!this.matching(/VIP|会员/i), '设备内网录屏': materials?.demoVideoProvided !== undefined || !!this.matching(/内网|专用设备/) },
      'AG-UR-06': { '协议主体': typeof submission?.developerName === 'string', '页面名称': typeof submission?.appName === 'string',
        '页面图标': !!this.input.icons?.submission, '提审备注': this.data.findings.some(item => item.ruleId === 'AG-UR-06') },
      'AG-UR-08': { '桌面图标真机': !!this.input.icons?.submission },
      'AG-UR-09': { '恢复范围': recovery, '申诉': recovery || f.hasPayment === true, '退款': recovery || f.hasPayment === true },
      'AG-INFO-01': { '版本特性': submission?.release !== undefined, '截图视频': !!this.input.screenshots?.length || materials?.demoVideoProvided !== undefined,
        '分类标签': submission?.category !== undefined || submission?.tags !== undefined,
        '语言分级': submission?.release?.languages !== undefined || submission?.release?.ageRating !== undefined },
      'AG-INFO-04': { '游戏归类': f.hasGameEngine === true },
      'AG-INFO-05': { '医疗提示': f.hasHealthMeasurement === true, '加速提示': f.hasAccelerator === true,
        '硬件前提': f.hasPluginOrWifiOrRemote === true },
      'AG-INFO-08': { '截图个人信息': !!this.input.screenshots?.length },
      'AG-INFO-09': { '授权商标': atomic && submission?.serviceProvider !== submission?.developerName,
        '同主体证明': atomic && submission?.serviceProvider === submission?.developerName,
        '营业执照门头商户表': atomic && !!this.matching(/商户|店铺|门店/) },
      'AG-PR-02': { '业务必要性': permissions, '场景有效': permissions, '高危后台权限': permissions },
      'AG-FL-02': { '广告例外': f.hasAds === true, '登录例外': f.hasLogin === true,
        '政策例外': !!this.input.privacyPolicy || submission?.privacyPolicyUrl !== undefined },
      'AG-FL-03': { '第三方登录': f.hasThirdPartyLogin === true, '元服务账号': atomic && f.hasLogin === true }
    };
    // 人工行为核验仅随已触发的规则派生，未关联当前项目的目录项不进入报告或分母。
    for (const rule of APPGALLERY_RULES) {
      const automatic = this.data.checks.filter(c => c.ruleId === rule.id && c.detector !== 'manual');
      if (!automatic.length) continue;
      const refs = [...new Set(automatic.flatMap(c => c.evidenceRefs))];
      for (const [i, label] of APPGALLERY_MANUAL_CHECKS[rule.id].entries()) {
        if (manualConditions[rule.id]?.[label] === false) continue;
        const reason = `当前输入已触发“${rule.title}”，${label}需人工/设备复核；静态线索不足以确认实际行为`;
        this.data.checks.push({ ruleId: rule.id, checkId: `${rule.id}:manual-${i + 1}`, label, detector: 'manual',
          applicability: 'applicable', status: 'missing', risk: false, evidenceRefs: refs, missing: [reason],
          outcome: 'missing', certainty: 'unverified', reason,
          verdict: 'manual', severity: rule.severity, confidence: 0, sourceClause: primaryLocator(rule),
          requiredEvidence: [label], suggestion: `${rule.suggestion}；针对“${label}”补充实际操作、配置或材料核验记录` });
      }
    }
    for (const check of this.data.checks) {
      const rule = appGalleryRule(check.ruleId);
      const key = check.outcome === 'compliant' ? 'compliant' : check.outcome === 'non-compliant' ? 'nonCompliant' : 'missing';
      this.data.results[key].push({ ruleId: rule.id, checkId: check.checkId, title: check.label,
        dimension: rule.dimension, detector: check.detector, certainty: check.certainty ?? 'unverified',
        reason: check.reason ?? check.missing.join('；'), suggestion: check.suggestion ?? rule.suggestion,
        evidenceRefs: check.evidenceRefs, findingIds: this.data.findings.filter(f => f.compliance?.checkId === check.checkId).map(f => f.id),
        sourceUrl: rule.policy.url, evidenceBoundary: rule.evidenceBoundary,
        verdict: check.verdict, severity: check.severity ?? rule.severity, confidence: check.confidence,
        impact: check.impact ?? rule.evidenceBoundary, verification: check.verification,
        sourceClause: check.sourceClause ?? primaryLocator(rule), requiredEvidence: check.requiredEvidence ?? check.missing });
    }
    const groups = { fix: [] as AppGalleryData['results']['nonCompliant'], candidate: [] as AppGalleryData['results']['nonCompliant'],
      manual: [] as AppGalleryData['results']['nonCompliant'], materialGap: [] as AppGalleryData['results']['nonCompliant'],
      pass: [] as AppGalleryData['results']['nonCompliant'], notApplicable: [] as AppGalleryData['results']['nonCompliant'],
      unsupported: [] as AppGalleryData['results']['nonCompliant'] };
    const all = [...this.data.results.compliant, ...this.data.results.nonCompliant, ...this.data.results.missing];
    for (const item of all) switch (item.verdict) {
      case 'fail': groups.fix.push(item); break;
      case 'candidate': groups.candidate.push(item); break;
      case 'manual': groups.manual.push(item); break;
      case 'material-gap': groups.materialGap.push(item); break;
      case 'pass': groups.pass.push(item); break;
      case 'not-applicable': groups.notApplicable.push(item); break;
      case 'unsupported': groups.unsupported.push(item); break;
      default: groups.materialGap.push(item);
    }
    this.data.review = {
      state: groups.fix.length ? 'needs-fix' : groups.candidate.length || groups.manual.length ? 'needs-review' :
        groups.materialGap.length ? 'needs-evidence' : 'clear', groups
    };
    this.data.capabilities = APPGALLERY_RULES.map(rule => ({
      ruleId: rule.id, title: rule.title, dimension: rule.dimension,
      status: this.data.checks.some(check => check.ruleId === rule.id && check.verdict === 'fail') ? 'detected' :
        this.data.checks.some(check => check.ruleId === rule.id && check.verdict === 'candidate') ? 'candidate' :
        this.data.checks.some(check => check.ruleId === rule.id && check.verdict === 'pass') ? 'partial' :
        this.data.checks.some(check => check.ruleId === rule.id) ? 'manual-or-gap' : 'not-triggered',
      checks: rule.checks, policy: rule.policy, forumSource: rule.source
    }));
    for (const check of this.data.checks) for (const gap of check.missing) this.gap(`${check.checkId} · ${gap}`);
    for (const [id, title] of Object.entries(APPGALLERY_DIMENSIONS)) {
      const rules = APPGALLERY_RULES.filter(r => r.dimension === id), checks = this.data.checks.filter(c => rules.some(r => r.id === c.ruleId));
      const findings = this.data.findings.filter(f => rules.some(r => r.id === f.ruleId));
      this.data.dimensions.push({ id: id as keyof typeof APPGALLERY_DIMENSIONS, title, risk: findings.length > 0,
        status: !checks.length ? 'skipped' : checks.every(c => c.status === 'checked' || c.status === 'skipped') ? 'checked' :
          checks.some(c => c.status === 'checked') ? 'partial' : 'missing',
        findingIds: findings.map(f => f.id), checkedInputs: [...new Set(checks.flatMap(c => c.evidenceRefs))],
        missing: checks.flatMap(c => c.missing), metrics: { checked: checks.filter(c => c.status === 'checked').length, total: checks.length, risks: findings.length } });
    }
    this.data.missing = [...new Set(this.data.missing)];
    this.data.scanGaps = [...new Set(this.data.scanGaps ?? [])];
    this.data.summary = { high: this.data.findings.filter(f => f.severity === 'high').length,
      medium: this.data.findings.filter(f => f.severity === 'medium').length, low: this.data.findings.filter(f => f.severity === 'low').length,
      manual: this.data.checks.filter(c => c.detector === 'manual' && c.status !== 'skipped').length,
      blockers: this.data.findings.filter(f => f.compliance?.detector === 'static' && f.compliance.blocking && f.severity === 'high').length,
      gaps: this.data.missing.length, compliant: this.data.results.compliant.length,
      nonCompliant: this.data.results.nonCompliant.length, missing: this.data.results.missing.length,
      triggeredRules: new Set(this.data.checks.map(c => c.ruleId)).size,
      confirmed: groups.fix.length, candidates: groups.candidate.length, materialGaps: groups.materialGap.length,
      passed: groups.pass.length, scanGaps: this.data.scanGaps!.length };
    if (this.data.status !== 'cancelled') this.data.status = this.data.scanGaps!.length ? 'incomplete' : 'completed';
    return this.data;
  }
}
