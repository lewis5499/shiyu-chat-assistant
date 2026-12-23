export interface DeepSeekConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs?: number;
  mask?: boolean;
}

export class DeepSeekError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'DeepSeekError';
    this.status = status;
  }
}

export function normalizeBaseUrl(baseUrl: string): string {
  let base = (baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  base = base.replace(/\/chat\/completions$/i, '');
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base;
}

export function maskSensitive(text: string): string {
  return text
    .replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2')
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***$2')
    .replace(/(?<!\d)(\d{4})\d{10}(\d{3}[\dXx])(?!\d)/g, '$1**********$2')
    .replace(/(?<!\d)(\d{4})\d{8,11}(\d{4})(?!\d)/g, '$1****$2');
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatCompletionResponse {
  choices?: { finish_reason?: string | null; message?: { content?: string | null } }[];
  error?: { message?: string };
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

function explainError(status: number, body: string): string {
  let apiMessage = '';
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    apiMessage = parsed.error?.message || '';
  } catch {
    apiMessage = body.slice(0, 160);
  }
  if (status === 401) return 'DeepSeek API Key 无效或已过期，请在「设置」中检查后重试。';
  if (status === 402) return 'DeepSeek 账户余额不足，请先充值或更换 API Key。';
  if (status === 429) return 'DeepSeek 请求过于频繁或额度已用尽，请稍后再试。';
  if (status === 400) return `请求参数不被模型接受：${apiMessage || '请检查模型名称与 Base URL'}`;
  if (status === 404) return '找不到 DeepSeek 接口，请检查 Base URL 是否填写正确。';
  if (status >= 500) return `DeepSeek 服务暂时不可用（${status}），请稍后重试。`;
  return `DeepSeek 请求失败（${status}）${apiMessage ? `：${apiMessage}` : ''}`;
}

async function requestCompletion(
  config: DeepSeekConfig,
  messages: ChatMessage[],
  json: boolean,
  temperature: number,
): Promise<{ content: string; usage?: ChatCompletionResponse['usage'] }> {
  const base = normalizeBaseUrl(config.baseUrl);
  const model = config.model || 'deepseek-flash';
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: false,
  };
  if (model === 'deepseek-flash') {
    // The official fast model. We use it in non-thinking mode for quick,
    // deterministic structured extraction (the old deepseek-chat behavior).
    payload.thinking = { type: 'disabled' };
    payload.temperature = temperature;
    payload.max_tokens = 4096;
    if (json) payload.response_format = { type: 'json_object' };
  } else if (model === 'deepseek-v4-pro') {
    // The official stronger model. Thinking is enabled by default; make it
    // explicit, and leave the output budget unset so reasoning cannot eat a
    // small max_tokens cap and leave an empty final answer. JSON output works
    // in thinking mode (verified against the live DeepSeek API).
    payload.thinking = { type: 'enabled' };
    if (json) payload.response_format = { type: 'json_object' };
  } else if (!/reasoner/i.test(model)) {
    // Custom models / OpenAI-compatible gateways: keep the previous behavior.
    payload.temperature = temperature;
    payload.max_tokens = 4096;
    if (json) payload.response_format = { type: 'json_object' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 120_000);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = await res.text();
    if (!res.ok) {
      // Some OpenAI-compatible gateways do not accept response_format; retry once without it.
      if (json && res.status === 400 && /response_format|json_object/i.test(body)) {
        clearTimeout(timeout);
        return requestCompletion(config, messages, false, temperature);
      }
      throw new DeepSeekError(explainError(res.status, body), res.status);
    }
    let parsed: ChatCompletionResponse;
    try {
      parsed = JSON.parse(body) as ChatCompletionResponse;
    } catch {
      throw new DeepSeekError('DeepSeek 返回了无法解析的响应。');
    }
    const content = parsed.choices?.[0]?.message?.content;
    if (!content || !content.trim()) {
      if (parsed.choices?.[0]?.finish_reason === 'length') {
        throw new DeepSeekError('DeepSeek 输出达到长度上限，没有返回完整内容；请重试，或换用其他模型后再试。');
      }
      throw new DeepSeekError('DeepSeek 没有返回有效内容，请稍后重试。');
    }
    return { content, usage: parsed.usage };
  } catch (err) {
    if (err instanceof DeepSeekError) throw err;
    if (err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message))) {
      throw new DeepSeekError('DeepSeek 请求超时，请检查网络或稍后重试。');
    }
    throw new DeepSeekError(`无法连接 DeepSeek：${err instanceof Error ? err.message : '网络错误'}`);
  } finally {
    clearTimeout(timeout);
  }
}

export function parseJsonObject<T>(raw: string): T {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(text) as T;
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1)) as T;
      } catch {
        // fall through
      }
    }
    throw new DeepSeekError('模型返回的内容不是有效 JSON，已保留本地数据，请重试。');
  }
}

export async function chatJSON<T>(
  config: DeepSeekConfig,
  system: string,
  user: string,
  opts: { temperature?: number } = {},
): Promise<T> {
  const { content } = await requestCompletion(
    config,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    true,
    opts.temperature ?? 0.25,
  );
  return parseJsonObject<T>(content);
}

export async function chatText(
  config: DeepSeekConfig,
  system: string,
  user: string,
  opts: { temperature?: number } = {},
): Promise<string> {
  const { content } = await requestCompletion(
    config,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    false,
    opts.temperature ?? 0.4,
  );
  return content.trim();
}

export async function testDeepSeekConnection(
  config: DeepSeekConfig,
): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
  const started = Date.now();
  const base = normalizeBaseUrl(config.baseUrl);
  if (!config.apiKey) return { ok: false, message: '请先填写 DeepSeek API Key。' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, message: explainError(res.status, body) };
    }
    return { ok: true, message: '连接成功，API Key 可用。', latencyMs: Date.now() - started };
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message));
    return {
      ok: false,
      message: aborted
        ? '连接超时。请检查网络，或稍后再试。'
        : `无法连接：${err instanceof Error ? err.message : '网络错误'}。若服务商不提供 /models 接口，保存后仍可直接生成，失败时会提示具体原因。`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
