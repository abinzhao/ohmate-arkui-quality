import type { CrashModelTransport } from '@quallens/core';
import type { ProviderConfig } from '@quallens/contracts';
import { providerCapabilities, deepseekEffort, reasoningEnabled } from './capabilities.js';
import { redactModelContent, verifyApprovedModelMessages } from './content.js';
import { modelHttpError, providerCredential } from './credentials.js';
import { estimateInputTokens, outputBudget, type OutputProfile } from './budget.js';

class ModelError extends Error {}
/** 仅显式选择的提供方可访问固定远端；凭据不进入配置、协议或身份。 */
export function deepseekTextModel(config: Omit<ProviderConfig, 'type'>, profile: OutputProfile = 'chat', revision?: number): CrashModelTransport {
  if (!/^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/.test(config.endpoint))
    throw new ModelError('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  if (typeof config.model !== 'string' || !config.model.trim() || config.model.length > 200 || /[\s\0]/.test(config.model))
    throw new ModelError('MODEL_ID: DeepSeek 模型 ID 无效');
  const provider: ProviderConfig = { ...config, type: 'deepseek' };
  const capabilities = providerCapabilities(provider);
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return {
    identity: { provider: 'deepseek', endpoint: config.endpoint, model: config.model },
    async complete(messages, outerSignal, expectedMessagesHash, observer) {
      const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(45000)]);
      try {
        signal.throwIfAborted();
        const key = await providerCredential(provider, signal, revision);
        verifyApprovedModelMessages(messages, key, expectedMessagesHash);
        const safeMessages = messages.map(({ role, content, images }) => ({ role,
          content: images?.length ? [
            ...(content ? [{ type: 'text', text: redactModelContent(content, key) }] : []),
            ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.base64}` } }))
          ] : redactModelContent(content, key) }));
        const maxTokens = outputBudget({ profile, requested: config.maxOutputTokens,
          reasoning: reasoningEnabled(provider), maxOutputTokens: capabilities.maxOutputTokens,
          contextTokens: capabilities.contextTokens, estimatedInputTokens: estimateInputTokens(messages) });
        const body = JSON.stringify({ model: config.model, messages: safeMessages, temperature: 0,
          max_tokens: maxTokens, stream: false,
          ...(reasoningEnabled(provider) ?
            { thinking: { type: 'enabled' }, reasoning_effort: deepseekEffort(provider) } : { thinking: { type: 'disabled' } }),
          response_format: { type: 'json_object' } });
        if (Buffer.byteLength(body) > (messages.some(message => message.images?.length) ? 12 * 1024 * 1024 : 192 * 1024))
          throw new ModelError('MODEL_INPUT_LIMIT');
        const response = await fetch(url, { method: 'POST', headers: {
          'content-type': 'application/json', authorization: `Bearer ${key}`
        }, body, redirect: 'error', signal });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new ModelError(modelHttpError(response.status));
        }
        const reader = response.body.getReader(), parts: Uint8Array[] = [];
        let bytes = 0;
        try {
          for (;;) {
            signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            if (!bytes && next.value.length) observer?.firstByte();
            if ((bytes += next.value.length) > 256 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
            parts.push(next.value);
          }
        } finally { await reader.cancel(); }
        signal.throwIfAborted();
        const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
        observer?.usage(value?.usage?.prompt_tokens, value?.usage?.completion_tokens);
        const choice = value.choices?.[0];
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' ||
          !choice.message.content.trim() || choice.message.tool_calls?.length)
          throw new ModelError('MODEL_INCOMPLETE: 模型未完整返回正文');
        if (Buffer.byteLength(choice.message.content) > 64000) throw new ModelError('MODEL_OUTPUT_LIMIT');
        return redactModelContent(choice.message.content, key);
      } catch (error) {
        // 不回传底层请求或解码异常，避免响应或认证头进入日志。
        if (outerSignal.aborted) throw new ModelError('CANCELLED');
        if (signal.aborted) throw new ModelError('MODEL_TIMEOUT');
        if (error instanceof Error && error.message.startsWith('MODEL_CREDENTIAL')) throw new ModelError('MODEL_CREDENTIAL');
        if (error instanceof Error && error.message === 'MODEL_APPROVED_PAYLOAD_CHANGED')
          throw new ModelError('MODEL_APPROVED_PAYLOAD_CHANGED');
        if (error instanceof ModelError || error instanceof Error && error.message.startsWith('MODEL_CONTEXT_EXCEEDED')) throw error;
        throw new ModelError('MODEL_TRANSPORT: DeepSeek 连接、重定向或响应格式错误');
      }
    }
  };
}
