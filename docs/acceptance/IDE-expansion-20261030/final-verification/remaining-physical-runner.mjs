import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { sendHost } from '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/scripts/host-command.mjs';
const exec = promisify(execFile);
const folder = '/private/tmp/ohmate-host-validation';
const project = 'project-ui-loading-final';
const output = '/private/tmp/ohmate-foreground-remaining';
const pid = 34035;
const result = { status: 'incomplete', cases: [], observations: [],
  method: 'macOS System Events physical key codes, native TIS sources, real foreground Swing state',
  limitations: ['Single current DevEco host; does not verify HarmonyOS device IME or other native hosts.'] };
await fs.mkdir(output, { recursive: true });
async function host(op, values = {}) {
  const r = await sendHost({ op, project, ...values }, folder);
  assert.equal(r.status, 'completed', r.error);
  const s = r.data;
  result.observations.push({ op, values, state: { draft: s.ui?.draft, submission: s.ui?.submission,
    commandFocused: s.ui?.commandFocused, hostActive: s.ui?.hostActive, completions: s.ui?.completions,
    taskCount: s.taskDetails?.length, tasks: s.taskDetails?.map(t => ({ id:t.id, type:t.type, status:t.status })) } });
  return s;
}
async function until(test) {
  const end = Date.now() + 15000;
  while (Date.now() < end) { const s = await host('state'); if (test(s)) return s; }
  throw Error('FOREGROUND_POSTCONDITION');
}
async function keys(lines) {
  await exec('osascript', ['-e', 'tell application "System Events"',
    ...lines.flatMap(line => ['-e', line]), '-e', 'end tell'], { timeout:10000 });
}
async function source(id) {
  const swift = `import Carbon
let sources=TISCreateInputSourceList([kTISPropertyInputSourceID:"${id}"] as CFDictionary,false).takeRetainedValue() as NSArray
guard sources.count==1 else {fatalError("SOURCE")}
let s=sources[0] as! TISInputSource
guard TISSelectInputSource(s)==0 else {fatalError("SOURCE_SELECT")}
print("${id}")`;
  const selected = (await exec('swift',['-e',swift],{timeout:20000})).stdout.trim();
  await host('focus-input');
  await until(s => s.ui.commandFocused && s.ui.hostActive);
  return selected;
}
async function focus() {
  await exec('osascript',['-e',`tell application "System Events" to set frontmost of (first application process whose unix id is ${pid}) to true`]);
  await host('focus-input');
  await keys([]);
  return until(s => s.ui.commandFocused && s.ui.hostActive);
}
async function reset() {
  await focus(); await keys(['key code 53','key code 0 using command down','key code 51']);
  await until(s => s.ui.draft === '');
  await host('ui',{page:'home',draft:''}); await focus();
}
async function capture(name) {
  await exec('screencapture',['-x','-l','107222',`${output}/${name}.png`]);
}
try {
  result.zipHash = createHash('sha256').update(await fs.readFile(
    '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip')).digest('hex');
  await reset(); await source('com.apple.keylayout.ABC');
  let s = await host('state'), count = s.taskDetails.length;
  await keys(['key code 44']);
  await until(s => s.ui.completions.includes('/docs'));
  await keys(['key code 125']);
  await host('state');
  await capture('physical-selected-command');
  await keys(['key code 36']);
  s = await until(s => s.ui.submission === '/scan current' && s.ui.draft === '');
  assert.equal(s.taskDetails.length,count);
  result.cases.push('physical-slash-down-enter-selects-command-without-sending');
  await reset();
  await keys(['keystroke "/cont"']);
  await until(s => s.ui.draft === '/cont' && s.ui.completions.includes('/context'));
  await keys(['key code 36']);
  await until(s => s.ui.submission === '/context' && s.ui.draft === '');
  await keys(['keystroke "first"','key code 36 using shift down','keystroke "second"',
    'key code 36 using option down','keystroke "third"']);
  s = await until(s => s.ui.draft === 'first\nsecond\nthird');
  assert.equal(s.taskDetails.length,count);
  await capture('modifier-newlines');
  result.cases.push('physical-shift-and-option-enter-insert-newlines-without-sending');
  await host('click',{name:'ohmate.remove-command'});
  await focus();
  await until(s => s.ui.submission === 'first\nsecond\nthird');
  await keys(['key code 36']);
  await until(s => s.taskDetails.length === count+1);
  await until(s => !s.taskDetails.some(t => ['queued','running'].includes(t.status)));
  result.cases.push('physical-plain-enter-submits-exactly-one-task');
  await reset(); count=(await host('state')).taskDetails.length;
  await focus(); await source('com.apple.inputmethod.SCIM.ITABC');
  await keys(['key code 45','delay 0.1','key code 34','delay 0.1','key code 4','delay 0.1',
    'key code 0','delay 0.1','key code 31','delay 0.1']);
  s=await until(s => /ni.?hao/.test(s.ui.draft));
  assert.equal(s.taskDetails.length,count);
  await capture('pinyin-composition');
  await keys(['key code 36']);
  s=await until(s => s.ui.draft === 'nihao');
  assert.equal(s.taskDetails.length,count);
  result.cases.push('real-pinyin-composition-enter-commits-without-submitting-task');
  await keys(['key code 0 using command down','key code 51']);
  await until(s => s.ui.draft === '');
  await keys(['key code 45','delay 0.1','key code 34','delay 0.1','key code 4','delay 0.1',
    'key code 0','delay 0.1','key code 31','delay 0.1','key code 49']);
  s=await until(s => s.ui.draft === '你好');
  assert.equal(s.taskDetails.length,count);
  await capture('pinyin-chinese-commit');
  result.cases.push('real-pinyin-space-selects-chinese-candidate-without-submitting');
  await keys(['key code 36']);
  await until(s => s.taskDetails.length === count+1);
  result.cases.push('plain-enter-after-ime-commit-submits-one-task');
  result.status='passed';
} catch(error) {result.status='failed';result.error=String(error);process.exitCode=1;}
finally {
  await source('com.apple.inputmethod.SCIM.ITABC').catch(e => {result.cleanupError=String(e);});
  await fs.writeFile(`${output}/result.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify({status:result.status,cases:result.cases,error:result.error,output}));
}
