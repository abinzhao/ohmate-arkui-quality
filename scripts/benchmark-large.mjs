import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
if (process.argv.includes('--pressure')) {
  const { benchmarkScanPressure } = await import('./benchmark-scan-pressure.mjs');
  process.exitCode = await benchmarkScanPressure(process.argv.slice(2));
} else {
const root=path.resolve(import.meta.dirname,'..'),at=process.argv.indexOf('--count'),count=at>=0?Number(process.argv[at+1]):5000;
const iterationsAt=process.argv.indexOf('--iterations'),iterations=iterationsAt>=0?Number(process.argv[iterationsAt+1]):3;
const outAt=process.argv.indexOf('--output'),output=outAt>=0?process.argv[outAt+1]:'build/performance-large.json';
const baselineAt=process.argv.indexOf('--baseline'),baseline=baselineAt>=0?process.argv[baselineAt+1]:undefined;
if(baselineAt>=0&&!baseline)throw Error('BENCHMARK_BASELINE');
if(!Number.isInteger(count)||count<1||count>5000)throw Error('BENCHMARK_COUNT');
if(!Number.isInteger(iterations)||iterations<1||iterations>100)throw Error('BENCHMARK_ITERATIONS');
if(!output||!path.resolve(root,output).startsWith(path.join(root,'build')+path.sep))throw Error('BENCHMARK_OUTPUT');
const call=args=>spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'}).status??1;
const index=path.join(root,'packages/QualLensDebugKit/largefixture/src/main/ets/generated/index.json');
const original=fs.readFileSync(index);
let status=1;
try{
 if(call(['scripts/generate-large-fixture.mjs','--count',String(count),'--clean'])!==0)throw Error('BENCHMARK_GENERATE');
 status=call(['packages/QualLensDebugKit/validation/run.mjs','performance.mjs','--iterations',String(iterations),'--output',output,
   ...(process.argv.includes('--with-cache')?['--with-cache']:[]),
   ...(baseline?['--baseline',path.resolve(root,baseline)]:[])]);
}finally{
 if(call(['scripts/generate-large-fixture.mjs','--count','1000','--clean'])!==0)throw Error('BENCHMARK_RESTORE');
 fs.writeFileSync(index,original);
}
process.exitCode=status;
}
