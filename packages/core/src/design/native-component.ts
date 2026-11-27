import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stableHash } from '@quallens/contracts';
import { writeManagedArtifacts } from '../artifacts.js';
import { projectContext } from '../context.js';
import { qualityLimits } from '../quality-inputs.js';
import { readQualityProject } from '../quality-project.js';
import { resolveQualityScope } from '../module-scope.js';
import { contrastRatio, readDesignContract } from './design.js';

export type NativeComponentTemplate = 'empty-state' | 'list-item' | 'form-field';

export interface NativeComponentInput {
  projectRoot: string;
  product?: string;
  template: NativeComponentTemplate;
  name: string;
  contract?: string;
  page?: string;
  component?: string;
  signal?: AbortSignal;
}

const templates = {
  'empty-state': {
    members: `  @Param title: ResourceStr = ''
  @Param message: ResourceStr = ''
  @Param actionLabel: ResourceStr = ''
  @Param showAction: boolean = false
  @Event onAction: () => void = () => {}`,
    body: (text, surface) => `    Column({ space: 12 }) {
      Text(this.title).fontSize('20fp').fontWeight(FontWeight.Medium)${text}
      Text(this.message).fontSize('16fp').textAlign(TextAlign.Center)${text}
      if (this.showAction) {
        Button(this.actionLabel).constraintSize({ minHeight: 48, minWidth: 48 }).onClick(() => this.onAction())
      }
    }.width('100%').padding(16)${surface}`,
    example: `title: 'No devices', message: 'Add a device to get started.', actionLabel: 'Add device', showAction: true`
  },
  'list-item': {
    members: `  @Param title: ResourceStr = ''
  @Param isEnabled: boolean = true
  @Event onSelect: () => void = () => {}`,
    body: () => `    Button(this.title, { type: ButtonType.Normal })
      .width('100%')
      .constraintSize({ minHeight: 48 })
      .enabled(this.isEnabled)
      .onClick(() => this.onSelect())`,
    example: `title: 'Device details', onSelect: () => {}`
  },
  'form-field': {
    members: `  @Param label: string = ''
  @Param value: string = ''
  @Param placeholder: ResourceStr = ''
  @Param isEnabled: boolean = true
  @Event onValueChange: (value: string) => void = () => {}`,
    body: (text, surface) => `    Column({ space: 8 }) {
      Text(this.label).fontSize('16fp')${text}
      TextInput({ text: this.value, placeholder: this.placeholder })
        .width('100%')
        .constraintSize({ minHeight: 48 })
        .accessibilityText(this.label)
        .enabled(this.isEnabled)
        .onChange((value: string) => this.onValueChange(value))
    }.width('100%').alignItems(HorizontalAlign.Start)${surface}`,
    example: `label: 'Device name', value: this.value, placeholder: 'Enter a name',
      onValueChange: (value: string) => { this.value = value }`
  }
} satisfies Record<NativeComponentTemplate, { members: string; body: (text: string, surface: string) => string; example: string }>;

