// @ts-nocheck – Template file, only used when copied into a project directory
import { hapTasks } from '@ohos/hvigor-ohos-plugin';
import { randomUUID } from 'node:crypto';

const releaseEntry = {
  pluginId: 'quallens.validation.release-entry',
  apply(node) {
    node.afterNodeEvaluate(() => {
      const context = node.getContext('com.ohos.hap');
      if (context.getBuildMode() === 'debug') {
        const profile = context.getBuildProfileOpt();
        const buildOption = profile.buildOption ?? {};
        const arkOptions = buildOption.arkOptions ?? {};
        // A deployment identifier is embedded in the application; the finished HAP has its own digest.
        context.setBuildProfileOpt({ ...profile, buildOption: { ...buildOption, arkOptions: { ...arkOptions,
          buildProfileFields: { ...arkOptions.buildProfileFields, QUALLENS_APPLICATION_BUILD_ID: 'ql-build-' + randomUUID() }
        } } });
      }
      if (context.getBuildMode() !== 'release') return;
      const profile = context.getModuleJsonOpt();
      const { requestPermissions, extensionAbilities, ...module } = profile.module;
      // Use an independent entry graph, so the compiler cannot reach the lab through an import.
      context.setModuleJsonOpt({ ...profile, module: {
        ...module, pages: '$profile:release_pages',
        abilities: module.abilities.map(ability => ability.name === module.mainElement ?
          { ...ability, srcEntry: './ets/entryability/ReleaseAbility.ets' } : ability)
      } });
    });
  }
};

export default {
  system: hapTasks /* Built-in plugin of Hvigor. It cannot be modified. */,
  plugins: [releaseEntry],
};
