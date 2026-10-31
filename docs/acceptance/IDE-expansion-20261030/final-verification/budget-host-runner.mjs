import fs from 'node:fs';
import { spawn } from 'node:child_process';

const folder = '/private/tmp/ohmate-host-validation';
const project = `${folder}/project-ui-loading-final`;
const vmOptions = '/private/tmp/ohmate-budget-host.vmoptions';
const original = fs.readFileSync(`${folder}/host.vmoptions`, 'utf8');
const options = original.split('\n')
  .filter(line => !line.startsWith('-Dohmate.host.') && !line.startsWith('-Dsun.java2d.metal='))
  .concat([`-Dohmate.host.output=${folder}`, `-Dohmate.host.project=${project}`,
    `-Didea.config.path=${folder}/config`, `-Didea.system.path=${folder}/system`,
    `-Didea.log.path=${folder}/log`, `-Didea.plugins.path=${folder}/plugins`,
    `-Didea.properties.file=${folder}/host.properties`,
    '-Dsun.java2d.metal=false']).filter(Boolean);
fs.writeFileSync(vmOptions, options.join('\n'));
const log = fs.openSync('/private/tmp/ohmate-budget-host-start.log', 'w');
const contents = '/Applications/DevEco-Studio.app/Contents';
const launch = JSON.parse(fs.readFileSync(`${contents}/Resources/product-info.json`, 'utf8')).launch[0];
const platformOptions = launch.additionalJvmArguments
  .map(value => value.replaceAll('$APP_PACKAGE/Contents', contents));
const classpath = launch.bootClassPathJarNames.map(name => `${contents}/lib/${name}`).join(':');
const child = spawn(`${contents}/jbr/Contents/Home/bin/java`, [
  ...platformOptions, ...options, `-Didea.home.path=${contents}`,
  '-cp', classpath, launch.mainClass, project
], {
  detached: true,
  stdio: ['ignore', log, log],
  env: process.env
});
fs.writeFileSync(`${folder}/pid`, String(child.pid));
child.unref();
fs.closeSync(log);
console.log(`Isolated acceptance host PID ${child.pid}`);
