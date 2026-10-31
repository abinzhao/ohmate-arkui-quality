import { escapeHtml } from './reports.js';

// This is presentation-only tokenization: every byte is escaped, and no source is evaluated.
export function highlightArkTs(source: string): string {
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|@[A-Za-z_$][\w$]*|\b(?:export|default|import|from|as|struct|class|interface|enum|extends|implements|private|public|protected|static|readonly|const|let|return|if|else|new|this|function|async|await|throw|try|catch|void|string|number|boolean|true|false|null|undefined)\b|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b/g;
  let result = '', position = 0;
  for (const match of source.matchAll(tokens)) {
    result += escapeHtml(source.slice(position, match.index));
    const value = match[0], kind = value.startsWith('/') ? 'comment' : /^["'`]/.test(value) ? 'string'
      : value.startsWith('@') ? 'decorator' : /^\d/.test(value) ? 'number' : 'keyword';
    result += `<span class="tok-${kind}">${escapeHtml(value)}</span>`;
    position = match.index + value.length;
  }
  return result + escapeHtml(source.slice(position));
}
