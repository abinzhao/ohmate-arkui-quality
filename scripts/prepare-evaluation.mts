import fs from 'node:fs/promises';
import path from 'node:path';
import { stableHash, contentHash, CORE_VERSION } from '../packages/contracts/src/index.js';
import { RULE_VERSION } from '../packages/core/src/scan.js';
import { KNOWLEDGE_VERSION, PATTERNS } from '../packages/core/src/crash.js';
import { discoverParser } from '../packages/core/src/parser.js';
import { projectContext } from '../packages/core/src/context.js';
import { evaluationArtifacts, excludedEvaluationSources, evaluationModelIdentity } from './evaluation-artifacts.mjs';

const [draftName, outputName] = process.argv.slice(2);
if (!draftName || !outputName) throw Error('EVALUATION_DRAFT_REQUIRED: evaluate:prepare <organizer-draft.json> <new-manifest.json>');
const draftPath = path.resolve(draftName), stat = await fs.lstat(draftPath);
if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('EVALUATION_DRAFT_SIZE');
const draft = JSON.parse(await fs.readFile(draftPath, 'utf8'));
if (!['development', 'independent'].includes(draft.split) || !Array.isArray(draft.cases) || !draft.cases.length ||
  draft.cases.length > 10000 || draft.split === 'independent' && (!draft.reviewer?.trim() || !draft.provenance?.trim()))
  throw Error('EVALUATION_DRAFT_INCOMPLETE: 独立来源与事前真值必须由组织方提供');
const outputPath = path.resolve(outputName);
await fs.access(path.dirname(outputPath));
if (path.dirname(outputPath) !== path.dirname(draftPath)) throw Error('EVALUATION_DRAFT_LOCATION: 输出与输入草案须位于同一目录');
const cases = [];
for (const c of draft.cases) {
  if (typeof c.input !== 'string' || path.isAbsolute(c.input) || c.input.split(/[\\/]/).some((p: string) => !p || p === '..'))
    throw Error('EVALUATION_CASE_PATH');
  const file = path.resolve(path.dirname(draftPath), c.input), info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 4 * 1024 * 1024 ||
    !(await fs.realpath(file)).startsWith(await fs.realpath(path.dirname(draftPath)) + path.sep)) throw Error('EVALUATION_INPUT_PATH');
  const text = await fs.readFile(file, 'utf8'), payload = JSON.parse(text);
  if (draft.split === 'independent' && !c.provenance) throw Error('EVALUATION_CASE_PROVENANCE_REQUIRED');
  cases.push({ ...c, inputHash: contentHash(text),
    ...(c.task === 'scan' ? { contextHash: (await projectContext(payload.projectRoot, payload.configurationFiles)).inputHash } : {}) });
}
const environment = { core: CORE_VERSION, rules: RULE_VERSION, knowledge: KNOWLEDGE_VERSION, knowledgeHash: stableHash(PATTERNS),
  parser: discoverParser().version, artifacts: await evaluationArtifacts(process.cwd()),
  ...(draft.split === 'independent' ? { sourceExclusionsHash: (await excludedEvaluationSources(process.cwd())).hash } : {}),
  ...(draft.model ? { model: { endpoint: draft.model.endpoint, model: draft.model.model,
    identityHash: await evaluationModelIdentity(draft.model) } } : {}) };
const { frozenHash: _oldHash, environment: _oldEnvironment, model: _model, ...fields } = draft;
const frozen = { ...fields, schemaVersion: '1.0', frozenAt: new Date().toISOString(), environment, cases };
await fs.writeFile(outputPath, JSON.stringify({ ...frozen, frozenHash: stableHash(frozen) }, null, 2), { flag: 'wx' });
console.log('已生成新的冻结候选；须运行 evaluate 核对来源与身份。此操作不代表独立验收通过。');
