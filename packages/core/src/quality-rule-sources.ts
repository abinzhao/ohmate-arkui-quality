/** Static rule provenance. The skill corpus is a build-time source; runtime reads only this catalog. */
export interface QualityRuleSource {
  skill: string;
  path: string;
  section: string;
  hash?: string;
}

const sources: Record<string, QualityRuleSource> = {
  'ARKTS-NO-ANY-UNKNOWN': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-any-unknown', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-NO-DESTRUCTURING': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Top-5 traps / destructuring', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-NO-FUNC-EXPRESSION': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-func-expressions', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-NO-NESTED-FUNC': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-nested-funcs', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-ASYNC-RETURN-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / async return type', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-STATIC-THIS': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-standalone-this', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-CTOR-PROP-DECL': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Functions and classes / arkts-no-ctor-prop-decls', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-INDEX-SIGNATURE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-indexed-signatures', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-INTERSECTION-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-intersection-types', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-UNSUPPORTED-UTILITY-TYPE': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/00-arkts-syntax.md', section: 'Types / arkts-no-utility-types', hash: '0342c695f21b6c5ebd709e510cccdf19f060d5ede5a6f229c61f2f74b4254525' },
  'ARKTS-COMPONENT-BUILD': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/03-component.md', section: 'struct / @Component / build', hash: '0104cb2f0b51a2aeb3a6f6a04d0a2e65c0fb904a753c46a608e8eb9aeba26475' },
  'ARKTS-ENTRY-DECORATOR': { skill: 'arkts-grammar-standards', path: 'references/quick-rules/03-component.md', section: 'struct / @Entry', hash: '0104cb2f0b51a2aeb3a6f6a04d0a2e65c0fb904a753c46a608e8eb9aeba26475' },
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
  'ARKUI-STARTUP-SYNC-WORK': { skill: 'harmonyos-ui-dev-debug-tuning', path: 'text/18-startup-resource-performance.md', section: 'startup synchronous work', hash: '4578a2abb5f8ed892887acca40e28dbedce30ff8dfb99bc3ebe38c374c262253' }
};

export function qualityRuleSource(ruleId: string): QualityRuleSource | undefined {
  return sources[ruleId];
}

export function qualityRuleSources(): Record<string, QualityRuleSource> {
  return structuredClone(sources);
}
