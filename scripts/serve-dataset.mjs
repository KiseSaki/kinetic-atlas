import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.MEDIA_PORT || 4173);
const mimeTypes = {
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.png': 'image/png',
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  const relativePath = decodeURIComponent(url.pathname).replace(/^\/dataset\/?/, '');
  const requestedPath = path.resolve(root, 'dataset', relativePath);
  const datasetRoot = path.resolve(root, 'dataset');

  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Cache-Control', 'public, max-age=3600');

  if (!requestedPath.startsWith(datasetRoot) || !fs.existsSync(requestedPath) || fs.statSync(requestedPath).isDirectory()) {
    response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: '未找到媒体资源' }));
    return;
  }

  const extension = path.extname(requestedPath).toLowerCase();
  response.writeHead(200, { 'Content-Type': mimeTypes[extension] ?? 'application/octet-stream' });
  fs.createReadStream(requestedPath).pipe(response);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`动作媒体服务已启动：http://localhost:${port}/dataset/`);
});
