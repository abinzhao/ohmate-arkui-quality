import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { ProcessRunner, type ProcessCommand, type ProcessResult } from './process/runner.js';
import { directory, readFile, hashFile } from './environment-files.js';
import { sha256 } from './archive.js';
import { readHeavyBundle, extractHeavy, copyHeavyInput, verifyHeavyInputs, checkHeavyOutput, type HeavyInput } from './heavy-files.js';
import { executableSuffix, pathEntries, studioRoots } from './platform.js';

const MB = 1024 * 1024;
const nodeFolder = 'hmos-jsleak-analysis/scripts/node';
const nativeFolder = 'hmos-cppcrash-analysis/scripts';
export const heavyOperations = ['status', 'heap', 'compare', 'native', 'hilog', 'rawheap', 'nativeStacks', 'symbolize', 'matchSo'] as const;
export type HeavyOperation = typeof heavyOperations[number];
export interface HeavyResult {
  status: 'completed' | 'incomplete' | 'failed' | 'cancelled'; exitCode: number | null; truncated: boolean;
  data: { operation: string; toolIdentity: string; inputs: HeavyInput[]; outputs: HeavyInput[];
    preview: string; outputDirectory?: string; transformedInput: boolean; limitation: string };
}
async function pythonExecutable(): Promise<string | undefined> {
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3'];
  for (const base of ['/usr/bin', '/opt/homebrew/bin', ...pathEntries()]) {
    if (!path.isAbsolute(base)) continue;
    for (const name of names) {
      const file = path.join(base, name);
      try { await fs.access(file, fs.constants.X_OK); return await fs.realpath(file); } catch { /* next explicit path */ }
    }
  }
}
const translated = () => process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch) ?
  `macos/rawheap_translator_${process.arch}` : process.platform === 'linux' && process.arch === 'x64' ?
    'linux/rawheap_translator' : process.platform === 'win32' ? 'windows/rawheap_translator.exe' : undefined;
