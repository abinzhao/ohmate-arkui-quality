import { createHash } from 'node:crypto';

// 本地素材由用户通过文件选择器提供，编辑页不嵌入素材、不访问网络。
const script = String.raw`
(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const source = get('source'), result = get('result'), chooser = get('image'), save = get('save');
  const fields = ['x', 'y', 'w', 'h'].map(get);
  let version = 0, bitmap, crop, masks = [], origin, serial = 0;
  const note = text => { get('status').textContent = text; };
  const full = () => ({ x: 0, y: 0, w: bitmap.width, h: bitmap.height });
  function paint() {
    const src = source.getContext('2d'), ctx = result.getContext('2d', { alpha: false });
    source.width = bitmap.width; source.height = bitmap.height;
    src.drawImage(bitmap, 0, 0);
    result.width = crop.w; result.height = crop.h;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, crop.w, crop.h);
    ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
    ctx.fillStyle = '#000';
    for (const m of masks) ctx.fillRect(m.x - crop.x, m.y - crop.y, m.w, m.h);
    get('dimensions').textContent = crop.w + ' × ' + crop.h + ' 像素';
  }
  function fieldsFrom(rect) {
    [rect.x, rect.y, rect.w, rect.h].forEach((n, i) => { fields[i].value = n; });
  }
  function selection() {
    const [x, y, w, h] = fields.map(f => f.valueAsNumber);
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1 ||
        x + w > bitmap.width || y + h > bitmap.height) {
      note('所选区域超出原图，请重新框选或输入有效坐标。');
      return;
    }
    return { x, y, w, h };
  }
  chooser.addEventListener('change', async () => {
    const token = ++version, file = chooser.files[0];
    bitmap?.close(); bitmap = undefined; origin = undefined;
    source.width = result.width = 1;
    get('actions').disabled = true; get('views').hidden = true;
    if (!file) { note('尚未选择图片。'); return; }
    try {
      if (!file.size || file.size > 10 * 1024 * 1024) throw Error();
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => head[i] === n);
      const jpeg = head[0] === 255 && head[1] === 216 && head[2] === 255;
      if (!png && !jpeg) throw Error();
      const image = await createImageBitmap(file);
      if (token !== version) { image.close(); return; }
      if (image.width * image.height > 16000000 || Math.max(image.width, image.height) > 6000) {
        image.close(); throw Error();
      }
      bitmap = image; crop = full(); masks = [];
      fieldsFrom(crop); paint();
      get('views').hidden = false; get('actions').disabled = false; save.disabled = false;
      note('已加载。请在原图上框选，或填写像素坐标。');
    } catch {
      if (token === version) note('无法加载。请选择不超过 10 MiB、1600 万像素且单边不超过 6000 的 PNG 或 JPEG。');
    }
  });
  function point(event) {
    const box = source.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(source.width, Math.round((event.clientX - box.left) * source.width / box.width))),
      y: Math.max(0, Math.min(source.height, Math.round((event.clientY - box.top) * source.height / box.height)))
    };
  }
  source.addEventListener('pointerdown', event => {
    if (!bitmap || !event.isPrimary || event.button !== 0) return;
    origin = point(event); source.setPointerCapture(event.pointerId);
  });
  source.addEventListener('pointercancel', () => { origin = undefined; });
  source.addEventListener('pointerup', event => {
    if (!origin || !event.isPrimary) return;
    const end = point(event);
    const rect = { x: Math.min(origin.x, end.x), y: Math.min(origin.y, end.y),
      w: Math.abs(origin.x - end.x), h: Math.abs(origin.y - end.y) };
    origin = undefined;
    if (!rect.w || !rect.h) return;
    fieldsFrom(rect); paint();
    const ctx = source.getContext('2d');
    ctx.lineWidth = Math.max(2, Math.round(source.width / Math.max(source.clientWidth, 1)) * 2);
    ctx.strokeStyle = '#159c83'; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    note('区域已选，可裁剪或添加不透明遮盖。');
  });
  get('crop').addEventListener('click', () => {
    const rect = selection(); if (!rect) return;
    crop = rect; paint(); note('已更新裁剪范围。');
  });
  get('cover').addEventListener('click', () => {
    const rect = selection(); if (!rect) return;
    if (masks.length >= 32) { note('每张图最多 32 个遮盖区。'); return; }
    masks.push(rect); paint(); note('已遮盖。请核对导出图。');
  });
  get('undo').addEventListener('click', () => {
    if (!masks.length) { note('暂无可撤销的遮盖。'); return; }
    masks.pop(); paint(); note('已撤销最后一个遮盖。');
  });
  get('reset').addEventListener('click', () => {
    crop = full(); masks = []; fieldsFrom(crop); paint(); note('已恢复为完整原图。');
  });
  save.addEventListener('click', () => {
    const token = version; save.disabled = true;
    result.toBlob(blob => {
      if (token !== version) return;
      save.disabled = false;
      if (!blob || blob.size > 10 * 1024 * 1024) { note('导出失败或超出 10 MiB，请缩小裁剪范围。'); return; }
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.download = 'review-' + Date.now() + '-' + ++serial + '.png';
      link.href = url; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      note('已生成本地 PNG。只有在 CLI 中点名并批准的文件才会发送。');
    }, 'image/png');
  });
})();
`;

