import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter(file => !file.startsWith('packages/core/resources/'))
  .filter(file => !file.startsWith('packages/toolchain/resources/heavy/'))
  .filter(file => file !== 'scripts/check-secrets.mjs')
  .filter(file => fs.existsSync(`${root}/${file}`));

const patterns = [
  { name: '签名口令', re: /"(?:keyPassword|storePassword)"\s*:\s*"[^"\s][^"]*"/ },
  { name: '私钥', re: /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/ },
  { name: '模型凭据', re: /DEEPSEEK_API_KEY=(?!<|\$\{|$)[^\s"'`]{8,}/ },
  { name: '疑似 API Key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: '真实设备序列号', re: /\b33Z[0-9A-Z]{8,}\b/ },
];

const findings = [];
for (const file of files) {
  const text = fs.readFileSync(`${root}/${file}`, 'utf8');
  if (text.includes('\0')) continue;
  const lines = text.split('\n');
  for (const { name, re } of patterns) {
    for (let index = 0; index < lines.length; index += 1) {
      if (re.test(lines[index])) findings.push(`${file}:${index + 1} ${name}`);
    }
  }
}

if (findings.length) {
  console.error(`发现 ${findings.length} 处可能泄露的凭据或设备标识：`);
  for (const finding of findings) console.error(`- ${finding}`);
  process.exit(1);
}
console.log(`敏感信息检查通过：${files.length} 个跟踪文件，未发现凭据、私钥或真实设备序列号。`);