async function llvmExecutable(name: string): Promise<string> {
  const homes = [...studioRoots(), process.env.DEVECO_CLI_STUDIO_PATH, process.env.DEVECO_HOME, process.env.DEVECO_CLI_CLT_PATH]
    .filter((value): value is string => Boolean(value));
  const sdk = process.env.DEVECO_SDK_HOME, ohos = process.env.OHOS_SDK;
  const bins = [
    ...homes.flatMap(home => [path.join(home, 'sdk/default/openharmony/native/llvm/bin'),
      path.join(home, 'Contents/sdk/default/openharmony/native/llvm/bin')]),
    ...(sdk ? [path.join(sdk, 'default/openharmony/native/llvm/bin')] : []),
    ...(ohos ? [path.join(ohos, 'native/llvm/bin'), path.join(ohos, process.platform, 'native/llvm/bin')] : []),
    ...pathEntries()
  ];
  for (const bin of bins) {
    if (!path.isAbsolute(bin)) continue;
    // LLVM selects addr2line/readelf compatibility by argv[0]; preserve its installed alias.
    try { const file = path.join(bin, name + executableSuffix()); await fs.access(file, fs.constants.X_OK); return file; } catch { /* next known location */ }
  }
  throw Error(`HEAVY_LLVM_REQUIRED: ${name}`);
}
/** Offline analyzers run only on copied inputs, in a bounded owned process group. */
export class HeavyAnalysis {
  constructor(private readonly root: string, private readonly resources: string, private readonly runner: ProcessRunner,
    private readonly sanitize: (text: string, json: boolean) => string) {}
  async status() {
    const { bundle, identity } = await readHeavyBundle(this.resources);
    return { sourceFiles: bundle.sourceFiles, upstreamRevision: bundle.upstreamRevision, identity,
      node: process.version, python: await pythonExecutable() ?? null, rawheap: translated() ?? null,
      operations: heavyOperations, network: false,
      limits: { files: 32, inputMiB: 256, totalInputMiB: 512, outputMiB: 256, timeoutSeconds: 180 },
      unavailable: ['htrace 转 SQLite 需要尚未分发的 trace_streamer；请提供已转换 native hook DB'] };
  }
  async execute(operation: Exclude<HeavyOperation, 'status'>, args: Record<string, unknown>, signal: AbortSignal): Promise<HeavyResult> {
    signal.throwIfAborted();
    const { bundle, identity } = await readHeavyBundle(this.resources);
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-'));
    let cleanup = true;
    const inputs: HeavyInput[] = [];
    try {
      const tools = path.join(temp, 'tools'), output = path.join(temp, 'output'), home = path.join(temp, 'home');
      await fs.mkdir(output); await fs.mkdir(home); await extractHeavy(bundle, tools, signal);
      // Upstream native-stack-case retains the previous jsleak-analysis folder name.
      // The alias stays wholly inside our temporary extraction; original bytes remain unchanged.
      // Windows symlink creation requires elevation; a copied alias is equivalent for the bundled scripts.
      await fs.cp(path.join(tools, 'hmos-jsleak-analysis'), path.join(tools, 'jsleak-analysis'), { recursive: true });
      const node = path.join(tools, nodeFolder), native = path.join(tools, nativeFolder);
      const sanitize = (text: string, json = false) => this.sanitize(text.replaceAll(temp, '[analysis]'), json);
      const copy = (key: string, accept: RegExp) => copyHeavyInput(this.root, args[key] as string,
        path.join(temp, key), inputs, accept, signal);
      const isHeap = operation === 'heap' || operation === 'compare';
      const input = await copy('input', isHeap ? /\.heapsnapshot$/i : operation === 'rawheap' ? /\.rawheap$/i :
        operation === 'nativeStacks' ? /\.heapsnapshot$/i : ['symbolize', 'matchSo'].includes(operation) ? /\.so$/i : /\.(txt|log)$/i);
      const inputDirectory = (await fs.stat(input)).isDirectory() ? input : path.dirname(input);
      const cmd: ProcessCommand = { executable: process.execPath, args: [], cwd: temp,
        env: { HOME: home, USERPROFILE: home, TMPDIR: temp, TMP: temp, TEMP: temp },
        timeoutMs: 180000, outputLimit: 256 * 1024 };
      let requiredOutput: string | undefined;
      let llvm: { file: string; realPath: string; hash: string } | undefined;
      if (isHeap) {
        cmd.args = ['--max-old-space-size=4096', path.join(node, 'heap_cluster.js')];
        if (operation === 'compare') {
          const baseline = await copy('baseline', /\.heapsnapshot$/i);
          const flag = args.mode === 'experimental' ? '--compare-experimental' : '--compare';
          cmd.args.push(flag, (await fs.stat(baseline)).isDirectory() ? baseline : path.dirname(baseline), inputDirectory, output);
          requiredOutput = args.mode === 'experimental' ? 'experimental-version-comparison.json' : 'version-comparison.json';
        } else {
          if (args.mode === 'multi') cmd.args.push('--multi');
          cmd.args.push(args.mode === 'multi' ? inputDirectory : input, output);
          requiredOutput = args.mode === 'multi' ? 'multi-snapshot-clusters.json' : undefined;
        }
      } else if (operation === 'nativeStacks') {
        if ((await fs.stat(input)).isDirectory()) throw Error('HEAVY_INPUT_FILE_REQUIRED');
        const snapshot = JSON.parse((await readFile(input, 256 * MB)).toString());
        // The upstream same-name scanner uses Ark's eight-field node stride. Reject other layouts.
        if (snapshot.snapshot?.meta?.node_fields?.length !== 8 ||
            snapshot.snapshot.meta.node_fields.slice(0, 5).join(',') !== 'type,name,id,self_size,edge_count')
          throw Error('HEAVY_NATIVE_HEAP_LAYOUT: 栈关联仅支持八字段 Ark 快照');
        const database = await copy('database', /\.(db|sqlite)$/i), map = await copy('map', /\.txt$/i);
        if ((await fs.stat(database)).isDirectory() || (await fs.stat(map)).isDirectory()) throw Error('HEAVY_INPUT_FILE_REQUIRED');
        if (!/^[0-9]+(?:,[0-9]+)*$/.test(String(args.nodeIds ?? ''))) throw Error('HEAVY_NODE_IDS');
        cmd.args = ['--max-old-space-size=4096', path.join(node, 'heap_node_native_stack.mjs'),
          '--snapshot', input, '--native-hook-db', database, '--js-map', map, '--node-ids', String(args.nodeIds), '--out-dir', output];
      } else if (operation === 'rawheap') {
        const translator = translated();
        if (!translator) throw Error('HEAVY_RAWHEAP_PLATFORM_UNSUPPORTED');
        if ((await fs.stat(input)).isDirectory()) throw Error('HEAVY_INPUT_FILE_REQUIRED');
        cmd.executable = path.join(tools, 'hmos-jsleak-analysis/scripts', translator);
        requiredOutput = 'converted.heapsnapshot'; cmd.args = [input, path.join(output, requiredOutput)];
      } else {
        const python = await pythonExecutable();
        if (!python) throw Error('HEAVY_PYTHON_REQUIRED: 请安装 Python 3');
        cmd.executable = python;
        cmd.args = ['-I', '-B'];
        if (operation === 'native') cmd.args.push(path.join(native, 'main.py'), '-p', input, '--all');
        else if (operation === 'hilog') cmd.args.push(path.join(native, 'extract_hilog.py'), input);
        else if (operation === 'matchSo') {
          if (!/^[a-f0-9]{8,128}$/i.test(String(args.buildId ?? '')) || (await fs.stat(input)).isDirectory())
            throw Error('HEAVY_BUILD_ID');
          cmd.args.push(path.join(native, 'match_so.py'), path.basename(input), String(args.buildId), '-d', inputDirectory);
        } else {
          if (!/^(?:0x)?[a-f0-9]{1,16}$/i.test(String(args.offset ?? '')) || (await fs.stat(input)).isDirectory())
            throw Error('HEAVY_OFFSET');
          cmd.args.push(path.join(native, 'ohos_llvm_tools.py'), 'addr2line', input, String(args.offset));
        }
        if (operation === 'symbolize' || operation === 'matchSo') {
          const file = await llvmExecutable(operation === 'symbolize' ? 'llvm-addr2line' : 'llvm-readelf');
          const realPath = await fs.realpath(file);
          llvm = { file, realPath, hash: await hashFile(realPath) };
          // Resolve/hash once in QualLens, then pin the upstream helper to that exact executable.
          const script = cmd.args[2], argv = cmd.args.slice(3);
          cmd.args = ['-I', '-B', '-c', [
            'import importlib.util,sys,pathlib',
            'script,tool=sys.argv[1:3];sys.argv=[script]+sys.argv[3:]',
            'spec=importlib.util.spec_from_file_location("analyzer",script)',
            'module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)',
            'module.find_llvm_tool=lambda name:pathlib.Path(tool)',
            'module.find_readelf=lambda:tool',
            'sys.exit(module.main())'
          ].join('\n'), script, file, ...argv];
        }
      }
      const executableHash = await hashFile(cmd.executable);
      const guard = new AbortController();
      let guardError: unknown, checking: Promise<void> = Promise.resolve(), busy = false;
      const timer = setInterval(() => {
        if (busy) return;
        busy = true;
        checking = checkHeavyOutput(output).catch(error => { guardError = error; guard.abort(error); })
          .finally(() => { busy = false; });
      }, 200);
      let execution: ProcessResult;
      try { execution = await this.runner.run(cmd, AbortSignal.any([signal, guard.signal])); }
      finally { clearInterval(timer); await checking; }
      if (guardError) throw guardError;
      await checkHeavyOutput(output);
      await verifyHeavyInputs(this.root, inputs, signal);
      if (await hashFile(cmd.executable) !== executableHash || llvm &&
          (await fs.realpath(llvm.file) !== llvm.realPath || await hashFile(llvm.realPath) !== llvm.hash))
        throw Error('HEAVY_TOOL_CHANGED');
      // Upstream heap CLI catches errors and can exit zero. Require a cluster for every supplied snapshot.
      const names = await fs.readdir(output);
      const clusterCount = async (folder: string): Promise<number> => {
        let count = 0;
        for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
          const file = path.join(folder, entry.name);
          if (entry.isDirectory()) count += await clusterCount(file);
          else if (entry.name.endsWith('.clusters.json')) { JSON.parse((await readFile(file, 16 * MB)).toString()); count++; }
        }
        return count;
      };
      let valid = execution.status === 'completed';
      let partial = false;
      if (isHeap) valid &&= await clusterCount(output) === inputs.length;
      if (requiredOutput) valid &&= names.includes(requiredOutput);
      if (operation === 'nativeStacks') {
        const reportName = names.find(name => name.endsWith('.cluster-native-stacks.json'));
        valid &&= Boolean(reportName);
        if (valid && reportName) {
          const report = JSON.parse((await readFile(path.join(output, reportName), 16 * MB)).toString());
          const rows = report.results as { seed_node_id: string; error?: string; top_stack?: { frames?: unknown[] } }[];
          const requested = [...new Set(String(args.nodeIds).split(',').map(id => BigInt(id).toString()))];
          partial = report.metadata?.association_mode !== 'exact' || report.metadata?.address_map_invalid_line_count > 0 ||
            !Array.isArray(rows) || requested.some(id => {
              const row = rows.find(value => value.seed_node_id === id);
              return !row || row.error || !row.top_stack?.frames?.length;
            });
        }
      }
      if (['native', 'hilog', 'symbolize', 'matchSo'].includes(operation)) {
        valid &&= execution.stdout.trim().length > 0;
        // LLVM may return a nearest ELF label such as _DYNAMIC at file:0 for an unmapped PC.
        if (operation === 'symbolize') partial = /\?\?| at [^\n]*:0(?::0)?(?:\s|$)/.test(execution.stdout);
        await fs.writeFile(path.join(output, 'report.txt'),
          operation === 'matchSo' && valid ? `BuildID ${String(args.buildId)} matched: ${String(args.input)}\n` : execution.stdout);
      }
      if (operation === 'rawheap' && valid) {
        const snapshot = JSON.parse((await readFile(path.join(output, requiredOutput!), 256 * MB)).toString());
        valid = Array.isArray(snapshot.nodes) && Array.isArray(snapshot.edges) && Boolean(snapshot.snapshot?.meta);
      }
      const transformedInput = (await fs.readdir(path.join(temp, 'input'))).some(name => name.includes('.fixed.'));
      const status: HeavyResult['status'] = execution.status === 'cancelled' ? 'cancelled' : !valid ? 'failed' :
        execution.truncated || transformedInput || partial ? 'incomplete' : 'completed';
      const result: HeavyResult = { status, exitCode: execution.exitCode, truncated: execution.truncated,
        data: { operation, toolIdentity: sha256(identity + executableHash + (llvm?.hash ?? '')), inputs, outputs: [],
          preview: sanitize(execution.stderr.slice(0, 16000)), transformedInput,
          limitation: '聚类、增长和栈关联是候选证据，不能独立证明泄漏或业务根因。仅在复制件上分析，原件保持不变。' +
            (operation === 'nativeStacks' ? '栈报告按种子对象的同名对象聚合，不等于该节点的唯一申请栈。' : '') } };
      if (status === 'cancelled') return result;
      const collected: { name: string; bytes: Buffer }[] = [];
      let total = 0;
      const collect = async (folder: string, prefix = '') => {
        for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
          signal.throwIfAborted();
          const name = prefix + entry.name, file = path.join(folder, entry.name);
          if (entry.isDirectory()) { await collect(file, name + '/'); continue; }
          if (!entry.isFile() || collected.length >= 160) throw Error('HEAVY_OUTPUT_TYPE_OR_COUNT');
          if (name.endsWith('.html')) continue; // Only data/text reports are retained, never upstream active HTML.
          const raw = await readFile(file, 256 * MB);
          // Converted snapshots retain their graph/string identity and never enter the text preview.
          const bytes = name.endsWith('.heapsnapshot') ? raw : Buffer.from(sanitize(raw.toString('utf8'), name.endsWith('.json')));
          total += bytes.length;
          if (total > 256 * MB) throw Error('HEAVY_OUTPUT_LIMIT');
          collected.push({ name, bytes });
        }
      };
      await collect(output);
      // Persist only bounded reports and their identities; never retain copied raw inputs or runtime code.
      const store = await directory(this.root, ['.quallens', 'analysis'], true);
      if ((await fs.readdir(store)).length >= 32) throw Error('HEAVY_STORE_LIMIT: 请归档旧分析报告');
      let storedBytes = 0;
      const measure = async (folder: string): Promise<void> => {
        for (const item of await fs.readdir(folder, { withFileTypes: true })) {
          if (item.isSymbolicLink()) throw Error('HEAVY_STORE_PATH');
          const file = path.join(folder, item.name);
          if (item.isDirectory()) await measure(file); else storedBytes += (await fs.stat(file)).size;
          if (storedBytes + total > 512 * MB) throw Error('HEAVY_STORE_LIMIT');
        }
      };
      await measure(store);
      const id = randomUUID(), stage = await fs.mkdtemp(path.join(store, '.stage-'));
      try {
        for (const file of collected) {
          const target = path.join(stage, file.name);
          await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
          await fs.writeFile(target, file.bytes, { flag: 'wx', mode: 0o600 });
          result.data.outputs.push({ path: file.name, sha256: sha256(file.bytes), bytes: file.bytes.length });
        }
        const preview = collected.find(f => /comparison.*\.md$|multi-snapshot.*\.md$/.test(f.name)) ??
          collected.find(f => /\.(md|txt)$/.test(f.name));
        if (status !== 'failed' && preview?.bytes.toString('utf8').trim()) result.data.preview = preview.bytes.toString('utf8').slice(0, 48000);
        result.data.outputDirectory = `.quallens/analysis/${id}`;
        await fs.writeFile(path.join(stage, 'receipt.json'), JSON.stringify(result, null, 2), { flag: 'wx', mode: 0o600 });
        signal.throwIfAborted();
        await fs.rename(stage, path.join(store, id));
      } finally { await fs.rm(stage, { recursive: true, force: true }); }
      return result;
    } catch (error) {
      if (String(error).includes('PROCESS_CLEANUP')) cleanup = false;
      throw error;
    } finally { if (cleanup) await fs.rm(temp, { recursive: true, force: true }); }
  }
}
