export function* arkTsTokens(source: string): Generator<{ text: string; kind?: string }> {
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|@[A-Za-z_$][\w$]*|\b(?:export|default|import|from|as|struct|class|interface|enum|extends|implements|private|public|protected|static|readonly|const|let|return|if|else|new|this|function|async|await|throw|try|catch|void|string|number|boolean|true|false|null|undefined)\b|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b/g;
  let position = 0;
  for (const match of source.matchAll(tokens)) {
    if (position < match.index) yield { text: source.slice(position, match.index) };
    const value = match[0], kind = value.startsWith('/') ? 'comment' : /^["'`]/.test(value) ? 'string'
      : value.startsWith('@') ? 'decorator' : /^\d/.test(value) ? 'number' : 'keyword';
    yield { text: value, kind };
    position = match.index + value.length;
  }
  if (position < source.length) yield { text: source.slice(position) };
}

// Presentation only: the HTML serializer escapes every token.
export function highlightArkTs(source: string): string {
  const escape = (text: string) => text.replace(/[&<>"']/g, value => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[value]!);
  return Array.from(arkTsTokens(source), ({ text, kind }) =>
    kind ? `<span class="tok-${kind}">${escape(text)}</span>` : escape(text)).join('');
}
