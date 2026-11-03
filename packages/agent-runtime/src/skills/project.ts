import { ConfigStore } from '../storage/config.js';
import { ExtensionStore } from '../extensions/store.js';
import { SkillLibrary } from './library.js';
import { activeCandidates, candidateSkill } from '../evolution/active.js';

/** Built-ins stay cached; enabled extension directories are re-read for each new Turn or settings request. */
export async function loadProjectSkills(root: string, builtin: SkillLibrary, userStoreRoot?: string): Promise<SkillLibrary> {
  const config = await new ConfigStore(root).read(), library = builtin.snapshot();
  const projectIds = config.enabledExtensions.filter(id => !id.includes(':'));
  for (const source of await new ExtensionStore(root).skillSources(projectIds)) library.add(source);
  if (userStoreRoot) {
    const userIds = config.enabledExtensions.filter(id => id.startsWith('user:')).map(id => id.slice(5));
    for (const source of await new ExtensionStore(userStoreRoot).skillSources(userIds, 'user')) library.add(source);
  }
  for (const candidate of (await activeCandidates(root, config)).candidates)
    if (candidate.kind === 'skill') library.add(candidateSkill(candidate));
  return library;
}
