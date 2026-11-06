import { preferences } from '@kit.ArkData';

export class Api20Preferences {
  private store: preferences.Preferences | undefined;

  async open(context: Context): Promise<void> {
    this.store = await preferences.getPreferences(context, 'api20');
    await this.store.put('key', 'value');
    await this.store.flush();
    const value = await this.store.get('key', '');
    console.info(String(value));
  }
}
