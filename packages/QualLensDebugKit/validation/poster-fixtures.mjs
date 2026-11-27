import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { rasterizeSvg } from '../../core/src/assets/raster.ts';

// Build distinct, full-size inputs without depending on any prior host acceptance evidence.
export async function writePosterShots(directory) {
  await fs.mkdir(directory, { recursive: true });
  for (const [index, color] of ['#154b89', '#195f49', '#734741'].entries()) {
    const stem = path.join(directory, `shot-${index + 1}`);
    const y = 260 + index * 140;
    await fs.writeFile(`${stem}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">
<defs><linearGradient id="surface" x2="0" y2="1"><stop stop-color="${color}"/><stop offset="1" stop-color="#162338"/></linearGradient></defs>
<rect width="1080" height="1920" fill="url(#surface)"/>
<rect x="72" y="${y}" width="936" height="280" rx="36" fill="#f4f7fa"/>
<rect x="120" y="${y + 56}" width="440" height="28" rx="14" fill="${color}"/>
<rect x="120" y="${y + 114}" width="680" height="18" rx="9" fill="#adb9ce"/>
<rect x="120" y="${y + 178}" width="240" height="52" rx="26" fill="${color}"/>
</svg>`);
    assert.ok(await rasterizeSvg(`${stem}.svg`, `${stem}.png`, AbortSignal.timeout(50000)),
      'POSTER_FIXTURE_PNG: screenshot rasterizer is required');
  }
}
