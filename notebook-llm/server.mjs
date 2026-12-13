import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const publicRoot = resolve(root, 'public');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

try {
  const envFile = await readFile(resolve(root, '.env'), 'utf8');
  for (const line of envFile.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1])) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
} catch { /* A local .env file is optional. */ }
const port = Number(process.env.NOTEBOOK_LLM_PORT || 3000);

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = '';
  for await (const part of request) {
    body += part;
    if (body.length > 1_000_000) throw new Error('Request is too large.');
  }
  return JSON.parse(body || '{}');
}

async function readBuffer(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('PDF is too large. Keep each PDF under 2.8 MB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function extractPdfText(pdfBuffer) {
  return new Promise((resolveText, reject) => {
    const command = process.env.NOTEBOOK_LLM_PDFTOTEXT_PATH || 'pdftotext';
    const child = spawn(command, ['-nopgbrk', '-enc', 'UTF-8', '-', '-']);
    const chunks = [];
    let size = 0;
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2_000_000) {
        child.kill();
        reject(new Error('Extracted text is too large. Split the PDF into smaller files.'));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-2_000); });
    child.on('error', (error) => reject(new Error(error.code === 'ENOENT'
      ? 'PDF text extraction is unavailable. Install Poppler (pdftotext) and restart the app.'
      : 'Could not start PDF text extraction.')));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || 'Could not read this PDF. Check that it is a valid, unprotected PDF.'));
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        reject(new Error('No selectable text was found. Scanned PDFs need OCR before they can be added.'));
        return;
      }
      resolveText(text);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(pdfBuffer);
  });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  if (request.method === 'GET' && url.pathname === '/api/notebook-llm/health') {
    sendJson(response, 200, {
      llmConfigured: Boolean(process.env.NOTEBOOK_LLM_OPENROUTER_API_KEY),
      pdfConfigured: true,
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/notebook-llm/extract-pdf') {
    try {
      const contentType = request.headers['content-type'] || '';
      if (!contentType.includes('application/pdf')) {
        sendJson(response, 415, { error: 'Upload a PDF file.' });
        return;
      }
      const pdf = await readBuffer(request, 2.8 * 1024 * 1024);
      const text = await extractPdfText(pdf);
      sendJson(response, 200, { text });
    } catch (error) {
      const status = error.message.includes('too large') ? 413 : 400;
      sendJson(response, status, { error: error.message || 'Could not extract this PDF.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/notebook-llm/ask') {
    if (!process.env.NOTEBOOK_LLM_OPENROUTER_API_KEY) {
      sendJson(response, 503, { error: 'Model access is not configured.' });
      return;
    }

    try {
      const { question, context } = await readJson(request);
      if (typeof question !== 'string' || !question.trim()) {
        sendJson(response, 400, { error: 'Add a question first.' });
        return;
      }
      const passages = Array.isArray(context) ? context.slice(0, 8) : [];
      const sourceContext = passages.map(({ ref, title, text }) =>
        `[${String(ref).slice(0, 12)}] ${String(title).slice(0, 200)}\n${String(text).slice(0, 8_000)}`
      ).join('\n\n');
      const baseUrl = (process.env.NOTEBOOK_LLM_OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
      const model = process.env.NOTEBOOK_LLM_OPENROUTER_MODEL || 'openrouter/free';
      if (model !== 'openrouter/free' && !/:free$/i.test(model)) {
        sendJson(response, 503, { error: 'Notebook LLM model must be openrouter/free or a model ID ending in :free.' });
        return;
      }
      const upstream = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.NOTEBOOK_LLM_OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: 'You are a study assistant. Answer using only the supplied notebook passages. Cite each factual claim with the passage marker exactly as given, for example [S1]. If the passages do not contain the answer, say that clearly and do not guess. Keep the answer focused and explain concepts plainly.',
            },
            {
              role: 'user',
              content: `Notebook passages:\n${sourceContext || '(No passages were provided.)'}\n\nQuestion: ${question.trim().slice(0, 2_000)}`,
            },
          ],
        }),
      });
      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        sendJson(response, 502, { error: result.error?.message || 'The model request failed.' });
        return;
      }
      const answer = result.choices?.[0]?.message?.content;
      if (!answer) {
        sendJson(response, 502, { error: 'The model returned an empty answer.' });
        return;
      }
      sendJson(response, 200, { answer, mode: 'llm' });
    } catch (error) {
      sendJson(response, 400, { error: error.message || 'Could not process the question.' });
    }
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  try {
    const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filePath = resolve(publicRoot, `.${pathname}`);
    if (filePath !== publicRoot && !filePath.startsWith(`${publicRoot}${sep}`)) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }
    const data = await readFile(filePath);
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Notebook LLM is running at http://localhost:${port}`);
});
