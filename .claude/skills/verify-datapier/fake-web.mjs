// A small website on this machine that holds data files for links to point at: `files` by path.
// Other sites may read all of them except /closed.csv, as on websites without CORS headers.
import { createServer } from 'node:http';

export async function fakeWeb(files) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const body = files[pathname];
    res.writeHead(body ? 200 : 404, pathname === '/closed.csv' ? {} : { 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
