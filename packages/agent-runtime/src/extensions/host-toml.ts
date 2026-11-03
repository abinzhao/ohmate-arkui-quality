export const sectionStart = '# OHMate managed MCP begin\n';
export const sectionEnd = '# OHMate managed MCP end\n';
/** 保守识别共享TOML的结构。不能确定字符串/键边界时拒绝编辑，保留原始字节。 */
export function assertNoOhmateTable(text: string): void {
  if (text.includes('OHMate managed MCP') || /[\0\uFFFD]/.test(text)) throw Error('HOST_CONFLICT');
  let table: string[] = [], depth = 0;
  for (const line of text.split(/\r?\n/)) {
    let visible = '', quote = '', escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (!quote && ch === '#') break;
      if (escaped) { escaped = false; visible += '_'; continue; }
      if (quote && ch === '\\' && quote === '"') { escaped = true; visible += ch; continue; }
      if (ch === quote) { quote = ''; visible += ch; }
      else if (!quote && (ch === '"' || ch === "'")) {
        if (line.slice(i, i + 3) === ch.repeat(3)) throw Error('HOST_TOML_UNSUPPORTED');
        quote = ch; visible += ch;
      } else visible += ch;
    }
    if (quote || escaped) throw Error('HOST_TOML_UNSUPPORTED');
    const value = visible.trim(); if (!value) continue;
    if (!depth && value.startsWith('[')) {
      const match = /^\[\[?([^\[\]]+)\]\]?$/.exec(value);
      if (!match) throw Error('HOST_TOML_UNSUPPORTED');
      table = keyParts(match[1]);
      if (table[0] === 'mcp_servers' && (table.length === 1 && value.startsWith('[[') || table[1] === 'ohmate'))
        throw Error('HOST_CONFLICT');
      continue;
    }
    if (!depth) {
      const match = /^(.+?)\s*=(.*)$/.exec(value);
      if (!match) throw Error('HOST_TOML_UNSUPPORTED');
      const keys = [...table, ...keyParts(match[1])];
      if (keys[0] === 'mcp_servers' && (keys.length === 1 || keys[1] === 'ohmate')) throw Error('HOST_CONFLICT');
    }
    // 数组与inline table可以跨行；字符串内部的结构字符不参与深度。
    let quoted = '', escape = false;
    for (const ch of visible) {
      if (escape) { escape = false; continue; }
      if (quoted) { if (ch === '\\' && quoted === '"') escape = true; else if (ch === quoted) quoted = ''; continue; }
      if (ch === '"' || ch === "'") quoted = ch;
      else if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      if (depth < 0) throw Error('HOST_TOML_UNSUPPORTED');
    }
  }
  if (depth) throw Error('HOST_TOML_UNSUPPORTED');
}
function keyParts(value: string): string[] {
  const parts: string[] = [];
  let rest = value.trim();
  while (rest) {
    const match = /^(?:([A-Za-z0-9_-]+)|"([^"\\]*)"|'([^']*)')\s*(\.|$)\s*/.exec(rest);
    if (!match) throw Error('HOST_TOML_UNSUPPORTED');
    parts.push(match[1] ?? match[2] ?? match[3]); rest = rest.slice(match[0].length);
    if (match[4] && !rest) throw Error('HOST_TOML_UNSUPPORTED');
  }
  if (!parts.length) throw Error('HOST_TOML_UNSUPPORTED');
  return parts;
}
/** 仅接收本产品已支持的stdio字段，不能借受管段修改宿主其他权限。 */
export function validateMcpSection(section: string): void {
  if (typeof section !== 'string' || section.length > 16384 || !section.startsWith(sectionStart + '[mcp_servers.ohmate]\n') ||
    !section.endsWith(sectionEnd)) throw Error('HOST_SECTION');
  const lines = section.slice((sectionStart + '[mcp_servers.ohmate]\n').length, -sectionEnd.length).trim().split('\n');
  const seen = new Set<string>();
  for (const line of lines) {
    const match = /^(command|args|cwd|startup_timeout_sec|tool_timeout_sec) = (.+)$/.exec(line);
    if (!match || seen.has(match[1])) throw Error('HOST_SECTION');
    seen.add(match[1]); let value: unknown;
    try { value = JSON.parse(match[2]); } catch { throw Error('HOST_SECTION'); }
    if (match[1] === 'args') {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string' || /[\0\r\n]/.test(v))) throw Error('HOST_SECTION');
    } else if (match[1].endsWith('_sec')) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 300) throw Error('HOST_SECTION');
    } else if (typeof value !== 'string' || !value.startsWith('/') || /[\0\r\n]/.test(value)) throw Error('HOST_SECTION');
  }
  if (!seen.has('command') || !seen.has('args')) throw Error('HOST_SECTION');
}
