import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const MOTIONS = fileURLToPath(new URL('./motions/', import.meta.url));
const NAME = /^[\p{L}\p{N}_-]{1,40}$/u;

/** The tracker saves motions through /__motions/<name>; the hologram lists and plays them. */
function motionStore(): Plugin {
  return {
    name: 'motion-store',
    configureServer(server) {
      server.middlewares.use('/__motions', async (request, response) => {
        try {
          const name = decodeURIComponent((request.url ?? '/').slice(1).split('?')[0]);
          response.setHeader('Content-Type', 'application/json');
          if (request.method === 'GET' && !name) {
            const files = await readdir(MOTIONS).catch(() => [] as string[]);
            const names = files.filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5).normalize('NFC'));
            response.end(JSON.stringify(names));
            return;
          }
          if (!NAME.test(name)) throw new Error('bad name');
          if (request.method === 'GET') {
            response.end(await readFile(`${MOTIONS}${name}.json`, 'utf8'));
            return;
          }
          if (request.method === 'POST') {
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(chunk);
            const motion = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!Array.isArray(motion.frames) || typeof motion.fps !== 'number') throw new Error('not a motion');
            await mkdir(MOTIONS, { recursive: true });
            await writeFile(`${MOTIONS}${name}.json`, JSON.stringify(motion));
            response.end('"saved"');
            return;
          }
          response.statusCode = 405;
          response.end();
        } catch (error) {
          response.statusCode = 400;
          response.end(JSON.stringify(String(error)));
        }
      });
    },
  };
}

export default defineConfig({
  server: { port: 5330, fs: { allow: ['..'] } },
  plugins: [motionStore()],
  build: { target: 'es2022', rollupOptions: { input: { hologram: 'index.html', tracker: 'tracker.html' } } },
});
