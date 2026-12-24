/** Static rule provenance. The skill corpus is a build-time source; runtime reads only this catalog. */
export interface QualityRuleSource {
  skill: string;
  path: string;
  section: string;
  hash?: string;
}

const sources: Record<string, QualityRuleSource> = {
  'ARKUI-RENDER-ARRAY-SORT': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/07-high-performance.md', section: 'Reduce synchronous work during UI updates', hash: 'f24ba29834165d000aa4d5489e0b9a2deaa10c816b717e75b256ff9351490fb7' },
  'ARKUI-LIST-UNSTABLE-KEY': { skill: 'harmonyos-ui-rendering-control', path: 'text/02-foreach.md', section: 'ForEach keyGenerator', hash: '8d3fe19cbf28d38e7358a631cc735cf7cc31500feaf4ab75ae65de34135c976a' },
  'ARKTS-NO-ANY-UNKNOWN': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-any-unknown', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-NO-DESTRUCTURING': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Top-5 traps / destructuring', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-NO-FUNC-EXPRESSION': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-func-expressions', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-NO-NESTED-FUNC': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-nested-funcs', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-ASYNC-RETURN-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / async return type', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-STATIC-THIS': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-standalone-this', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-CTOR-PROP-DECL': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-ctor-prop-decls', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-INDEX-SIGNATURE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-indexed-signatures', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-INTERSECTION-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-intersection-types', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-UNSUPPORTED-UTILITY-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-utility-types', hash: '92bc5ef0b8e373566cba01ffbea448521c85f403a93c21d985a21c5ed9c943fd' },
  'ARKTS-COMPONENT-BUILD': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/03-component.md', section: 'struct / @Component / build', hash: '7e432e35bb2e4619f1f5e12ba94175f3ebfee93efd532bc45cf1404b232db510' },
  'ARKTS-ENTRY-DECORATOR': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/03-component.md', section: 'struct / @Entry', hash: '7e432e35bb2e4619f1f5e12ba94175f3ebfee93efd532bc45cf1404b232db510' },
  'ARKUI-FOREACH-MISSING-KEY': { skill: 'harmonyos-ui-rendering-control', path: 'text/02-foreach.md', section: 'ForEach keyGenerator', hash: '8d3fe19cbf28d38e7358a631cc735cf7cc31500feaf4ab75ae65de34135c976a' },
  'ARKUI-LAZYFOREACH-IN-SCROLL': { skill: 'harmonyos-ui-rendering-control', path: 'text/03-lazy-foreach.md', section: 'LazyForEach container support', hash: 'd6571398480a4ba962d5f93315e2544fb4ee7a123f28043118a9a8f7f4c325ef' },
  'ARKUI-LAZYFOREACH-MULTI': { skill: 'harmonyos-ui-rendering-control', path: 'text/03-lazy-foreach.md', section: 'one LazyForEach per container', hash: 'd6571398480a4ba962d5f93315e2544fb4ee7a123f28043118a9a8f7f4c325ef' },
  'ARKUI-REPEAT-CACHED-COUNT': { skill: 'harmonyos-ui-rendering-control', path: 'text/04-repeat.md', section: 'cachedCount on scroll container / 10505001', hash: 'db5af699061488736cc4705b4b50d06806932b51e63a9c78d7b117a38d0b4bc5' },
  'ARKUI-REPEAT-V1': { skill: 'harmonyos-ui-rendering-control', path: 'text/04-repeat.md', section: 'Repeat requires @ComponentV2', hash: 'db5af699061488736cc4705b4b50d06806932b51e63a9c78d7b117a38d0b4bc5' },
  'ARKUI-LIST-CHILD': { skill: 'harmonyos-arkui-scrollable-components', path: 'text/01-list-and-items.md', section: 'List direct children', hash: 'eedd658b09f9153a61a37105bddc2a7e96d7d3a790dd5c6aafc924969eeac9ed' },
  'ARKUI-GRID-CHILD': { skill: 'harmonyos-arkui-scrollable-components', path: 'text/02-grid-and-items.md', section: 'Grid direct children', hash: '750be5d9c3345d59e4dd0764e67f9b4447a9c7fd7aa382dc37d36d36eeb85eef' },
  'ARKUI-WATERFLOW-CHILD': { skill: 'harmonyos-arkui-scrollable-components', path: 'text/05-waterflow-and-flowitem.md', section: 'WaterFlow direct children', hash: '53fba0e6ab861c035978d6e647977bf90612bc8c98a8f5d41cade9ac70d9395a' },
  'ARKUI-PARAM-MUTATION': { skill: 'arkts-state-management-v2', path: 'text/01-v2-decorators.md', section: '@Param read-only contract', hash: 'a3fe338612a585845f618456184f21031e1c7c04c33f6f3f80105fadf8e8bea7' },
  'ARKUI-SYNC-LOAD-IMAGE': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/07-high-performance.md', section: 'UI high-performance / syncLoad', hash: 'f24ba29834165d000aa4d5489e0b9a2deaa10c816b717e75b256ff9351490fb7' },
  'ARKUI-HIAPP-WATCHER-LEAK': { skill: 'harmonyos-performance-analysis-kit', path: 'text/08-hiapp-event-core.md', section: 'addWatcher / removeWatcher lifecycle', hash: 'cc14b4f0cae3d234cc59847caf152ce4809fd3df4dd5d2dc16db4bbbae9e0426' },
  'ARKUI-REUSE-HEAVY-WORK': { skill: 'harmonyos-arkui-component-reuse', path: 'text/05-diagnostics.md', section: 'aboutToReuse lightweight binding', hash: '7699eb7d3481085e6d8165bffab3d2c6e6fde4a40de79538f74ba003cdc6c839' },
  'ARKUI-MONITOR-SYNC-WORK': { skill: 'arkts-state-management-v2', path: 'text/02-observation-and-monitor.md', section: '@Monitor callback cost', hash: '9cb0616b0ff773ca81cd5c8bac35c42b0a98a7ddfc532e2c6c939e3db5434758' },
  'ARKUI-ONVISIBLE-LIST': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/17-rendering-list-performance.md', section: 'onVisibleAreaChange list cost', hash: '3787bc845aa361354ec16ea0a3422c4a7dcbd6c43bdebc28808efeefd199a710' },
  'ARKUI-HITRACE-UNPAIRED': { skill: 'harmonyos-performance-analysis-kit', path: 'text/11-hitrace-chain.md', section: 'begin/end pairing', hash: 'ac60c2f06af7f852b93071aa91eabf23c7ba7760863d62c451844bf5614173fc' },
  'ARKUI-PREVENTDEFAULT-UNSUPPORTED': { skill: 'harmonyos-arkui-common-events-attributes', path: 'text/12-deprecated-and-version-rules.md', section: 'preventDefault support', hash: '301ef4d489867fcde21fa118d624bff44343b5fa573151d83bb68ce4af7ab7a0' },
  'ARKUI-STARTUP-SYNC-WORK': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/18-startup-resource-performance.md', section: 'startup synchronous work', hash: '4578a2abb5f8ed892887acca40e28dbedce30ff8dfb99bc3ebe38c374c262253' },
  'ARKUI-STARTUP-HEAVY-IMPORT': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/18-startup-resource-performance.md', section: '模块与导入 / 避免首页静态导入非首页重模块', hash: '4578a2abb5f8ed892887acca40e28dbedce30ff8dfb99bc3ebe38c374c262253' },
  'ARKUI-STARTUP-WEB-PRELOAD': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/19-arkweb-image-transfer-performance.md', section: 'Web 预启动、预解析、预连接与预下载', hash: 'a65fc0a095fae3f7cccf0ba0f172630dadb43c76b5eef450a76f1965d65254a1' },
  'ARKUI-WORKER-NOT-TERMINATED': { skill: 'arkts-concurrency-taskpool-worker-skill', path: 'text/03-worker-rules.md', section: 'Worker lifecycle / terminate idle workers', hash: 'b8eb46b515a93098db466352ab9991fc7a82421271feb2fbf66d754f8c024ab8' },
  'ARKUI-WORKER-UI-CODE': { skill: 'arkts-concurrency-taskpool-worker-skill', path: 'text/07-boundaries.md', section: 'state management boundary / no UI state in worker threads', hash: '14c2ec4b39f16c8388eb52e02dacc8750f49fce8436f064d5c46def85703ecec' },
  'ARKUI-CONCURRENT-THIS': { skill: 'arkts-concurrency-taskpool-worker-skill', path: 'text/02-taskpool-rules.md', section: '@Concurrent function and child-thread imports', hash: '5baf64ac4bfd6f94135d0afab53eb4f128b848b604ec11650d46a8cc57bf4c75' },
  'ARKUI-TASKPOOL-IN-LOOP': { skill: 'arkts-concurrency-taskpool-worker-skill', path: 'text/02-taskpool-rules.md', section: 'TaskPool usage / object size and dispatch frequency', hash: '5baf64ac4bfd6f94135d0afab53eb4f128b848b604ec11650d46a8cc57bf4c75' },
  'ARKTS-DEPRECATED-API': { skill: 'hmos-arkts-deprecated-interface-checker', path: 'references/deprecated-api-reference.md', section: 'deprecated APIs and replacements', hash: '208467bf2d5f610d6d77335b9ce11434a1bfd1c2dc6de94a38a49089f66afc3f' },
  'ARKTS-DEPRECATED-API-AHEAD': { skill: 'hmos-arkts-deprecated-interface-checker', path: 'SKILL.md', section: '工作流程 / 项目分析（compileSdkVersion 与 compatibleSdkVersion）', hash: 'f5092da7218564ad66d29690582f9b97fb1a088e010213da403d6b482e3b6097' },
  'MULTIDEVICE-HARDCODED-BREAKPOINT': { skill: 'hmos-multidevice-screen-window-size', path: 'references/breakpoint_system.md', section: 'breakpoint system / prefer system breakpoints', hash: '47aea5649f0a5d257858cbea2a328db6b86775f9cd11ef3316ae5350716d1ee6' },
  'MULTIDEVICE-AVOID-AREA-MISSING': { skill: 'hmos-multidevice-avoid-areas', path: 'SKILL.md', section: 'avoid-area constraints / dynamic detection', hash: 'c60b88467b4092349a4defd9f91bac9326243d1c2b7a92dc4adcf765622e25e1' },
  'MULTIDEVICE-ORIENTATION-LOCK': { skill: 'hmos-multidevice-natural-orientation', path: 'SKILL.md', section: 'orientation policy / large-screen fallback', hash: 'a37f0698cfc0f5ba6b442c4ff8cc4a993b59adc1f966466ba2fddf38b6343680' },
  'MULTIDEVICE-DEVICE-TYPES': { skill: 'hmos-multidevice-scenario-entry', path: 'SKILL.md', section: 'scenario routing / device declaration', hash: 'c2ca8197e03d2f338569a0e24702b87f8c0233717bba3adac46051753c1d49bb' },
  'CONFIG-BUNDLE-NAME': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-VERSION': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-ICON-LABEL': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-MODULE-TYPE': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-DEVICE-TYPES': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-MAIN-ELEMENT': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-ABILITY-SRC': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-PERMISSION-REASON': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'CONFIG-RESOURCE-REF': { skill: 'harmonyos-app-config', path: 'text/01-module-json5.md', section: 'app.json5 / module.json5 structure', hash: 'f97a1c145974fbe67e48746d2839076089849b82368b39c9bfec302c3ca7789a' },
  'RESOURCE-RESULTSET-UNPAIRED': { skill: 'harmonyos-arkdata', path: 'SKILL.md', section: 'RDB ResultSet lifecycle', hash: '63ce4374c84deef15651261f0d2ab998ae67fd281f9c6bf4c7bec45418a58cf8' },
  'ARKUI-HARDCODED-COLOR': { skill: 'harmonyos-arkui-theme', path: 'text/03-app-color-mode-and-theme-switching.md', section: '应用跟随系统深浅色 / 资源适配', hash: 'c7f8f8b623c91616ad9c902b7d8cb66d42c2c913c73bb115185d5cee61106e3d' },
  'RESOURCE-DARK-MISSING': { skill: 'harmonyos-arkui-theme', path: 'text/03-app-color-mode-and-theme-switching.md', section: '应用跟随系统深浅色 / 资源适配', hash: 'c7f8f8b623c91616ad9c902b7d8cb66d42c2c913c73bb115185d5cee61106e3d' },
  'RESOURCE-DARK-EXTRA': { skill: 'harmonyos-arkui-theme', path: 'text/03-app-color-mode-and-theme-switching.md', section: '应用跟随系统深浅色 / 资源适配', hash: 'c7f8f8b623c91616ad9c902b7d8cb66d42c2c913c73bb115185d5cee61106e3d' },
  'RESOURCE-LOCALE-MISSING': { skill: 'harmonyos-localization-kit', path: 'text/14-localization-resources-and-translatability.md', section: '多语言适配 / 语言覆盖', hash: 'a2d4a3100ebca4da54f04b3dfca44495df1d91e051fccd73bc59fc49bf97cb33' },
  'RESOURCE-PLACEHOLDER-MISMATCH': { skill: 'harmonyos-localization-kit', path: 'text/14-localization-resources-and-translatability.md', section: '多语言适配 / 占位符与复数', hash: 'a2d4a3100ebca4da54f04b3dfca44495df1d91e051fccd73bc59fc49bf97cb33' },
  'RESOURCE-LOCALE-EXTRA': { skill: 'harmonyos-localization-kit', path: 'text/14-localization-resources-and-translatability.md', section: '多语言适配 / 冗余词条', hash: 'a2d4a3100ebca4da54f04b3dfca44495df1d91e051fccd73bc59fc49bf97cb33' },
  'POWER-ACTIVITY-REVIEW': { skill: 'harmonyos-background-tasks', path: 'text/03-continuous-task.md', section: '长时任务 / 申请与取消', hash: 'db28ed1a23fee6083567b723ad56724b64d408de4aa1dd91772a5af14d48d144' },
  'POWER-BACKGROUND-TASK-UNPAIRED': { skill: 'harmonyos-background-tasks', path: 'text/03-continuous-task.md', section: '长时任务 / 申请与取消', hash: 'db28ed1a23fee6083567b723ad56724b64d408de4aa1dd91772a5af14d48d144' },
  'A11Y-FOCUS-SELF-LOOP': { skill: 'harmonyos-accessibility-aging', path: 'SKILL.md', section: '关键规则 / 焦点与遍历', hash: '230d1b0442568911fbe3078bc77c9dae42356f1f6cb3a02604fa9677d2a17045' },
  'A11Y-FOCUS-CYCLE': { skill: 'harmonyos-accessibility-aging', path: 'SKILL.md', section: '关键规则 / 焦点与遍历', hash: '230d1b0442568911fbe3078bc77c9dae42356f1f6cb3a02604fa9677d2a17045' },
  'MIGRATION-V1-DECORATOR': { skill: 'hmos-arkui-statemgt-migration', path: 'SKILL.md', section: 'V1 to V2 mapping', hash: 'f22580d0e98acf24ca94be5bd925b9af9b4beeb7064279396e80bc62fc616a90' },
  'MIGRATION-V1-APP-STATE': { skill: 'hmos-arkui-statemgt-migration', path: 'SKILL.md', section: 'V1 to V2 mapping', hash: 'f22580d0e98acf24ca94be5bd925b9af9b4beeb7064279396e80bc62fc616a90' },
  'MIGRATION-V1-RENDER': { skill: 'hmos-arkui-statemgt-migration', path: 'SKILL.md', section: 'V1 to V2 mapping', hash: 'f22580d0e98acf24ca94be5bd925b9af9b4beeb7064279396e80bc62fc616a90' },
  'MIGRATION-MIXED-V1-V2': { skill: 'hmos-arkui-statemgt-migration', path: 'SKILL.md', section: 'V1 to V2 mapping', hash: 'f22580d0e98acf24ca94be5bd925b9af9b4beeb7064279396e80bc62fc616a90' },
  'ARCH-APPSTORAGE-SPREAD': { skill: 'hmos-arkui-mvvm-pattern', path: 'SKILL.md', section: '状态归属 / 跨页面共享状态收敛', hash: '5d0c74a8074563181f40ffe9de93717e196c9797ab173653ba7c9e74c76063a8' },
  'ARCH-VIEW-IO': { skill: 'hmos-arkui-mvvm-pattern', path: 'SKILL.md', section: 'MVVM layering / view must not access model', hash: '5d0c74a8074563181f40ffe9de93717e196c9797ab173653ba7c9e74c76063a8' },
  'ARCH-APP-STORAGE': { skill: 'hmos-arkui-mvvm-pattern', path: 'SKILL.md', section: 'MVVM layering / view must not access model', hash: '5d0c74a8074563181f40ffe9de93717e196c9797ab173653ba7c9e74c76063a8' },
  'ARCH-LAYER-MISSING': { skill: 'hmos-arkui-mvvm-pattern', path: 'SKILL.md', section: 'MVVM layering / view must not access model', hash: '5d0c74a8074563181f40ffe9de93717e196c9797ab173653ba7c9e74c76063a8' },
  'ARCH-CIRCULAR-IMPORT': { skill: 'harmonyos-project-patterns', path: 'SKILL.md', section: 'layering / dependencies only downward', hash: '3a27547c43fea3d195756e2b9725eb733c26374888baa8bc7d2b78f23e337e87' },
  'WEB-CLEARTEXT-URL': { skill: 'harmonyos-arkweb', path: 'SKILL.md', section: 'ArkWeb security boundaries', hash: 'ad77b56b9c2ef1b27312dd12fac25fd5e49a489bd55f7bae01fb8cfe85f0181f' },
  'WEB-MIXED-MODE': { skill: 'harmonyos-arkweb', path: 'SKILL.md', section: 'ArkWeb security boundaries', hash: 'ad77b56b9c2ef1b27312dd12fac25fd5e49a489bd55f7bae01fb8cfe85f0181f' },
  'WEB-DEBUGGING': { skill: 'harmonyos-arkweb', path: 'SKILL.md', section: 'ArkWeb security boundaries', hash: 'ad77b56b9c2ef1b27312dd12fac25fd5e49a489bd55f7bae01fb8cfe85f0181f' },
  'WEB-UNIVERSAL-ACCESS': { skill: 'harmonyos-arkweb', path: 'SKILL.md', section: 'ArkWeb security boundaries', hash: 'ad77b56b9c2ef1b27312dd12fac25fd5e49a489bd55f7bae01fb8cfe85f0181f' },
  'WEB-JS-BRIDGE-PERMISSION': { skill: 'harmonyos-arkweb', path: 'text/06-jsbridge-and-web-message.md', section: 'JavaScript proxy contract / delete registration', hash: '25139217930fd65b5fe488c6efc087d08e92ded3cd120f3573cb9248c2827418' },
  'WEB-JS-BRIDGE-DELETE-MISSING': { skill: 'harmonyos-arkweb', path: 'text/06-jsbridge-and-web-message.md', section: 'JavaScript proxy contract / delete registration', hash: '25139217930fd65b5fe488c6efc087d08e92ded3cd120f3573cb9248c2827418' }
};

export function qualityRuleSource(ruleId: string): QualityRuleSource | undefined {
  return sources[ruleId];
}

export function qualityRuleSources(): Record<string, QualityRuleSource> {
  return structuredClone(sources);
}

export function qualityRuleSourceIds(): string[] {
  return Object.keys(sources);
}
