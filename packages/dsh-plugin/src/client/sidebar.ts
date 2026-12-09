/** Kind registered with the host's right sidebar for the QualLens panel. */
export const QUAL_LENS_TAB_KIND = 'quallens.dashboard';

export async function openQualLensPanel(ctx: any): Promise<boolean> {
  try {
    const sidebar = ctx?.get?.('sidebarRight') ?? ctx?.sidebarRight;
    if (typeof sidebar?.openTab === 'function') return await sidebar.openTab(QUAL_LENS_TAB_KIND) !== false;
  } catch { /* The host does not offer a sidebar for this session. */ }
  return false;
}
