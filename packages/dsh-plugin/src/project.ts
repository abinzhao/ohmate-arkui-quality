import path from 'node:path';

export const PROJECT_MARKERS = ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts'] as const;

/** Find the nearest directory containing all QualLens HarmonyOS project markers. */
export async function findProjectRoot(
  start: string,
  exists: (candidate: string) => Promise<boolean>,
  maxDepth = 12,
): Promise<string | undefined> {
  let current = path.resolve(start);
  for (let depth = 0; depth < maxDepth; depth++) {
    let complete = true;
    for (const marker of PROJECT_MARKERS) {
      if (!(await exists(path.join(current, marker)))) { complete = false; break; }
    }
    if (complete) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}
