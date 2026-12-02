import { CAPABILITY_SPECS, type Capability, type CapabilityResult, type ToolchainResolver, type ToolchainSnapshot } from './discovery/resolver.js';

/**
 * Capability registry: one place decides how an official DevEco CLI capability
 * is probed, normalized and degraded. The command/flag table stays in
 * `CAPABILITY_SPECS`; this module adds the policy layer so tools do not each
 * re-implement "if the CLI is missing, fall back to local analysis".
 */
export type CapabilityDegrade = 'unsupported' | 'partial' | 'fallback';
export interface CapabilityState extends CapabilityResult {
  id: Capability;
  degrade: CapabilityDegrade;
  /** True when the capability can be replaced by a local implementation. */
  localFallback: boolean;
}
export interface CapabilityDefinition {
  id: Capability;
  degrade: CapabilityDegrade;
  normalize: (raw: unknown) => unknown;
}
const DEGRADE: Partial<Record<Capability, CapabilityDegrade>> = {
  'serve.mcp': 'fallback',
  'log.crash': 'fallback', 'log.stack': 'fallback', 'log.parse': 'fallback', log: 'unsupported',
  'check.lint': 'fallback', 'check.arkts': 'fallback', 'check.compat': 'unsupported',
  'check.compat.versions': 'unsupported',
  'docs.search': 'fallback', 'docs.read': 'fallback', 'docs.catalog': 'fallback',
  'ui.wait': 'partial', 'ui.scrollsearch': 'partial', 'ui.presskey': 'partial',
  'verify.run': 'partial', 'verify.log': 'partial', 'verify.screenshot': 'partial',
  'profiler.mem-analyzer': 'unsupported'
};
const identity = (raw: unknown) => raw;

export class CapabilityRegistry {
  private readonly definitions = new Map<Capability, CapabilityDefinition>();
  constructor() {
    for (const id of Object.keys(CAPABILITY_SPECS) as Capability[])
      this.definitions.set(id, { id, degrade: DEGRADE[id] ?? 'unsupported', normalize: identity });
  }
  get(id: Capability): CapabilityDefinition | undefined { return this.definitions.get(id); }
  list(): CapabilityDefinition[] { return [...this.definitions.values()]; }
  async probe(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, id: Capability,
    signal: AbortSignal): Promise<CapabilityState> {
    const definition = this.definitions.get(id);
    if (!definition) throw Error('CAPABILITY_UNKNOWN');
    const result = await resolver.capability(snapshot, id, signal);
    return { ...result, id, degrade: definition.degrade, localFallback: definition.degrade === 'fallback' };
  }
  async probeAll(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, signal: AbortSignal,
    ids: Capability[] = [...this.definitions.keys()]): Promise<CapabilityState[]> {
    const states: CapabilityState[] = [];
    for (const id of ids) states.push(await this.probe(resolver, snapshot, id, signal));
    return states;
  }
  normalize(id: Capability, raw: unknown): unknown {
    return this.definitions.get(id)?.normalize(raw) ?? raw;
  }
}

export const toolchainCapabilities = new CapabilityRegistry();
