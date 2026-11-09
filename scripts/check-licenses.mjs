import fs from 'node:fs';

const required = [
  'LICENSE',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
  'PRIVACY.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'CHANGELOG.md',
  'sbom.json',
  'docs/legal/DATA-PROCESSING.md',
  'docs/legal/MODEL-LICENSE.md',
  'docs/legal/RELEASE-NOTES.md',
];

const missing = required.filter(file => !fs.existsSync(file));
if (missing.length) {
  console.error(`缺少开源/发行材料：${missing.join(', ')}`);
  process.exit(1);
}

let sbom;
try {
  sbom = JSON.parse(fs.readFileSync('sbom.json', 'utf8'));
} catch (error) {
  console.error(`sbom.json 不是合法 JSON：${error.message}`);
  process.exit(1);
}
if (sbom.bomFormat !== 'CycloneDX' || !Array.isArray(sbom.components)) {
  console.error('sbom.json 缺少 CycloneDX 格式或 components。');
  process.exit(1);
}
if (!sbom.components.some(component => component.name === '@quallens/core')) {
  console.error('sbom.json 未包含 @quallens/core。');
  process.exit(1);
}

console.log(`开源材料检查通过：${required.length} 份文件，SBOM ${sbom.components.length} 个组件。`);
