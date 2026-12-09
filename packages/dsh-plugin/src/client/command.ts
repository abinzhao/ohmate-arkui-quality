/**
 * `/quallens`: the plugin's one discoverable command.
 *
 * It is a client command, not a host one: picking a row either opens the panel
 * tab or hands one instruction to the current session's model, exactly like a
 * panel button. Nothing runs here, and the tool's approval gate is untouched.
 */
import { actionPrompt, appGalleryPrompt, designReviewPrompt, dispatch, uiDesignPrompt, type Lang } from './dispatch.js';
import type { Translate } from './locale.js';

/** One row of the command's popup. */
interface CommandRow {
  id: string;
  label: string;
  detail: string;
}

/**
 * Register the command for the plugin's lifetime.
 * @param ctx - client plugin context carrying `commandUi`.
 * @param t - translate in the language DSH is showing.
 * @param lang - the instruction language at invocation time.
 * @param openPanel - opens the panel tab; `false` when the host has no Sidebar.
 * @returns a disposer, or `undefined` when this host has no command surface.
 */
export function registerQuallensCommand(
  ctx: any, t: Translate, lang: () => Lang, openPanel: () => Promise<boolean>,
): (() => void) | undefined {
  const commandUi = (() => {
    try { return ctx.get?.('commandUi') ?? ctx.commandUi; } catch { return undefined; }
  })();
  if (!commandUi || typeof commandUi.register !== 'function') return undefined;

  const rows = (): CommandRow[] => [
    { id: 'panel', label: t('command.panel'), detail: t('command.panelDetail') },
    { id: 'scan', label: t('command.scan'), detail: t('command.scanDetail') },
    { id: 'diagnose', label: t('command.diagnose'), detail: t('command.diagnoseDetail') },
    { id: 'check', label: t('command.check'), detail: t('command.checkDetail') },
    { id: 'design', label: t('command.design'), detail: t('command.designDetail') },
    { id: 'ui', label: t('command.ui'), detail: t('command.uiDetail') },
    { id: 'appgallery', label: t('command.appgallery'), detail: t('command.appgalleryDetail') },
  ];

  try {
    return commandUi.register({
      name: 'quallens',
      label: () => t('command.label'),
      description: () => t('command.description'),
      available: () => true,
      ui: {
        kind: 'popupSelect',
        options: async () => rows().map((row, index) => ({
          id: row.id, label: row.label, detail: row.detail, ...(index === 0 ? { active: true } : {}),
        })),
        onSelect: async (option: { id?: string }, session: { sessionId?: string }) => {
          if (option?.id === 'panel') { await openPanel(); return; }
          const language = lang();
          const text = option?.id === 'design' ? designReviewPrompt(language, [], [])
            : option?.id === 'ui'
              ? uiDesignPrompt(language, { requirement: '', scope: 'auto', devices: ['phone'], theme: 'system', style: 'native', palette: 'harmony' })
            : option?.id === 'appgallery'
              ? appGalleryPrompt(language, { metadata: '', privacyPolicy: '', screenshots: '', artifact: '', device: '', labels: '', launch: true, reinstall: false })
              : option?.id === 'scan' || option?.id === 'diagnose' || option?.id === 'check'
                ? actionPrompt(language, option.id)
                : undefined;
          if (!text) return;
          await dispatch(ctx, session?.sessionId, text, t);
        },
      },
    });
  } catch { return undefined; }
}
