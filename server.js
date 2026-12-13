// Zero-dependency HTTP server: static UI + JSON API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const agent = require('./src/agent');
const store = require('./src/store');
const llm = require('./src/llm');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) reject(new Error('payload too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function actorFrom(body) {
  return { name: body.name || 'Himanshu', role: body.role || 'requester' };
}

function state(role, activeId) {
  const d = store.load();
  const active =
    d.conversations.find((c) => c.id === activeId) ||
    d.conversations[0] ||
    null;
  const perms = agent.ROLE_PERMS[role] || agent.ROLE_PERMS.requester;
  return {
    role,
    permissions: perms,
    conversations: d.conversations.map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      requester: c.requester,
      updatedAt: c.updatedAt,
      type: c.classification?.type || null,
      messages: c.messages.length,
    })),
    active,
    tickets: d.tickets,
    audit: perms.includes('view_audit') || role === 'admin' ? d.audit.slice(0, 100) : [],
    llmEnabled: llm.enabled(),
  };
}

async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);

  try {
    if (url.pathname === '/api/health') {
      return json(res, 200, { ok: true, llm: llm.enabled(), sandbox: true, uptime: process.uptime() });
    }

    if (url.pathname === '/api/state' && req.method === 'GET') {
      return json(res, 200, state(url.searchParams.get('role') || 'requester', url.searchParams.get('conv')));
    }

    if (url.pathname === '/api/conversations' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      if (!body.text || !body.text.trim()) return json(res, 400, { error: 'text is required' });
      const conv = agent.createConversation({ text: body.text.trim(), requester: actor.name, role: actor.role });
      return json(res, 201, state(actor.role, conv.id));
    }

    if (parts[0] === 'api' && parts[1] === 'conversations' && parts[3] === 'messages' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      const conv = agent.getConversation(parts[2]);
      if (!conv) return json(res, 404, { error: 'conversation not found' });
      if (!body.text || !body.text.trim()) return json(res, 400, { error: 'text is required' });
      agent.handleMessage(conv, body.text.trim(), actor);
      return json(res, 200, state(actor.role, conv.id));
    }

    if (parts[0] === 'api' && parts[1] === 'conversations' && parts[3] === 'approval' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      const conv = agent.getConversation(parts[2]);
      if (!conv) return json(res, 404, { error: 'conversation not found' });
      const result = agent.decideApproval(conv, body.decision === 'reject' ? 'reject' : 'approve', actor, body.note || '');
      store.save();
      if (result.error) return json(res, 403, { error: result.error, ...state(actor.role, conv.id) });
      return json(res, 200, state(actor.role, conv.id));
    }

    if (parts[0] === 'api' && parts[1] === 'conversations' && parts[3] === 'conflict' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      const conv = agent.getConversation(parts[2]);
      if (!conv) return json(res, 404, { error: 'conversation not found' });
      const result = agent.resolveConflict(conv, body.resolution || '', actor);
      store.save();
      if (result.error) return json(res, 403, { error: result.error, ...state(actor.role, conv.id) });
      return json(res, 200, state(actor.role, conv.id));
    }

    if (url.pathname === '/api/followups' && req.method === 'POST') {
      const changes = agent.runFollowUps();
      const role = url.searchParams.get('role') || 'requester';
      const activeId = url.searchParams.get('conv');
      return json(res, 200, { changes, ...state(role, activeId) });
    }

    if (parts[0] === 'api' && parts[1] === 'tickets' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      const result = agent.updateTicketStatus(parts[2], body.status, actor, body.note);
      if (result.error) return json(res, 403, { error: result.error, ...state(actor.role, url.searchParams.get('conv')) });
      return json(res, 200, state(actor.role, url.searchParams.get('conv')));
    }

    if (url.pathname === '/api/reset' && req.method === 'POST') {
      const body = await readBody(req);
      const actor = actorFrom(body);
      if (actor.role !== 'admin') return json(res, 403, { error: 'Reset requires admin role.' });
      store.reset();
      return json(res, 200, state(actor.role));
    }

    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });

    // static
    let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
    filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    const abs = path.join(PUBLIC, filePath);
    if (!abs.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
    fs.readFile(abs, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (err) {
    console.error(err);
    json(res, 500, { error: err.message });
  }
}

const server = http.createServer(handler);
server.listen(PORT, () => {
  console.log(`Triage AI running at http://localhost:${PORT}`);
  console.log(`LLM narrative layer: ${llm.enabled() ? 'enabled' : 'disabled (deterministic engine)'}`);
});
