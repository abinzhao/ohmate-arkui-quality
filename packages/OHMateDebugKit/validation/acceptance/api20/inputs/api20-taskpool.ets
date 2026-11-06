import { taskpool } from '@kit.ArkTS';

@Concurrent
function add(a: number, b: number): number {
  return a + b;
}

export async function runTask(): Promise<number> {
  const result = await taskpool.execute(add, 1, 2);
  return result as number;
}
