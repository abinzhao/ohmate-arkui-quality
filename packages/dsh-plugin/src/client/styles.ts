/**
 * The plugin's visual layer, written against DSH's own design tokens.
 *
 * Every colour, radius and type step comes from the host's `--dsw-*` and
 * `--dsh-*` sheets so the panel and the cards follow the active palette, font
 * size and font family exactly as DSH's own surfaces do. Each `var()` keeps a
 * neutral fallback: a host that does not publish a token still renders a sane
 * control instead of an invisible one.
 */

/** One line of the shared stylesheet, split so the file stays readable. */
const LINES: string[] = [
  // --- surface and type ---------------------------------------------------
  `.ql-root{font-family:var(--dsw-font-family,var(--dsh-font-family-text,system-ui));font-size:var(--dsh-content-font-size,13px);`,
  `line-height:1.5;color:var(--dsw-alias-label-primary,#1c1d21);-webkit-font-smoothing:antialiased}`,
  `.ql-root *{box-sizing:border-box}`,
  `.ql-mono{font-family:var(--ds-font-family-code,var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace));`,
  `font-size:var(--dsh-code-font-size,11.5px)}`,
  `.ql-sub{color:var(--dsw-alias-label-tertiary,#8b8d96);font-size:calc(var(--dsh-content-font-size,13px) - 1px)}`,
  `.ql-meta{color:var(--dsw-alias-label-secondary,#5b5d66);font-size:calc(var(--dsh-content-font-size,13px) - 1px)}`,
  `.ql-hair{border:0;border-top:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}`,

  // --- scroll surface -----------------------------------------------------
  `.ql-scroll{overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;`,
  `scrollbar-color:var(--dsh-scrollbar-thumb,rgba(0,0,0,.16)) transparent}`,
  `.ql-scroll::-webkit-scrollbar{width:var(--dsh-scrollbar-width,5px)}`,
  `.ql-scroll::-webkit-scrollbar-thumb{background:var(--dsh-scrollbar-thumb,rgba(0,0,0,.16));`,
  `border-radius:999px;border:var(--dsh-scrollbar-thumb-border,1px) solid transparent;background-clip:content-box}`,
  `.ql-scroll::-webkit-scrollbar-thumb:hover{background:var(--dsh-scrollbar-thumb-hover,rgba(0,0,0,.26));background-clip:content-box}`,
  `.ql-scroll::-webkit-scrollbar-track{background:transparent}`,

  // --- header + tabs ------------------------------------------------------
  `.ql-head{display:flex;flex-direction:column;gap:8px;padding:10px 12px 8px;`,
  `border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}`,
  `.ql-title{font-size:calc(var(--dsh-content-font-size,13px) + 1px);font-weight:600;letter-spacing:.01em}`,
  `.ql-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;padding:2px;`,
  `border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1));`,
  `border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l1,rgba(0,0,0,.04))}`,
  `.ql-tab{min-width:0;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5b5d66);`,
  `font:inherit;font-size:calc(var(--dsh-content-font-size,13px) - 1.5px);line-height:22px;padding:0 6px;border-radius:var(--dsw-radius-xs,4px);`,
  `cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background var(--ds-transition-duration-fast,.1s) ease,color var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-tab:hover{color:var(--dsw-alias-label-primary,#1c1d21)}`,
  `.ql-tab[aria-selected="true"]{background:var(--dsw-alias-bg-elevated,var(--dsw-alias-card-fill,#fff));`,
  `color:var(--dsw-alias-label-primary,#1c1d21);font-weight:600;box-shadow:var(--dsw-elevation-stroke,0 1px 2px rgba(0,0,0,.06))}`,
  `.ql-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:1px}`,

  // --- cards --------------------------------------------------------------
  `.ql-card{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);`,
  `background:var(--dsw-alias-card-fill,#f7f7f8);border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}`,
  `.ql-card-hd{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}`,
  `.ql-card-toggle{appearance:none;border:0;background:transparent;padding:0;margin:0;width:100%;font:inherit;`,
  `color:inherit;text-align:left;cursor:pointer;border-radius:var(--dsw-radius-xs,4px)}`,
  `.ql-card-toggle:hover .ql-card-title{color:var(--dsw-alias-state-business-primary,#4176e6)}`,
  `.ql-card-toggle:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:2px}`,
  `.ql-chevron{display:inline-block;width:10px;color:var(--dsw-alias-label-tertiary,#8b8d96);`,
  `transition:transform var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-chevron-open{transform:rotate(90deg)}`,
  `.ql-card-title{font-size:var(--dsh-content-font-size,13px);font-weight:600;color:var(--dsw-alias-label-primary,#1c1d21)}`,
  `.ql-card-meta{margin-left:auto;color:var(--dsw-alias-label-tertiary,#8b8d96);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px);white-space:nowrap}`,
  `.ql-block{display:flex;flex-direction:column;gap:6px}`,
  `.ql-block-hd{display:flex;align-items:baseline;gap:6px;color:var(--dsw-alias-label-tertiary,#8b8d96);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px);font-weight:500}`,
  `.ql-line{display:flex;align-items:flex-start;gap:6px;min-width:0}`,
  `.ql-line-body{min-width:0;flex:1 1 auto}`,
  `.ql-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
  `.ql-wrap{overflow-wrap:anywhere;word-break:break-word}`,

  // --- status marks -------------------------------------------------------
  `.ql-pill{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border-radius:999px;`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px);font-weight:500;white-space:nowrap;`,
  `border:var(--dsh-hairline-width,1px) solid currentColor}`,
  `.ql-pill-ok{color:var(--dsw-alias-state-success-primary,#1f9254);background:var(--dsw-alias-state-success-tertiary,rgba(31,146,84,.08))}`,
  `.ql-pill-warn{color:var(--dsw-alias-state-warn-primary,#b25e09);background:var(--dsw-alias-state-warn-tertiary,rgba(178,94,9,.08))}`,
  `.ql-pill-err{color:var(--dsw-alias-state-error-primary,#c02c2c);background:var(--dsw-alias-state-error-secondary,rgba(192,44,44,.08))}`,
  `.ql-pill-info{color:var(--dsw-alias-state-business-primary,#4176e6);background:transparent}`,
  `.ql-pill-idle{color:var(--dsw-alias-state-idle-primary,#8b8d96);background:transparent}`,
  `.ql-dot{width:6px;height:6px;border-radius:50%;flex:none;margin-top:6px;background:currentColor}`,

  // --- chips --------------------------------------------------------------
  `.ql-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:var(--dsw-radius-xs,4px);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px);color:var(--dsw-alias-label-secondary,#5b5d66);`,
  `background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1));border:var(--dsh-hairline-width,1px) solid transparent;white-space:nowrap}`,
  `.ql-chip-btn{cursor:pointer;font-family:inherit;transition:background var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-chip-btn:hover{background:var(--dsw-alias-card-fill-hover,rgba(127,127,127,.18))}`,
  `.ql-chip-on{color:var(--dsw-alias-state-business-primary,#4176e6);border-color:currentColor;background:transparent}`,
  `.ql-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:1px}`,

  // --- buttons ------------------------------------------------------------
  `.ql-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 10px;`,
  `border-radius:var(--dsw-radius-sm,8px);font:inherit;font-size:calc(var(--dsh-content-font-size,13px) - 1px);font-weight:500;`,
  `cursor:pointer;white-space:nowrap;color:var(--dsw-alias-label-primary,#1c1d21);background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1));`,
  `border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));`,
  `transition:background var(--ds-transition-duration-fast,.1s) ease,opacity var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-btn:hover:not(:disabled){background:var(--dsw-alias-card-fill-hover,rgba(127,127,127,.18))}`,
  `.ql-btn:disabled{opacity:.45;cursor:default}`,
  `.ql-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:1px}`,
  `.ql-btn-primary{color:var(--dsw-alias-label-on-color,#fff);background:var(--dsw-alias-button-primary-fill,#4176e6);border-color:transparent}`,
  `.ql-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#3a68cc)}`,
  `.ql-btn-ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary,#5b5d66)}`,
  `.ql-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,#1c1d21)}`,
  `.ql-btn-sm{height:22px;padding:0 8px;font-size:calc(var(--dsh-content-font-size,13px) - 2px)}`,

  // --- form controls ------------------------------------------------------
  `.ql-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}`,
  `.ql-field{display:flex;flex-direction:column;gap:4px;min-width:0}`,
  `.ql-field-label{color:var(--dsw-alias-label-tertiary,#8b8d96);font-size:calc(var(--dsh-content-font-size,13px) - 2px)}`,
  `.ql-input{width:100%;font:inherit;font-size:calc(var(--dsh-content-font-size,13px) - 1px);line-height:20px;`,
  `padding:3px 8px;border-radius:var(--dsw-radius-sm,8px);color:var(--dsw-alias-label-primary,#1c1d21);`,
  `background:var(--dsw-alias-fill-l1,rgba(127,127,127,.06));border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));`,
  `transition:border-color var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-input::placeholder{color:var(--dsw-alias-label-quaternary,#a8aab2)}`,
  `.ql-input:hover{border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.16))}`,
  `.ql-input:focus{outline:none;border-color:var(--dsw-focus-ring-color,#4176e6)}`,
  `.ql-input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:-1px}`,
  `.ql-textarea{resize:vertical;min-height:44px;line-height:1.45;font-family:var(--ds-font-family-code,ui-monospace,Menlo,monospace);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px)}`,
  `.ql-select{appearance:none;padding-right:22px;cursor:pointer;`,
  `background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);`,
  `background-position:calc(100% - 12px) 9px,calc(100% - 8px) 9px;background-size:4px 4px;background-repeat:no-repeat}`,

  // --- links and rows -----------------------------------------------------
  `.ql-link{appearance:none;border:0;background:none;padding:0;font:inherit;color:var(--dsw-alias-link,#4176e6);`,
  `cursor:pointer;text-align:left;overflow-wrap:anywhere;font-family:var(--ds-font-family-code,ui-monospace,Menlo,monospace);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 2px);text-decoration:none}`,
  `.ql-link:hover{text-decoration:underline}`,
  `.ql-link:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:1px;border-radius:2px}`,
  `.ql-kv{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:calc(var(--dsh-content-font-size,13px) - 1px)}`,
  `.ql-kv-k{flex:none;color:var(--dsw-alias-label-tertiary,#8b8d96)}`,
  `.ql-kv-v{min-width:0;color:var(--dsw-alias-label-secondary,#5b5d66);overflow-wrap:anywhere}`,

  // --- empty and note -----------------------------------------------------
  `.ql-empty{padding:14px 12px;border-radius:var(--dsw-radius-md,12px);border:var(--dsh-hairline-width,1px) dashed var(--dsw-alias-border-l2,rgba(0,0,0,.12));`,
  `color:var(--dsw-alias-label-tertiary,#8b8d96);font-size:calc(var(--dsh-content-font-size,13px) - 1px);text-align:center}`,
  `.ql-note{color:var(--dsw-alias-label-tertiary,#8b8d96);font-size:calc(var(--dsh-content-font-size,13px) - 2px);line-height:1.5}`,
  `.ql-flash{color:var(--dsw-alias-state-business-primary,#4176e6);font-size:calc(var(--dsh-content-font-size,13px) - 2px)}`,

  // --- swatches -----------------------------------------------------------
  // --- install hint --------------------------------------------------------
  `.ql-hint{display:flex;align-items:center;gap:8px;min-width:0;margin:0 0 6px;padding:6px 8px;`,
  `border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-fill-l1,rgba(127,127,127,.07));`,
  `border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}`,
  `.ql-hint-title{font-weight:600;white-space:nowrap}`,
  `.ql-hint-body{min-width:0;flex:1 1 auto;color:var(--dsw-alias-label-secondary,#5b5d66);`,
  `font-size:calc(var(--dsh-content-font-size,13px) - 1px)}`,
  `.ql-hint-actions{display:flex;gap:4px;flex:none}`,
  `.ql-link-row{display:inline-flex;align-items:center;gap:6px;max-width:100%}`,
  `.ql-link-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
  `.ql-chip-role{height:16px;font-size:calc(var(--dsh-content-font-size,13px) - 3px);`,
  `color:var(--dsw-alias-label-tertiary,#8b8d96);background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1))}`,
  // --- card v2: conclusion line, metric tiles, points ----------------------
  `.ql-card-headline{font-size:calc(var(--dsh-content-font-size,13px) + 0.5px);font-weight:600;`,
  `color:var(--dsw-alias-label-primary,#1c1d21);line-height:1.4}`,
  `.ql-metrics{display:flex;gap:6px;flex-wrap:wrap}`,
  `.ql-metric{display:flex;flex-direction:column;gap:1px;min-width:56px;padding:4px 8px;`,
  `border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-fill-l1,rgba(127,127,127,.07))}`,
  `.ql-metric-value{font-size:calc(var(--dsh-content-font-size,13px) + 2px);font-weight:600;line-height:1.2;`,
  `color:var(--dsw-alias-label-primary,#1c1d21);font-variant-numeric:tabular-nums}`,
  `.ql-metric-label{font-size:calc(var(--dsh-content-font-size,13px) - 2px);color:var(--dsw-alias-label-tertiary,#8b8d96)}`,
  `.ql-bullets{display:flex;flex-direction:column;gap:2px}`,
  `.ql-bullet{font-size:calc(var(--dsh-content-font-size,13px) - 1px);color:var(--dsw-alias-label-secondary,#5b5d66)}`,
  `.ql-details-toggle{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;appearance:none;border:0;`,
  `background:transparent;padding:0;font:inherit;font-size:calc(var(--dsh-content-font-size,13px) - 1.5px);`,
  `color:var(--dsw-alias-label-tertiary,#8b8d96);cursor:pointer}`,
  `.ql-details-toggle:hover{color:var(--dsw-alias-label-primary,#1c1d21)}`,
  `.ql-details-toggle:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:2px}`,

  // --- trend row -----------------------------------------------------------
  `.ql-trend{display:flex;align-items:flex-end;gap:4px;height:34px}`,
  `.ql-trend-bar{width:10px;border-radius:2px;background:var(--dsw-alias-fill-l3,rgba(127,127,127,.22))}`,
  `.ql-trend-now{background:var(--dsw-alias-state-business-primary,#4176e6)}`,
  // --- design preview frames ----------------------------------------------
  `.ql-frames{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;padding:2px 0}`,
  `.ql-frame{border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));`,
  `border-radius:var(--dsw-radius-sm,8px);overflow:hidden;background:var(--dsw-alias-fill-l1,rgba(127,127,127,.05));`,
  `display:flex;flex-direction:column;flex:none}`,
  `.ql-frame-phone{width:96px;height:176px}`,
  `.ql-frame-foldable{width:112px;height:168px}`,
  `.ql-frame-tablet{width:132px;height:164px}`,
  `.ql-frame-pc{width:176px;height:132px}`,
  `.ql-frame-bar{height:16px;display:flex;align-items:center;padding:0 6px;font-size:10px;`,
  `color:var(--dsw-alias-label-tertiary,#8b8d96);border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}`,
  `.ql-frame-body{padding:6px;display:flex;flex-direction:column;gap:4px;flex:1 1 auto;min-height:0}`,
  `.ql-frame-title{font-size:11px;font-weight:600;color:var(--dsw-alias-label-primary,#1c1d21);`,
  `white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `.ql-frame-line{height:5px;border-radius:3px;background:var(--dsw-alias-fill-l3,rgba(127,127,127,.18))}`,
  `.ql-frame-line-short{width:60%}`,
  `.ql-frame-block{flex:1 1 auto;border-radius:4px;background:var(--dsw-alias-fill-l2,rgba(127,127,127,.12))}`,

  // --- artifact thumbnails -------------------------------------------------
  `.ql-thumbs{display:flex;gap:6px;flex-wrap:wrap}`,
  `.ql-thumb{appearance:none;padding:0;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));`,
  `border-radius:var(--dsw-radius-xs,4px);overflow:hidden;background:var(--dsw-alias-fill-l1,rgba(127,127,127,.06));cursor:pointer;`,
  `line-height:0;transition:border-color var(--ds-transition-duration-fast,.1s) ease}`,
  `.ql-thumb:hover{border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.2))}`,
  `.ql-thumb:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,#4176e6);outline-offset:1px}`,
  `.ql-thumb img{display:block;height:96px;width:auto;max-width:120px;object-fit:cover}`,
  `.ql-swatch{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 7px;border-radius:var(--dsw-radius-xs,4px);`,
  `background:var(--dsw-alias-fill-l2,rgba(127,127,127,.1));font-size:calc(var(--dsh-content-font-size,13px) - 2px);`,
  `color:var(--dsw-alias-label-secondary,#5b5d66)}`,
  `.ql-swatch-dot{width:10px;height:10px;border-radius:2px;flex:none;`,
  `border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l4,rgba(0,0,0,.2))}`,
  `.ql-swatch-flag{color:var(--dsw-alias-state-warn-primary,#b25e09);font-weight:700;line-height:1}`,
];

/** The whole sheet, in one injected `<style>`. */
export const STYLESHEET = LINES.join('');

let injected = false;

/** Add the shared stylesheet once per document. */
export function ensureStyles(): void {
  if (injected) return;
  try {
    const doc = (globalThis as any)?.document;
    if (!doc?.head) return;
    if (doc.getElementById('quallens-dsh-style')) { injected = true; return; }
    const style = doc.createElement('style');
    style.id = 'quallens-dsh-style';
    style.textContent = STYLESHEET;
    doc.head.appendChild(style);
    injected = true;
  } catch { /* a headless renderer simply keeps the inline fallbacks */ }
}
