import { createHash, randomUUID } from 'node:crypto';
import { CORE_VERSION } from '@quallens/contracts';
import type { TerminalControls } from './io.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
/**
 * 批准窗口默认 60s，但宿主（如 DSH）要先把批准请求送进 Agent UI，往返常常超过一分钟。
 * 宿主可用 QUALLENS_APPROVAL_TTL_MS 放宽；越界值回落到默认，不接受无限等待。
 */
const APPROVAL_TTL_MS = (() => {
  const raw = Number(process.env.QUALLENS_APPROVAL_TTL_MS);
  return Number.isSafeInteger(raw) && raw >= 10_000 && raw <= 3_600_000 ? raw : 60_000;
})();

/** 构造与 TerminalControls 匹配的审批请求；不代表授权，仅用于 TTY 展示与确认。 */
export function approvalRequest(root: string, targets: string[], toolId: string, description: string, parameters: unknown,
  scope: { capabilities: string[]; configRevision: number } = { capabilities: ['write-source'], configRevision: 0 }) {
  return {
    id: randomUUID(),
    actionHash: hash(`${toolId}:${targets.join(',')}:${JSON.stringify(parameters)}`),
    action: {
      toolId, toolVersion: CORE_VERSION, argumentsHash: hash(JSON.stringify(parameters)),
      projectRoot: root, targets, executableHash: hash('quallens-cli-write'),
      ...scope
    },
    expiresAt: Date.now() + APPROVAL_TTL_MS,
    presentation: { description, parameters }
  };
}

export async function confirm(terminal: TerminalControls, request: ReturnType<typeof approvalRequest>, enforceExpiry = false): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const decision = await new Promise<'approve' | 'reject'>((resolve, reject) => {
      if (enforceExpiry) timer = setTimeout(() => resolve('reject'), Math.max(0, request.expiresAt - Date.now()));
      try { terminal.approve(request, resolve); } catch (error) { reject(error); }
    });
    if (decision !== 'approve' || enforceExpiry && Date.now() >= request.expiresAt) throw Error('APPROVAL_REJECTED');
  } finally { if (timer) clearTimeout(timer); }
}
