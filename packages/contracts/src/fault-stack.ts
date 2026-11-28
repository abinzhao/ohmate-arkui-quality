/** Select only frames explicitly attributed to the Native fault, not other threads or allocator history. */
export function nativeFaultStackLines(lines: readonly string[], gwpAsan = false): string[] {
  const start = lines.findIndex(line => gwpAsan
    ? line.trim() === '*** GWP-ASan detected a memory error ***'
    : /^\s*Fault thread info\s*[:：]/i.test(line));
  if (start < 0) return [];
  const framePattern = gwpAsan ? /^#\d+\s+0x[\da-f]+\b/i : /^(?:#\d+\s+(?:pc|at)\b|at\s+)/;
  const frames: string[] = [];
  let seenTid = false;
  for (let i = start + 1; i < lines.length && frames.length < 200; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (gwpAsan && !frames.length && /^(?:(?:Use After Free|Double Free|Buffer Over(?:flow|read)|Buffer Underflow|Invalid Free)\s+at\b|Stacktrace\s*[:：])/i.test(line)) continue;
    if (!gwpAsan && !seenTid && !frames.length && /^Tid\s*[:：]\s*\d+\b/i.test(line)) {
      seenTid = true;
      continue;
    }
    if (!framePattern.test(line)) break;
    frames.push(line);
  }
  return frames;
}