export function appGalleryImageEditor(): string {
  const hash = createHash('sha256').update(script).digest('base64');
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>QualLens · 截图预处理</title>
<style>
  :root{color-scheme:light dark;--paper:light-dark(#f4f4ee,#151c19);--ink:light-dark(#18241e,#eef4ed);
    --edge:light-dark(#c1c8bd,#48594f);--hint:light-dark(#40584b,#b7cdbf);--accent:light-dark(#07573d,#a4e5c8)}
  *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.55 "PingFang SC","Microsoft YaHei",sans-serif}
  main{max-width:76rem;margin:auto;padding:clamp(1rem,4vw,3rem)}header{border-bottom:1px solid var(--edge);padding-bottom:1rem}
  .label{margin:0;color:var(--accent);font:600 .8rem/1.4 ui-monospace,monospace;letter-spacing:.08em}
  h1{margin:.3rem 0;font-size:clamp(1.7rem,5vw,3rem);line-height:1.2}p{margin:.5rem 0}
  .file{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;padding:1.2rem 0}.file input{max-width:100%}
  fieldset{border:1px solid var(--edge);border-radius:.75rem;margin:0;padding:.8rem;min-width:0}
  .inputs,.buttons{display:flex;flex-wrap:wrap;gap:.55rem;align-items:end}.buttons{margin-top:.8rem}
  label{font-size:.87rem}input[type=number]{display:block;width:5rem;max-width:100%;font:inherit}
  button,input::file-selector-button,input[type=number]{border:1px solid var(--edge);border-radius:.5rem;padding:.42rem .7rem}
  button,input::file-selector-button{font:inherit;cursor:pointer}button:disabled{cursor:default}
  button.primary{font-weight:650;color:var(--paper);background:var(--accent)}
  :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  #status{min-height:1.55rem;color:var(--hint);overflow-wrap:anywhere}
  #views:not([hidden]){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.25rem}
  figure{margin:0;min-width:0}figcaption{padding:.5rem 0;font-weight:650}
  canvas{display:block;max-width:100%;width:auto;height:auto}
  #source{cursor:crosshair;touch-action:none}@media(max-width:650px){#views:not([hidden]){grid-template-columns:minmax(0,1fr)}}
</style>
<main>
  <header><p class="label">QUALLENS / APPGALLERY</p><h1>截图预处理</h1>
    <p>在本机选图、裁剪或遮盖，确认导出画面后保存副本。此页不会上传图片。</p></header>
  <label class="file" for="image">选择一张截图 <input id="image" type="file" accept="image/png,image/jpeg"></label>
  <fieldset id="actions" disabled>
    <legend>编辑区域 · 原图像素</legend>
    <div class="inputs">
      <label>左边<input id="x" type="number" min="0" step="1"></label>
      <label>上边<input id="y" type="number" min="0" step="1"></label>
      <label>宽度<input id="w" type="number" min="1" step="1"></label>
      <label>高度<input id="h" type="number" min="1" step="1"></label>
    </div>
    <div class="buttons">
      <button id="crop" type="button">裁剪</button><button id="cover" type="button">添加黑色遮盖</button>
      <button id="undo" type="button">撤销遮盖</button><button id="reset" type="button">重置</button>
      <button id="save" class="primary" type="button">下载 PNG 副本</button>
    </div>
  </fieldset>
  <p id="status" role="status">尚未选择图片。</p>
  <div id="views" hidden>
    <figure><figcaption>原图 · 可拖动框选</figcaption><canvas id="source" aria-label="原图预览；也可通过像素输入选择区域"></canvas></figure>
    <figure><figcaption>导出预览 · <span id="dimensions"></span></figcaption><canvas id="result" aria-label="处理后 PNG 画面"></canvas></figure>
  </div>
</main>
<script>${script}</script>
</html>`;
}