const textRoles = ['text_primary', 'font_primary', 'ink'];
const surfaceRoles = ['page_background', 'background_primary', 'surface', 'canvas'];
function namedColors(value: string | undefined): Map<string, string> {
  const colors = new Map<string, string>(), seen = new Set<string>();
  if (!value) return colors;
  try {
    const list: unknown = JSON.parse(value)?.color;
    if (!Array.isArray(list)) return colors;
    for (const item of list) {
      if (typeof item?.name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(item.name)) continue;
      if (seen.has(item.name)) colors.delete(item.name);
      else if (typeof item.value === 'string' && /^#[a-f0-9]{6}$/i.test(item.value)) colors.set(item.name, item.value);
      seen.add(item.name);
    }
  } catch { /* Safe fallback: malformed resources never become references. */ }
  return colors;
}

export async function previewNativeComponent(input: NativeComponentInput) {
  const { name, template } = input;
  if (typeof name !== 'string' || !/^[A-Z][A-Za-z0-9]{0,63}$/.test(name)) throw Error('COMPONENT_NAME: 使用 UpperCamelCase 标识符');
  if (!Object.hasOwn(templates, template)) throw Error('COMPONENT_TEMPLATE: 请选择 empty-state、list-item 或 form-field');
  const root = await fs.realpath(input.projectRoot);
  const context = await projectContext(root);
  if (context.status !== 'ready') throw Error('COMPONENT_PROJECT: 无法确定工程或产品配置');
  const product = input.product ? context.products.find(item => item.name === input.product)
    : context.products.length === 1 ? context.products[0] : undefined;
  if (!product?.compatibleApi || !product.targetApi || product.compatibleApi < 12 || product.targetApi < product.compatibleApi)
    throw Error('COMPONENT_API: 请选择明确声明兼容 API 12 或更高的产品');

  let contractPage;
  let contractHash;
  if (input.contract !== undefined) {
    const contract = await readDesignContract(root, input.contract);
    const component = input.component ?? name;
    const matched = contract.pages.filter(item => input.page ? item.route === input.page || item.title === input.page
      : contract.pages.length === 1);
    if (matched.length !== 1 || !matched[0].components?.includes(component))
      throw Error('COMPONENT_CONTRACT_SELECTION: 请选择合同中唯一页面及其中声明的组件');
    contractPage = { title: matched[0].title, route: matched[0].route, component };
    contractHash = stableHash(contract);
  } else if (input.page !== undefined || input.component !== undefined) {
    throw Error('COMPONENT_CONTRACT_SELECTION: 选择页面或组件需提供设计合同');
  }
  const project = await readQualityProject(root, qualityLimits({ maxFiles: 5000, maxBytes: 32 * 1024 * 1024 }),
    [], input.signal, false);
  for (const module of project.modules) await project.reader.walk(`${module}/src/main/ets`, 'sources', true);
  const names = [name, `${name}Example`];
  const reserved = new Set(names.map(value => `${value.toLowerCase()}.ets`));
  const declaration = new RegExp(`\\bstruct\\s+(?:${names.join('|')})\\b`);
  if (project.reader.files.some(file => file.file.endsWith('.ets') &&
    (reserved.has(path.basename(file.file).toLowerCase()) || declaration.test(file.text))))
    throw Error('COMPONENT_NAME_CONFLICT: 工程已有组件或示例同名，请换一个名称');
  if (project.reader.missing.length) throw Error('COMPONENT_PROJECT: 工程读取不完整，无法核对同名组件');
  input.signal?.throwIfAborted();

  const selected = templates[template];
  let appearance: { mode: 'system'; reason: 'control-states' | 'no-shared-color-pair' } |
    { mode: 'project'; module: string; text: string; surface: string } = {
      mode: 'system', reason: template === 'list-item' ? 'control-states' : 'no-shared-color-pair'
    };
  let colorHashes: string[] = [];
  // Keep built-in interactive control states. Apply project colors only to the static text and its
  // matching surface, when both variants are declared in the one target entry module.
  if (template !== 'list-item') {
    const scope = await resolveQualityScope(root, { context, product: product.name, signal: input.signal });
    const entry = scope.entryModules.length === 1 ? scope.entryModules[0] : undefined;
    if (entry) {
      const snapshots = ['base', 'dark'].map(mode => project.reader.files.find(file =>
        file.file === `${entry.path}/src/main/resources/${mode}/element/color.json`));
      const [base, dark] = snapshots.map(item => namedColors(item?.text));
      pairs: for (const text of textRoles) for (const surface of surfaceRoles) {
        const readable = [base, dark].every(colors => {
          const ink = colors.get(text), background = colors.get(surface);
          return !!ink && !!background && (contrastRatio(ink, background) ?? 0) >= 4.5;
        });
        if (readable) {
          appearance = { mode: 'project', module: entry.path, text, surface };
          colorHashes = snapshots.flatMap(item => item ? [item.contentHash] : []);
          break pairs;
        }
      }
    }
  }
  const body = selected.body(
    appearance.mode === 'project' ? `.fontColor($r('app.color.${appearance.text}'))` : '',
    appearance.mode === 'project' ? `.backgroundColor($r('app.color.${appearance.surface}'))` : '');
  const source = `@ComponentV2\nexport struct ${name} {\n${selected.members}\n\n  build() {\n${body}\n  }\n}\n`;
  const state = template === 'form-field' ? `  @Local value: string = ''\n\n` : '';
  const example = `import { ${name} } from './${name}'\n\n@ComponentV2\nexport struct ${name}Example {\n${state}  build() {\n    ${name}({ ${selected.example} })\n  }\n}\n`;
  const previewHash = stableHash({ root, product, template, source, example, contractHash, contractPage, appearance, colorHashes });
  return { previewHash, template, name, product: product.name, compatibleApi: product.compatibleApi,
    targetApi: product.targetApi, source, example, appearance, ...(contractPage ? { contractPage } : {}) };
}

/** Approval is bound to the preview; only writes new files in the managed directory. */
export async function stageNativeComponent(input: NativeComponentInput, previewHash: string) {
  const preview = await previewNativeComponent(input);
  if (preview.previewHash !== previewHash) throw Error('COMPONENT_PREVIEW_STALE: 预览已变化，请重新预览');
  const { name, source, example } = preview;
  const output = await writeManagedArtifacts(input.projectRoot, 'native-component', randomUUID(), [
    { name: `${name}.ets`, role: 'code', contentType: 'text/plain', content: source },
    { name: `${name}Example.ets`, role: 'code', contentType: 'text/plain', content: example }
  ], input.signal);
  return { ...output, previewHash, status: 'unverified' as const };
}
