/**
 * Minimal local tool-definition helper.
 *
 * The published plugin previously imported `defineTool` from
 * `@deepseek-ai/dsh-tools`. That package is a host peer and is not resolvable
 * from a locally installed plugin profile, so the whole `quallens-tools` row
 * failed to load while the service/client rows still worked. The tool
 * definitions use a small JSON-value DSL; this module converts that DSL to
 * plain JSON Schema and returns the registry-ready object without a runtime
 * dependency on the host package.
 */

/** Tool argument error with the same name/code the DSH registry expects. */
export class ToolArgsError extends Error {
  readonly code = 'TOOL_ARGS';
  constructor(readonly violations: string[]) {
    super(violations.join('; '));
    this.name = 'ToolArgsError';
  }
}

type Spec = Record<string, any>;
type BoundCheck = (value: unknown) => void;

const JSON_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

// Desktop 描述符只接受结构关键字。编译实际声明的边界，只访问相应字段。
function bounds(spec: Spec, where: string): BoundCheck | undefined {
  const checks: BoundCheck[] = [];
  if (spec.minimum !== undefined) checks.push(v => {
    if (typeof v === 'number' && v < spec.minimum) throw new ToolArgsError([where + ': minimum']);
  });
  if (spec.maxLength !== undefined) checks.push(v => {
    if (typeof v === 'string' && Array.from(v).length > spec.maxLength) throw new ToolArgsError([where + ': maxLength']);
  });
  if (spec.pattern !== undefined) {
    const pattern = new RegExp(spec.pattern, 'u');
    checks.push(v => { if (typeof v === 'string' && !pattern.test(v)) throw new ToolArgsError([where + ': pattern']); });
  }
  if (spec.maxItems !== undefined) checks.push(v => {
    if (Array.isArray(v) && v.length > spec.maxItems) throw new ToolArgsError([where + ': maxItems']);
  });
  const item = spec.items && bounds(spec.items, where + '[]');
  if (item) checks.push(v => { if (Array.isArray(v)) v.forEach(item); });
  for (const [key, child] of Object.entries(spec.properties ?? {}) as [string, Spec][]) {
    const check = bounds(child, where + '.' + key);
    if (check) checks.push(v => {
      if (v && typeof v === 'object' && Object.hasOwn(v, key)) check((v as Spec)[key]);
    });
  }
  return checks.length ? v => { for (const check of checks) check(v); } : undefined;
}

/** Convert one author schema node; `required` is lifted to the parent object. */
function convert(spec: unknown): Spec {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return {};
  const value = spec as Spec;
  const result: Spec = {};
  const type = value.type;
  if (type === 'json') return {};
  if (typeof type === 'string' && JSON_TYPES.has(type)) result.type = type;
  for (const key of ['description', 'title', 'default', 'examples', 'enum', 'const', 'additionalProperties']) {
    if (value[key] !== undefined) result[key] = value[key];
  }
  if (value.properties && typeof value.properties === 'object') {
    const properties: Record<string, Spec> = {};
    const required: string[] = [];
    for (const [key, child] of Object.entries(value.properties as Record<string, unknown>)) {
      properties[key] = convert(child);
      if (child && typeof child === 'object' && (child as Spec).required === true) required.push(key);
    }
    result.properties = properties;
    if (required.length) result.required = required;
    if (result.type === undefined) result.type = 'object';
  }
  if (value.items !== undefined) result.items = convert(value.items);
  if (value.required === true && result.type === undefined) result.type = 'string';
  return result;
}

/** Convert the plugin's parameter DSL to JSON Schema. */
export function toJsonSchema(spec: unknown): Spec {
  return convert(spec);
}

/** The tool `parameters` value is a record of property specs, not a schema node. */
function parameterSchema(spec: unknown): Spec {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { type: 'object', additionalProperties: false, properties: {} };
  const properties: Record<string, Spec> = {};
  const required: string[] = [];
  for (const [key, child] of Object.entries(spec as Record<string, unknown>)) {
    properties[key] = convert(child);
    if (child && typeof child === 'object' && (child as Spec).required === true) required.push(key);
  }
  return { type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) };
}

/** 宿主验证结构，调用前后验证宿主描述符无法表达的边界。 */
export function defineTool(options: {
  name: string; description: string; parameters: unknown;
  output: { schema: unknown; render: (...args: any[]) => unknown; presentationMeta?: (...args: any[]) => unknown };
  timeoutMs?: number; execute: (...args: any[]) => unknown;
  presentCall?: (...args: any[]) => unknown; presentResult?: (...args: any[]) => unknown;
}): any {
  const inputBounds = bounds({ properties: options.parameters }, 'arguments');
  const outputBounds = bounds(options.output.schema as Spec, 'value');
  return {
    name: options.name,
    description: options.description,
    parameters: parameterSchema(options.parameters),
    output: {
      schema: toJsonSchema(options.output.schema),
      render: options.output.render,
      ...(options.output.presentationMeta ? { presentationMeta: options.output.presentationMeta } : {}),
    },
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    execute: async (args: unknown, exec: unknown) => {
      inputBounds?.(args);
      const value = await options.execute(args, exec);
      outputBounds?.(value);
      return value;
    },
    ...(options.presentCall ? { presentCall: options.presentCall } : {}),
    ...(options.presentResult ? { presentResult: options.presentResult } : {}),
  };
}
