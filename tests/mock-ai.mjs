// TEST-ONLY mock of AI provider APIs (Anthropic Messages + OpenAI-compatible chat/completions),
// used to verify streaming, history, attachments, model auto-selection and errors without real keys.
// Not part of the application.
import http from 'node:http';
export const received = [];
export function startMockAi(port = 4010) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = body ? JSON.parse(body) : {};
      received.push({ url: req.url, method: req.method, headers: req.headers, body: json });
      const key = req.headers['x-api-key'] || req.headers['x-goog-api-key'] || (req.headers.authorization || '').replace('Bearer ', '');
      // native Gemini API (generativelanguage v1beta)
      if (req.headers['x-goog-api-key']) {
        if (key === 'AQ.BAD') { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}'); return; }
        if (req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ models: [
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
            { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          ] }));
          return;
        }
        const model = decodeURIComponent(req.url.match(/models\/([^:]+):/)?.[1] || '?');
        if (key === 'AQ.Fallback' && model === 'gemini-3.5-flash') { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}'); return; }
        if (key === 'AQ.Fallback' && model === 'gemini-2.5-flash') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":{"code":404,"message":"models/gemini-2.5-flash is not found for API version v1beta","status":"NOT_FOUND"}}'); return; }
        if (key === 'AQ.Hang' && model === 'gemini-3.5-flash') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return; /* never sends anything */ }
        const last = json.contents.at(-1);
        const kinds = last.parts.map((p) => (p.inlineData ? p.inlineData.mimeType : 'text')).join(',');
        const text = `Mock Gemini. Model: ${model}. Turns: ${json.contents.length}. Parts: ${kinds}. System: ${json.systemInstruction ? 'yes' : 'no'}.`;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const c of text.match(/.{1,15}/gs)) res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: c }] } }] })}\r\n\r\n`);
        res.end();
        return;
      }
      if (key === 'bad-key' || key === 'AIzaBAD') { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":{"type":"authentication_error","message":"invalid x-api-key"}}'); return; }
      if (key === 'sk-ant-nocredit') { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}'); return; }
      if (req.method === 'GET' && /models/.test(req.url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        const ids = /v1\/models/.test(req.url) ? ['claude-sonnet-test', 'claude-haiku-test'] : ['models/gemini-2.5-flash', 'models/gemini-3.5-flash', 'models/gemini-3.5-flash-lite', 'models/gemini-3.5-pro', 'models/text-embedding-004'];
        res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
        return;
      }
      const openai = /chat\/completions/.test(req.url);
      const msgs = openai ? json.messages.filter((m) => m.role !== 'system') : json.messages;
      const last = msgs[msgs.length - 1];
      const types = Array.isArray(last?.content) ? last.content.map((c) => c.type).join(',') : 'text';
      const sys = JSON.stringify(json.system || json.messages?.find?.((m) => m.role === 'system') || '');
      const text = /numbered list of steps|нумерованным списком шагов/.test(sys)
        ? 'Вот шаги:\n1. Найти три источника по теме\n2. **Составить** план проекта\n- Написать текст\n3) Сделать слайды'
        : `Mock answer. Model: ${json.model}. Turns: ${msgs.length}. Last blocks: ${types}. Formula: $x^2 + 1$.\n\n\`\`\`python\nprint("hi")\n\`\`\``;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunks = text.match(/.{1,12}/gs);
      let i = 0;
      const tick = setInterval(() => {
        if (i < chunks.length) {
          const c = chunks[i++];
          res.write(openai
            ? `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`
            : `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: c } })}\n\n`);
        } else {
          clearInterval(tick);
          res.write(openai ? 'data: [DONE]\n\n' : `event: message_stop\ndata: {"type":"message_stop"}\n\n`);
          res.end();
        }
      }, 10);
    });
  });
  return new Promise((r) => server.listen(port, () => r(server)));
}
if (process.argv[1]?.endsWith('mock-ai.mjs')) startMockAi(Number(process.env.PORT || 4010)).then(() => console.log('mock AI on', process.env.PORT || 4010));
