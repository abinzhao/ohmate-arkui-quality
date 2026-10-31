import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
export async function sendHost(input, folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation') {
  input = { ...input, id: input.id ?? randomUUID() };
  const pending = path.join(folder, `command-${input.id}.pending`);
  await fs.writeFile(pending, JSON.stringify(input));
  await fs.rename(pending, path.join(folder, 'command.json'));
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const text = await fs.readFile(path.join(folder, `result-${input.id}.json`), 'utf8').catch(e => {
      if (e.code === 'ENOENT') return null; throw e;
    });
    if (text) return JSON.parse(text);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('HOST_TIMEOUT: 未取得真实宿主结果');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await sendHost(JSON.parse(process.argv[2] ?? '{"op":"state"}'));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'completed') process.exitCode = 1;
}
