// A stand-in for the sharing service, in memory: enough of Supabase's addresses for DataPier to sign in, share,
// open and delete. It checks the app's side only. The real access rules are in supabase/migrations.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const OWNER = '00000000-0000-4000-8000-00000000000a';

export async function fakeCloud() {
  const providers = { github: false, google: false };
  const shares = new Map();
  const files = new Map();
  const requests = [];
  const state = { full: false };
  const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: OWNER, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.${b64('x')}`;
  const person = { id: OWNER, aud: 'authenticated', role: 'authenticated', email: 'owner@example.com', app_metadata: {}, user_metadata: { user_name: 'owner' }, created_at: new Date().toISOString() };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const user = req.headers.authorization === `Bearer ${token}`;
    const entry = { method: req.method, path, user, status: 0 };
    const send = (status, data, headers = {}) => {
      entry.status = status;
      res.writeHead(status, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*', 'content-type': 'application/json', ...headers });
      res.end(data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    if (req.method === 'OPTIONS') return send(200);
    requests.push(entry);
    const json = () => JSON.parse(body.toString());

    if (path === '/auth/v1/settings') return send(200, { external: providers });
    if (path === '/auth/v1/authorize') {
      const back = new URL(url.searchParams.get('redirect_to'));
      back.searchParams.set('code', 'a-code');
      return send(302, undefined, { location: back.href });
    }
    if (path === '/auth/v1/token') return json().auth_code === 'a-code' && json().code_verifier
      ? send(200, { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: person })
      : send(400, { message: 'bad code' });
    if (path === '/auth/v1/logout') return send(204);

    if (path === '/rest/v1/rpc/open_share') {
      const s = shares.get(json().share);
      return send(200, s ? [{ title: s.title, file_name: s.file_name, doc: s.doc, path: `${OWNER}/${s.id}.csv.gz`, created_at: s.created_at }] : []);
    }
    if (path === '/rest/v1/shares') {
      if (!user) return send(401, { message: 'permission denied for table shares' });
      if (req.method === 'GET') return send(200, [...shares.values()].map(({ doc, ...s }) => s));
      if (req.method === 'POST') { const s = json(); shares.set(s.id, { ...s, created_at: new Date().toISOString() }); return send(201); }
      if (req.method === 'DELETE') { shares.delete(url.searchParams.get('id').replace('eq.', '')); return send(204); }
    }
    if (path.startsWith('/storage/v1/object/shares')) {
      const name = path.slice('/storage/v1/object/shares/'.length);
      if (req.method === 'GET') {
        const shared = [...shares.keys()].some((id) => name === `${OWNER}/${id}.csv.gz`);
        return shared && files.has(name) ? send(200, files.get(name), { 'content-type': 'application/gzip' }) : send(400, { message: 'Object not found' });
      }
      if (!user || (state.full && req.method === 'POST')) return send(403, { message: 'new row violates row-level security policy' });
      if (req.method === 'POST') {
        // A multipart form: the file is the part sent as gzip, the type the real bucket insists on.
        const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
        const file = [...form.values()].find((v) => typeof v !== 'string');
        if (file?.type !== 'application/gzip') return send(415, { message: `mime type ${file?.type} is not supported` });
        files.set(name, Buffer.from(await file.arrayBuffer()));
        return send(200, { Id: randomUUID(), Key: `shares/${name}` });
      }
      if (req.method === 'DELETE') { for (const p of json().prefixes) files.delete(p); return send(200, []); }
    }
    return send(404, { message: `The stand-in has no ${req.method} ${path}` });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://localhost:${server.address().port}`, providers, shares, files, requests, state, close: () => { server.closeAllConnections(); server.close(); } };
}
