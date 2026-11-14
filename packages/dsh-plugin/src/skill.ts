import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-skill';

export const name = 'quallens-skill';
export const inject = ['skills'];

const skillPath = fileURLToPath(new URL('../skills/quallens-harmonyos/SKILL.md', import.meta.url));

export function apply(ctx: Context): void {
  const content = readFileSync(skillPath, 'utf8');
  ctx.skills.register({
    name: 'quallens-harmonyos',
    description: 'QualLens HarmonyOS/ArkTS/ArkUI quality: deterministic scan, diagnosis, deep analysis, governance, design review, and AppGallery precheck.',
    whenToUse: 'Use when the workspace contains build-profile.json5/oh-package.json5, or the user asks about ArkTS/ArkUI quality, crashes, design review, or AppGallery readiness.',
    content,
    source: 'bundled',
    provider: 'quallens',
    resourceBase: { kind: 'directory', path: dirname(skillPath) },
    invocation: { modelInvocable: true, userInvocable: true },
  });
}
