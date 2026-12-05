import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const repo = fileURLToPath(new URL('../..', import.meta.url));

async function findPort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  if (port === 5173) throw new Error('Choisir PJC_E2E_PORT hors du port 5173.');
  return port;
}

export async function createTestServer(root) {
  const port = Number(process.env.PJC_E2E_PORT ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || port === 5173) {
    throw new Error('PJC_E2E_PORT doit désigner un port autre que 5173 (0 : port libre).');
  }
  const server = await createServer({
    root: path.join(repo, 'src'),
    configFile: path.join(repo, 'vite.config.js'),
    cacheDir: path.join(root, 'vite-cache'),
    server: {
      host: '127.0.0.1', port: port || await findPort(), strictPort: true, hmr: false,
      fs: { allow: [repo, fs.realpathSync(path.join(repo, 'node_modules'))] },
    },
  });
  try {
    await server.listen();
    return { url: `http://127.0.0.1:${server.httpServer.address().port}/`, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}
