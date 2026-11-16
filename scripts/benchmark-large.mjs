import { spawnSync } from 'node:child_process';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),at=process.argv.indexOf('--count'),count=at>=0?Number(process.argv[at+1]):5000;
if(!Number.isInteger(count)||count<1||count>5000)throw Error('BENCHMARK_COUNT');
const call=args=>spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'}).status??1;
let status=1;
try{
 if(call(['scripts/generate-large-fixture.mjs','--count',String(count),'--clean'])!==0)throw Error('BENCHMARK_GENERATE');
 status=call(['packages/QualLensDebugKit/validation/run.mjs','performance.mjs','--iterations','3','--output','build/performance-large.json']);
}finally{if(call(['scripts/generate-large-fixture.mjs','--count','1000','--clean'])!==0)throw Error('BENCHMARK_RESTORE');}
process.exitCode=status;
