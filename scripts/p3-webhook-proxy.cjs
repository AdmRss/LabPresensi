const { createServer } = require('node:http');

const publicPath = '/duitku/callback';
const localWebhook = 'http://127.0.0.1:15319/demo-labpresensi/us-central1/duitkuWebhook';
const bodyLimit = 64 * 1024;

function readWebhookBody(request, response) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    request.on('data', chunk => {
      length += chunk.length;
      if (length > bodyLimit) {
        chunks.length = 0;
        if (!response.headersSent) response.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(length > bodyLimit ? null : Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function createWebhookProxy() {
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    if (request.url !== publicPath) { response.writeHead(404).end(); return; }
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return; }
    if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers['content-type'] ?? '') ||
        request.headers['content-encoding']) { response.writeHead(415).end(); return; }
    if (Number(request.headers['content-length']) > bodyLimit) {
      response.writeHead(413, { Connection: 'close' }).end();
      return;
    }
    try {
      const body = await readWebhookBody(request, response);
      if (body === null) return;
      const result = await fetch(localWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(40_000),
      });
      await result.body?.cancel();
      response.writeHead(result.ok ? 200 : result.status >= 500 ? 503 : result.status).end();
    } catch {
      if (!response.headersSent) response.writeHead(503).end();
    }
  });
}

if (require.main === module) {
  if (process.env.P3_PAYMENT_MODE !== 'sandbox') throw new Error('Proxy webhook requires P3_PAYMENT_MODE=sandbox.');
  createWebhookProxy().listen(15320, '127.0.0.1', () => {
    console.log('Duitku callback proxy listening on http://127.0.0.1:15320' + publicPath);
  });
}

module.exports = { createWebhookProxy };
