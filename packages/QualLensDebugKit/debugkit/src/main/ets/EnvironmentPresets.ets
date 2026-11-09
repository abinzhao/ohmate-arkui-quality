import { ConfigEntry, EnvironmentDefinition } from './RuntimeTypes';

export interface EnvironmentPresetValues {
  test: ConfigEntry[];
  staging: ConfigEntry[];
  prod: ConfigEntry[];
}

/**
 * 三套默认环境模板。宿主提供各环境的真实数据源与请求域名；
 * 预设只负责 id/label/kind，不内置任何真实地址。
 */
export function createDefaultEnvironments(values: EnvironmentPresetValues): EnvironmentDefinition[] {
  return [
    {
      id: 'test', label: '测试环境', kind: 'test', description: '本地或测试集群',
      values: values.test.slice(), editableKeys: values.test.map((entry: ConfigEntry) => entry.key)
    },
    {
      id: 'staging', label: '预发环境', kind: 'staging', description: '预发环境',
      values: values.staging.slice(), editableKeys: values.staging.map((entry: ConfigEntry) => entry.key)
    },
    {
      id: 'prod', label: '线上', kind: 'prod', description: '生产环境，仅只读展示',
      values: values.prod.slice(), editableKeys: []
    }
  ];
}
