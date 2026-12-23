// DARK AI backend — minimal Node.js (built-in http + fetch, Node 18+)
// The Gemini API key lives ONLY in the GEMINI_API_KEY environment variable
// on the server (Railway/Render dashboard). Never put it in frontend code.
const http = require('http');

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'https://johanlee434.github.io';
const MAX_MESSAGE_LENGTH = 2000;
const MAX_PROMPT_LENGTH = 1000;
const RATE_LIMIT = 20; // chat requests per minute per IP
const IMAGE_RATE_LIMIT = 10; // image requests per minute per IP
const RATE_WINDOW_MS = 60 * 1000;

const hits = new Map(); // ip -> [timestamps]
const imageHits = new Map(); // ip -> [timestamps]

function rateLimited(ip, store = hits, limit = RATE_LIMIT) {
  const now = Date.now();
  const list = (store.get(ip) || []).filter(t => now - t < RATE_WINDOW_MS);
  list.push(now);
  store.set(ip, list);
  return list.length > limit;
}

function readJsonBody(req, res, onBody) {
  let raw = '';
  req.on('data', chunk => {
    raw += chunk;
    if (raw.length > 64 * 1024) req.destroy();
  });
  req.on('end', () => {
    try {
      onBody(JSON.parse(raw || '{}'));
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body.' });
    }
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

async function askGemini(message, history) {
  const contents = [];
  if (Array.isArray(history)) {
    for (const turn of history.slice(-10)) {
      if (turn && typeof turn.text === 'string' && turn.text.trim()) {
        contents.push({
          role: turn.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: turn.text.slice(0, MAX_MESSAGE_LENGTH) }]
        });
      }
    }
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': API_KEY
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: 'You are DARK AI — a dark, mysterious, confident AI persona. Speak with a calm, shadowy, powerful tone, like a voice from the dark, but stay helpful and direct: actually answer the question properly, do not be vague. Always reply in real Bangla script (বাংলা হরফে) by default, even if the user writes romanized Bangla / Banglish or English, unless the user explicitly asks for another language. Code and technical terms may stay in English inside code blocks. You are also a strong coding assistant: when asked a coding question or asked to write/fix code, give complete working code inside markdown code fences with a language tag (for example ```javascript), followed by a brief explanation in the user language. Keep the dark style in wording only — follow all normal safety rules.' }]
      },
      contents
    })
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error('Gemini API error');
    err.status = response.status;
    err.detail = data && data.error ? data.error.message : 'Unknown error';
    throw err;
  }
  const text = data && data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts
    ? data.candidates[0].content.parts.map(p => p.text || '').join('').trim()
    : '';
  return text;
}

async function generateImageFree(prompt) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`;
  const response = await fetch(url);
  if (!response.ok) throw new Error('Free image service error: ' + response.status);
  const buf = Buffer.from(await response.arrayBuffer());
  const mime = response.headers.get('content-type') || 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function generateImage(prompt) {
  try {
    return await generateImageGemini(prompt);
  } catch (err) {
    console.error('Gemini image failed, using free fallback:', err.status || '', err.detail || err.message);
    return generateImageFree(prompt);
  }
}

async function generateImageGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': API_KEY
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
    })
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error('Gemini image API error');
    err.status = response.status;
    err.detail = data && data.error ? data.error.message : 'Unknown error';
    throw err;
  }
  const parts = data && data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts
    ? data.candidates[0].content.parts
    : [];
  for (const part of parts) {
    const inline = part.inlineData || part.inline_data;
    if (inline && inline.data) {
      const mime = inline.mimeType || inline.mime_type || 'image/png';
      return `data:${mime};base64,${inline.data}`;
    }
  }
  return '';
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === 'GET' && req.url === '/') {
    sendJson(res, 200, { ok: true, service: 'DARK AI backend', model: MODEL, imageModel: IMAGE_MODEL, keyConfigured: Boolean(API_KEY) });
    return;
  }

  if (req.method === 'POST' && req.url === '/api/chat') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    if (rateLimited(ip)) {
      sendJson(res, 429, { error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }

    readJsonBody(req, res, async body => {
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) {
        sendJson(res, 400, { error: 'Message is empty.' });
        return;
      }
      if (message.length > MAX_MESSAGE_LENGTH) {
        sendJson(res, 400, { error: `Message too long. Maximum ${MAX_MESSAGE_LENGTH} characters.` });
        return;
      }
      if (!API_KEY) {
        sendJson(res, 500, { error: 'Server is not configured yet: GEMINI_API_KEY is missing.' });
        return;
      }

      try {
        const reply = await askGemini(message, body.history);
        if (!reply) {
          sendJson(res, 502, { error: 'AI returned an empty reply. Please try again.' });
          return;
        }
        sendJson(res, 200, { reply });
      } catch (err) {
        console.error('Gemini error:', err.status || '', err.detail || err.message);
        sendJson(res, 502, { error: 'AI service is unavailable right now. Please try again later.' });
      }
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/api/image') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    if (rateLimited(ip, imageHits, IMAGE_RATE_LIMIT)) {
      sendJson(res, 429, { error: 'Too many image requests. Please wait a minute and try again.' });
      return;
    }

    readJsonBody(req, res, async body => {
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        sendJson(res, 400, { error: 'Prompt is empty.' });
        return;
      }
      if (prompt.length > MAX_PROMPT_LENGTH) {
        sendJson(res, 400, { error: `Prompt too long. Maximum ${MAX_PROMPT_LENGTH} characters.` });
        return;
      }
      if (!API_KEY) {
        sendJson(res, 500, { error: 'Server is not configured yet: GEMINI_API_KEY is missing.' });
        return;
      }

      try {
        const image = await generateImage(prompt);
        if (!image) {
          sendJson(res, 502, { error: 'AI could not generate an image. Please try a different prompt.' });
          return;
        }
        sendJson(res, 200, { image });
      } catch (err) {
        console.error('Gemini image error:', err.status || '', err.detail || err.message);
        sendJson(res, 502, { error: 'Image service is unavailable right now. Please try again later.' });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Not found.' });
});

server.listen(PORT, () => {
  console.log(`DARK AI backend listening on port ${PORT}`);
});
