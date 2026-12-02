/**
 * Host design tokens for the QualLens plugin surfaces.
 *
 * Every value is a `--dsw-*` / `--dsh-*` token with a neutral fallback, so the
 * panel and cards follow the active DSH palette, font size and font family.
 * Component rules live in `styles.ts`; this module only carries the base
 * surface, type and scrollbar tokens.
 */
export const TOKEN_LINES: string[] = [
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
];
