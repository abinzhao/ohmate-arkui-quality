import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),project=path.join(root,'packages/QualLensDebugKit');
const cliAt=process.argv.indexOf('--cli'),cli=cliAt>=0
 ?path.resolve(root,process.argv[cliAt+1]??''):path.join(root,'build/node/quallens.mjs');
const strict=process.argv.includes('--require-complete');
const at=process.argv.indexOf('--iterations'),iterations=at>=0?Number(process.argv[at+1]):10;
const outAt=process.argv.indexOf('--output'),output=path.resolve(root,outAt>=0?process.argv[outAt+1]:'build/performance-cli-soak.json');
const baselineAt=process.argv.indexOf('--baseline'),baseline=baselineAt>=0
 ?JSON.parse(fs.readFileSync(path.resolve(root,process.argv[baselineAt+1]??''),'utf8')):undefined;
if(baseline&&(!Number.isFinite(baseline.p95Ms)||!Number.isFinite(baseline.maxRssMb)))throw Error('SOAK_BASELINE');
if(!Number.isInteger(iterations)||iterations<1||iterations>100)throw Error('SOAK_ITERATIONS');
if(strict&&iterations<30)throw Error('SOAK_ITERATIONS_REQUIRED: --require-complete 需要至少 30 轮');
if(!fs.existsSync(cli)||!fs.statSync(cli).isFile())throw Error('SOAK_CLI_MISSING');
const source='entry/src/main/ets/pages/Index.ets',sourceFile=path.join(project,source),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const identity={cli:hash(fs.readFileSync(cli)),source:hash(fs.readFileSync(sourceFile))};
const knowledge=path.join(project,'.quallens/agent/knowledge'),before=new Map();
if(fs.existsSync(knowledge))for(const name of fs.readdirSync(knowledge))if(/^run-[\w.-]+\.json$/.test(name)){
 const f=path.join(knowledge,name),stat=fs.lstatSync(f);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024)throw Error('SOAK_KNOWLEDGE');before.set(name,fs.readFileSync(f));
}
const runs=[];
try{
 for(let i=0;i<iterations;i++){
  const began=performance.now(),r=spawnSync('/usr/bin/time',['-l',process.execPath,cli,'scan','--project',project,'--format','json'],{
   cwd:root,encoding:'utf8',env:{...process.env,QUALLENS_MEMORY_EXTRACTION:'off'},maxBuffer:8*1024*1024,timeout:120000});
  let value;try{value=JSON.parse(r.stdout);}catch{throw Error('SOAK_JSON');}
  const report=value.data?.data??value.report??value.data;
  if(!((r.status===0&&value.status==='completed')||(r.status===2&&value.status==='incomplete'))||!report?.runId)throw Error('SOAK_RUN_FAILED');
  if(runs.length&&runs[0].inputHash!==report.inputHash)throw Error('SOAK_INPUT_CHANGED');
  const rssText=/(\d+)\s+maximum resident set size/.exec(r.stderr??'')?.[1];
  if(!rssText||Number(rssText)<=0)throw Error('SOAK_RSS_UNAVAILABLE');
  runs.push({iteration:i+1,exitCode:r.status,status:value.status,durationMs:performance.now()-began,
    rssMb:Number(rssText)/1048576,inputHash:report.inputHash,files:report.scope?.length,phases:report.data?.timings,
    missing:report.missing});
  const learning=path.join(knowledge,`run-${report.runId}.json`);if(!before.has(path.basename(learning)))fs.rmSync(learning,{force:true});
  if(i%10===9||i===iterations-1)console.log(`CLI soak ${i+1}/${iterations}: all bounded commands exited`);
 }
 if(hash(fs.readFileSync(cli))!==identity.cli||hash(fs.readFileSync(sourceFile))!==identity.source)throw Error('SOAK_INPUT_CHANGED');
 const times=runs.map(r=>r.durationMs).toSorted((a,b)=>a-b);
 const incomplete=runs.filter(r=>r.status==='incomplete').length;
 const budgets=baseline?{p95Ms:Math.ceil(baseline.p95Ms*1.1),maxRssMb:Math.ceil(baseline.maxRssMb*1.1),
   source:`baseline:${baseline.generatedAt??'unknown'}`}:{p95Ms:120000,maxRssMb:2048,source:'default'};
 const p95Ms=times[Math.ceil(times.length*.95)-1],maxRssMb=Math.max(...runs.map(r=>r.rssMb)),violations=[];
 if(p95Ms>budgets.p95Ms)violations.push(`p95 ${Math.round(p95Ms)}ms > ${budgets.p95Ms}ms`);
 if(maxRssMb>budgets.maxRssMb)violations.push(`rss ${maxRssMb}MB > ${budgets.maxRssMb}MB`);
 const summary={schemaVersion:'quallens.cli-soak/2',generatedAt:new Date().toISOString(),iterations,identity,runs,
   p50Ms:times[Math.ceil(times.length*.5)-1],p95Ms,maxRssMb,budgets,violations,
   budgetStatus:violations.length?'failed':'passed',
   failures:0,incomplete,status:violations.length?'failed':incomplete?'incomplete':'passed',
   boundary:'Each iteration is a new CLI process scanning the actual current product; OS caches can warm. This is not persistent-process memory growth or 2-hour IDE acceptance. Own derived learning records are removed; missing pre-existing learning files are restored.'};
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(summary,null,2)+'\n');
 if(violations.length){console.error(`SOAK_BUDGET: ${violations.join('; ')}`);process.exitCode=1;}
 if(strict&&incomplete)process.exitCode=2;
}catch(e){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({status:'failed',iterations,completed:runs.length,runs,reason:e.message})+'\n');throw e;}
finally{for(const[name,bytes]of before){const f=path.join(knowledge,name);if(!fs.existsSync(f))fs.writeFileSync(f,bytes,{flag:'wx'});}}
