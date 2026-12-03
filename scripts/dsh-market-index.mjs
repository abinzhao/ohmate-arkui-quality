import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DSH_PLUGIN_NAME = '@quallens/dsh-plugin';

const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Seconds of the current source commit, so rebuilding the same tree writes the same index. */
function sourceTimestamp(root) {
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  if (Number.isSafeInteger(epoch) && epoch > 0) return epoch;
  try {
    const value = Number(execFileSync('git', ['show', '-s', '--format=%ct', 'HEAD'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
    }).trim());
    if (Number.isSafeInteger(value) && value > 0) return value;
  } catch { /* not a Git checkout */ }
  return Math.floor(Date.now() / 1000);
}

function localized(english, chinese) {
  return { en: english, zh: chinese };
}

/**
 * Build the DSH plugin market index (format 1) for the current release.
 * The index is what the DSH "发现" tab reads; the exact npm package name is
 * also installable directly from DSH's "添加插件" dialog.
 */
export function buildMarketIndex({ version, packageJson, root }) {
  if (!SEMVER.test(version)) throw Error(`DSH_INDEX_VERSION: ${version}`);
  const dsh = packageJson.engines?.dsh;
  if (typeof dsh !== 'string' || !dsh.trim()) throw Error('DSH_INDEX_ENGINE: packages/dsh-plugin/package.json 缺少 engines.dsh');
  const repositoryUrl = String(packageJson.repository?.url ?? '').replace(/\.git$/u, '');
  if (!/^https:\/\/[^/]+\/[^/]+\/[^/]+$/u.test(repositoryUrl))
    throw Error(`DSH_INDEX_REPOSITORY: ${repositoryUrl}`);
  const directory = packageJson.repository?.directory;
  if (typeof directory !== 'string' || !directory.trim()) throw Error('DSH_INDEX_DIRECTORY');
  const keywords = Array.isArray(packageJson.keywords)
    ? packageJson.keywords.filter(item => typeof item === 'string' && item.trim())
    : [];
  return {
    format: 1,
    title: localized('QualLens', 'QualLens 质镜'),
    description: localized(
      'Local-first HarmonyOS/ArkUI quality checks, diagnostics and documentation for DeepSeek Harness.',
      '面向 DeepSeek Harness 的本地优先 HarmonyOS/ArkUI 质量检查、诊断与文档工具。'
    ),
    metadata: {
      categories: { quality: { title: localized('Code quality', '代码质量') } },
      labels: { harmonyos: { title: localized('HarmonyOS', '鸿蒙') } },
      sortKeys: {}
    },
    plugins: [{
      name: DSH_PLUGIN_NAME,
      title: localized('QualLens for DeepSeek Harness', 'QualLens 鸿蒙质量插件'),
      description: localized(
        'Deterministic HarmonyOS/ArkTS/ArkUI scan, diagnosis, governance, design review and documentation tools with a routing skill.',
        '提供确定性的 HarmonyOS/ArkTS/ArkUI 扫描、诊断、治理、设计审阅与文档工具，并附带路由技能。'
      ),
      author: 'QualLens',
      ...typeof packageJson.homepage === 'string' && /^https?:\/\//u.test(packageJson.homepage)
        ? { homepage: packageJson.homepage } : {},
      repository: { url: repositoryUrl, directory },
      metadata: {
        category: 'quality',
        keywords: [...new Set(['dsh-plugin', 'harmonyos', 'arkui', 'arkts', ...keywords])],
        labels: ['harmonyos'],
        sortKeys: {}
      },
      versions: [{
        version,
        publishTimestamp: sourceTimestamp(root),
        source: { type: 'npm' },
        engines: { dsh }
      }]
    }]
  };
}

/** Structural checks shared by the publisher and its regression test. */
export function validateMarketIndex(index) {
  if (index?.format !== 1) throw Error('DSH_INDEX_FORMAT');
  if (!index.title?.en || !index.description?.en) throw Error('DSH_INDEX_LOCALE');
  const plugin = index.plugins?.[0];
  if (!plugin || plugin.name !== DSH_PLUGIN_NAME) throw Error('DSH_INDEX_PLUGIN');
  if (!plugin.title?.en || !plugin.description?.en) throw Error('DSH_INDEX_PLUGIN_LOCALE');
  if (!/^https:\/\/[^/]+\/[^/]+\/[^/]+$/u.test(plugin.repository?.url ?? '')) throw Error('DSH_INDEX_PLUGIN_REPOSITORY');
  if (!plugin.metadata?.keywords?.includes('dsh-plugin')) throw Error('DSH_INDEX_KEYWORDS');
  const version = plugin.versions?.[0];
  if (!version || !SEMVER.test(version.version)) throw Error('DSH_INDEX_PLUGIN_VERSION');
  if (!Number.isSafeInteger(version.publishTimestamp) || version.publishTimestamp <= 0) throw Error('DSH_INDEX_TIMESTAMP');
  if (version.source?.type !== 'npm') throw Error('DSH_INDEX_SOURCE');
  if (typeof version.engines?.dsh !== 'string' || !version.engines.dsh.trim()) throw Error('DSH_INDEX_ENGINE');
  return index;
}

/** Write and return a validated index document. */
export async function writeMarketIndex(file, { version, packageJson, root }) {
  const index = validateMarketIndex(buildMarketIndex({ version, packageJson, root }));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(index, null, 2) + '\n');
  return index;
}
