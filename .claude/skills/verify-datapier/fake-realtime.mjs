// Enough of Supabase Realtime for the app to hear that something changed and to see who else is there: the Phoenix
// protocol (version 2, JSON arrays) over a WebSocket, written out so the skill needs no package. It applies no access
// rules: a message only tells the app to look again, and what it then reads goes through the real ones.
import { createHash, randomUUID } from 'node:crypto';

const frame = (text, opcode = 1) => {
  const body = Buffer.from(text), n = body.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  return Buffer.concat([head, body]);
};

/** Splits the bytes a browser sends into messages. Its frames are always masked. */
function reader(on) {
  let held = Buffer.alloc(0), parts = [];
  return (more) => {
    held = Buffer.concat([held, more]);
    while (held.length >= 2) {
      const fin = held[0] & 0x80, opcode = held[0] & 0x0f;
      let n = held[1] & 0x7f, at = 2;
      if (n === 126) { if (held.length < 4) return; n = held.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (held.length < 10) return; n = Number(held.readBigUInt64BE(2)); at = 10; }
      if (held.length < at + 4 + n) return;
      const mask = held.subarray(at, at + 4), body = Buffer.from(held.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      held = held.subarray(at + 4 + n);
      if (opcode >= 8) { on(opcode, body); continue; }
      parts.push(body);
      if (fin) { on(1, Buffer.concat(parts)); parts = []; }
    }
  };
}

export function fakeRealtime(server) {
  const joined = new Set(), sockets = new Set();
  /** People who are "there" without a browser: [which topics, what they track]. */
  const others = [];

  const state = (topic) => {
    const out = {};
    const add = (key, meta) => { (out[key] ??= { metas: [] }).metas.push({ phx_ref: randomUUID(), ...meta }); };
    for (const c of joined) if (c.topic === topic && c.tracked) add(c.key, c.tracked);
    for (const [fits, meta] of others) if (fits.test(topic)) add(meta.userId, meta);
    return out;
  };
  const say = (c, event, payload, ref = null) => c.socket.write(frame(JSON.stringify([ref === null ? null : c.joinRef, ref, c.topic, event, payload])));
  const sync = (topic) => { for (const c of joined) if (c.topic === topic && c.presence) say(c, 'presence_state', state(topic)); };

  server.on('upgrade', (req, socket) => {
    if (!req.url.startsWith('/realtime/v1/websocket')) return socket.destroy();
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    const mine = () => [...joined].filter((c) => c.socket === socket);
    const gone = () => { sockets.delete(socket); for (const c of mine()) { joined.delete(c); sync(c.topic); } };
    socket.on('close', gone);
    socket.on('error', () => socket.destroy());
    socket.on('data', reader((opcode, body) => {
      if (opcode === 8) return socket.end(frame('', 8));
      if (opcode === 9) return socket.write(frame(body, 10));
      if (opcode !== 1) return;
      const [joinRef, ref, topic, event, payload] = JSON.parse(body.toString());
      const reply = (response = {}) => socket.write(frame(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }])));
      let c = mine().find((x) => x.topic === topic);
      if (event === 'phx_join') {
        const { presence, postgres_changes = [] } = payload.config ?? {};
        if (c) joined.delete(c);
        c = { socket, topic, joinRef, key: presence?.key || randomUUID(), presence: !topic.startsWith('realtime:discussion:'), changes: postgres_changes.map((f, i) => ({ ...f, id: i + 1 })), tracked: null };
        joined.add(c);
        reply({ postgres_changes: c.changes });
        if (c.presence) say(c, 'presence_state', state(topic));
        return;
      }
      if (event === 'phx_leave') { if (c) { joined.delete(c); sync(c.topic); } return reply(); }
      if (event === 'presence' && c) { c.tracked = payload.event === 'track' ? payload.payload : null; reply(); return sync(topic); }
      if (event !== 'access_token') reply();
    }));
  });

  return {
    /** A row was written to this table: everyone who listens for it is told to look again. */
    changed(table) {
      for (const c of joined) for (const f of c.changes) {
        if (f.table !== table) continue;
        say(c, 'postgres_changes', { ids: [f.id], data: { type: 'INSERT', schema: 'public', table, commit_timestamp: new Date().toISOString(), record: {}, columns: [], errors: null } });
      }
    },
    /** Someone else with the workspace open, or viewing: on every topic that fits. */
    there(fits, meta) { others.push([fits, { away: false, ...meta }]); for (const c of joined) if (fits.test(c.topic)) sync(c.topic); },
    /** The topics someone is on now. */
    topics: () => [...joined].map((c) => c.topic),
    close: () => { for (const s of sockets) s.destroy(); },
  };
}
