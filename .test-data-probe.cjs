const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

async function call(key, label, payload) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ stream: false, ...payload }),
  });
  const text = await res.text();
  let p = null;
  try { p = JSON.parse(text); } catch { /* ignore */ }
  const msg = p?.choices?.[0]?.message;
  console.log(JSON.stringify({
    label,
    requested: payload.model,
    status: res.status,
    answered: p?.model,
    content: msg?.content?.slice(0, 80),
    contentLen: msg?.content?.length,
    reasoningLen: msg?.reasoning_content?.length || 0,
    finish: p?.choices?.[0]?.finish_reason,
    usage: p?.usage,
    error: p?.error?.message?.slice(0, 160) || '',
  }));
}

app.whenReady().then(async () => {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'settings.json'), 'utf8'));
    const key = safeStorage.decryptString(Buffer.from(settings.apiKeyEnc, 'base64'));
    for (const model of ['deepseek-chat', 'deepseek-reasoner']) {
      await call(key, 'legacy-simple', { model, messages: [{ role: 'user', content: '只回复 OK' }], max_tokens: 16, temperature: 0.5 });
    }
    for (const model of ['deepseek-flash', 'deepseek-v4-pro']) {
      await call(key, 'new-no-thinking-param', { model, messages: [{ role: 'user', content: '只回复 OK' }], max_tokens: 16, temperature: 0.5 });
      await call(key, 'new-thinking-disabled', { model, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: '只回复 OK' }], max_tokens: 16, temperature: 0.5 });
    }
    const jsonSys = '你是提取助手。只输出 json，格式为 {"answer":"..."}。';
    const jsonUser = '把“好的”放入 answer。';
    for (const model of ['deepseek-flash', 'deepseek-v4-pro']) {
      await call(key, 'app-json-payload', {
        model, temperature: 0.25, max_tokens: 256,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: jsonSys }, { role: 'user', content: jsonUser }],
      });
      await call(key, 'app-json-thinking-disabled', {
        model, temperature: 0.25, max_tokens: 256,
        thinking: { type: 'disabled' },
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: jsonSys }, { role: 'user', content: jsonUser }],
      });
    }
  } catch (error) {
    console.log('probe failed:', error && error.message ? error.message : error);
  }
  app.quit();
});
