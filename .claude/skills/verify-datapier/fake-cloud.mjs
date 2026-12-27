// A stand-in for Supabase on this machine: enough of its addresses for DataPier to sign in, keep a workspace, and share.
// Workspaces run on the real access rules, from supabase/migrations, in a Postgres in memory (src/app/__fixtures__).
// Share links are checked on the app's side only. Realtime is in fake-realtime.mjs.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fakeRealtime } from './fake-realtime.mjs';
import { localDatabase } from '../../../src/app/__fixtures__/localDatabase.ts';

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const day = 24 * 3600;

export async function fakeCloud() {
  const local = await localDatabase();
  const providers = { github: true, google: false };
  const shares = new Map();
  const files = new Map();
  const requests = [];
  const people = new Map();
  /** `next`: who the sign-in window signs in. `down`: nothing answers. */
  const state = { full: false, next: 'owner', down: false, plainReturn: false };

  /** An account by its short name, made the first time. */
  async function account(name) {
    if (!people.has(name)) {
      const id = randomUUID(), email = `${name}@example.com`, full = name.replace(/^./, (x) => x.toUpperCase());
      const exp = Math.floor(Date.now() / 1000) + day;
      const user = { id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: { full_name: full, user_name: name }, created_at: new Date().toISOString() };
      const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', exp })}.${b64(name)}`;
      const who = { userId: id, name: full, email };
      await local.signUp(who);
      people.set(name, { who, session: { access_token, token_type: 'bearer', expires_in: day, expires_at: exp, refresh_token: name, user } });
    }
    return people.get(name);
  }
  /** Asks as this person, as the app would. */
  async function rpc(name, fn, args = {}) {
    const { data, error } = await local.client((await account(name)).who).rpc(fn, args);
    if (error) throw new Error(`${fn} for ${name}: ${error.message}`);
    return data;
  }
  /** Asks for a change as this person, and tells the app as Realtime would. */
  const act = async (name, fn, args) => { const data = await rpc(name, fn, { request_id: randomUUID(), acted_by: 'person', ...args }); told(fn); return data; };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const signed = [...people.values()].find((p) => req.headers.authorization === `Bearer ${p.session.access_token}`) ?? null;
    const user = signed?.who ?? null, owner = user?.userId;
    const entry = { method: req.method, path, user: user?.name ?? null, status: 0, sent: path.startsWith('/storage/') ? `${body.length} bytes` : body.toString() };
    const send = (status, data, headers = {}) => {
      entry.status = status;
      res.writeHead(status, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*', 'content-type': 'application/json', ...headers });
      res.end(data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    if (state.down) return req.socket.destroy();
    if (req.method === 'OPTIONS') return send(200);
    requests.push(entry);
    const json = () => JSON.parse(body.toString() || '{}');
    /** The file in an upload: the part sent as gzip, the type the real buckets insist on. */
    const uploaded = async () => {
      const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const file = [...form.values()].find((v) => typeof v !== 'string');
      return file?.type === 'application/gzip' ? file : void send(415, { message: `mime type ${file?.type} is not supported` });
    };

    if (path === '/auth/v1/settings') return send(200, { external: providers });
    if (path === '/auth/v1/authorize') {
      const back = new URL(url.searchParams.get('redirect_to'));
      if (state.plainReturn) back.search = '';
      back.searchParams.set('code', state.next);
      return send(302, undefined, { location: back.href });
    }
    if (path === '/auth/v1/token') {
      const { auth_code, code_verifier, refresh_token } = json();
      return (auth_code && code_verifier) || people.has(refresh_token) ? send(200, (await account(auth_code ?? refresh_token)).session) : send(400, { message: 'bad code' });
    }
    if (path === '/auth/v1/user') return user ? send(200, signed.session.user) : send(401, { message: 'no session' });
    if (path === '/auth/v1/logout') return send(204);

    if (path === '/rest/v1/rpc/open_share') {
      if (!user) return send(401, { message: 'permission denied for function open_share' });
      const s = shares.get(json().share);
      return send(200, s ? [{ title: s.title, file_name: s.file_name, doc: s.doc, path: `${s.owner}/${s.id}.csv.gz`, created_at: s.created_at }] : []);
    }
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.slice('/rest/v1/rpc/'.length);
      const { data, error } = await local.client(user).rpc(fn, json());
      if (!error) told(fn);
      if (!error) return data === null || data === undefined ? send(200, null) : send(200, data);
      return send(/^PT\d{3}$/.test(error.code) ? Number(error.code.slice(2)) : error.code === '42501' ? 403 : 400, error);
    }
    if (path === '/rest/v1/shares') {
      if (!user) return send(401, { message: 'permission denied for table shares' });
      if (req.method === 'GET') return send(200, [...shares.values()].filter((s) => s.owner === owner).map(({ doc, ...s }) => s));
      if (req.method === 'POST') { const s = json(); shares.set(s.id, { ...s, owner, created_at: new Date().toISOString() }); return send(201); }
      if (req.method === 'DELETE') { shares.delete(url.searchParams.get('id').replace('eq.', '')); return send(204); }
    }
    const [, bucket, name = ''] = path.match(/^\/storage\/v1\/object\/(?:authenticated\/)?(shares|snapshots)\/?(.*)$/) ?? [];
    if (bucket === 'snapshots') {
      const store = local.client(user).storage.from('snapshots');
      if (req.method === 'GET') { const { data } = await store.download(name); return data ? send(200, Buffer.from(await data.arrayBuffer()), { 'content-type': 'application/gzip' }) : send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' }); }
      if (req.method === 'POST') { const file = await uploaded(); if (!file) return; const { error } = await store.upload(name, file); return error ? send(400, { statusCode: '409', error: 'Duplicate', message: error.message }) : send(200, { Id: randomUUID(), Key: `snapshots/${name}` }); }
      if (req.method === 'DELETE') return send(200, (await store.remove(json().prefixes)).data);
    }
    if (bucket === 'shares') {
      if (req.method === 'GET') {
        const shared = [...shares.values()].some((s) => name === `${s.owner}/${s.id}.csv.gz`);
        return user && shared && files.has(name) ? send(200, files.get(name), { 'content-type': 'application/gzip' }) : send(400, { message: 'Object not found' });
      }
      if (!user || (state.full && req.method === 'POST')) return send(403, { message: 'new row violates row-level security policy' });
      if (req.method === 'POST') { const file = await uploaded(); if (!file) return; files.set(name, Buffer.from(await file.arrayBuffer())); return send(200, { Id: randomUUID(), Key: `shares/${name}` }); }
      if (req.method === 'DELETE') { for (const p of json().prefixes) files.delete(p); return send(200, []); }
    }
    return send(404, { message: `The stand-in has no ${req.method} ${path}` });
  });
  const realtime = fakeRealtime(server);
  /** What a write may have changed, of the tables the app listens to. */
  function told(fn) {
    if (/^(add_comment|mark_notifications)$/.test(fn)) realtime.changed('comments');
    if (/^(add_comment|mark_notifications|promote|publish_draft)/.test(fn)) realtime.changed('notifications');
  }
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://localhost:${server.address().port}`, providers, shares, files, snapshots: local.files, requests, state, account, rpc, act, realtime, db: local.db,
    /** In the page, before it loads: this person signed in earlier. */
    signedIn: async (name) => `localStorage.setItem('datapier.account', ${JSON.stringify(JSON.stringify((await account(name)).session))})`,
    close: () => { realtime.close(); server.closeAllConnections(); server.close(); void local.db.close(); },
  };
}
