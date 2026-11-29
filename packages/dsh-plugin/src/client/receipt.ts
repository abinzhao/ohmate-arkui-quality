export async function copyText(text: string): Promise<'common.copied' | 'common.copyUnavailable' | 'common.copyDenied'> {
  try {
    const clipboard = globalThis.navigator?.clipboard;
    if (typeof clipboard?.writeText !== 'function') return 'common.copyUnavailable';
    await clipboard.writeText(text);
    return 'common.copied';
  } catch { return 'common.copyDenied'; }
}
