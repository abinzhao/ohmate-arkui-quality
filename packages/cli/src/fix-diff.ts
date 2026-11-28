import type { TextEdit } from '@quallens/contracts';
import { redactSecretsValue } from '@quallens/agent-runtime';

/** Presentation only. Never serialized into the machine response. */
export const fixDiffView = Symbol('fixDiffView');
export const MAX_FIX_REVIEW_BYTES = 256 * 1024;
export const FIX_DIFF_REDACTED = '差异含无法按行脱敏的内容，请在本地编辑器中核对。';

function escapeControls(value: string): string {
  return value.replace(/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function terminalText(value: string): string {
  return escapeControls(String(redactSecretsValue(value)));
}

function lines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function boundaries(parts: string[]): number[] {
  const offsets = [0];
  for (const line of parts) offsets.push(offsets[offsets.length - 1]! + line.length);
  return offsets;
}

/** Whole unchanged lines in the edit plan are anchors, even if neighboring lines have identical text. */
export function renderFixDiff(file: string, before: string, after: string, edits: readonly TextEdit[]): string {
  const oldLines = lines(before), newLines = lines(after);
  // Redact across line boundaries before formatting, so a change inside a
  // multiline credential cannot expose its body as ordinary code.
  const safeOld = lines(String(redactSecretsValue(before))), safeNew = lines(String(redactSecretsValue(after)));
  if (safeOld.length !== oldLines.length || safeNew.length !== newLines.length) return FIX_DIFF_REDACTED;
  const oldOffsets = boundaries(oldLines), newOffsets = boundaries(newLines);
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const result = [`--- a/${terminalText(file)}`, `+++ b/${terminalText(file)}`];
  let oldLine = 0, newLine = 0, oldHunk = 0, newHunk = 0;
  let oldStart = 0, newStart = 0;
  const range = (index: number, count: number) => `${count ? index + 1 : index},${count}`;
  const append = (prefix: string, line: string) => {
    const body = line.endsWith('\n') ? line.slice(0, -1) : line;
    result.push(prefix + escapeControls(body));
    if (!line.endsWith('\n')) result.push('\\ No newline at end of file');
  };
  const flush = () => {
    if (oldLine === oldHunk && newLine === newHunk) return;
    const removed = oldLines.slice(oldHunk, oldLine), added = newLines.slice(newHunk, newLine);
    if (removed.length !== added.length || removed.some((line, i) => line !== added[i])) {
      result.push(`@@ -${range(oldHunk, removed.length)} +${range(newHunk, added.length)} @@`);
      removed.forEach((_, i) => append('-', safeOld[oldHunk + i]!));
      added.forEach((_, i) => append('+', safeNew[newHunk + i]!));
    }
  };
  const unchanged = (oldEnd: number) => {
    const shift = newStart - oldStart;
    while (oldLine < oldLines.length && oldOffsets[oldLine + 1]! <= oldEnd) {
      const offset = oldOffsets[oldLine]!;
      if (offset >= oldStart) {
        while (newLine < newLines.length && newOffsets[newLine]! < offset + shift) newLine++;
        if (newOffsets[newLine] === offset + shift && oldLines[oldLine] === newLines[newLine]) {
          flush();
          oldHunk = oldLine + 1;
          newHunk = ++newLine;
        }
      }
      oldLine++;
    }
  };
  for (const edit of sorted) {
    unchanged(edit.start);
    newStart += edit.start - oldStart + edit.newText.length;
    oldStart = edit.end;
  }
  unchanged(before.length);
  oldLine = oldLines.length;
  newLine = newLines.length;
  flush();
  return result.length > 2 ? result.join('\n') : '';
}

export function inverseEdits(edits: readonly TextEdit[]): TextEdit[] {
  let shift = 0;
  return [...edits].sort((a, b) => a.start - b.start).map(edit => {
    const start = edit.start + shift;
    shift += edit.newText.length - (edit.end - edit.start);
    return { start, end: start + edit.newText.length, expectedText: edit.newText, newText: edit.expectedText };
  });
}
