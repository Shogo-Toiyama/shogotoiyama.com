// Makes public/models/avatar.glb, the version of the hologram's body that visitors download,
// from the working model in experiments/hologram/private. Neither file is in git.
//
// Draco and not meshopt: meshopt rewrites the skeleton's bind matrices, and the retargeter reads
// the body's proportions from those.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const from = process.argv[2] ?? `${root}../experiments/hologram/private/avatar-work.glb`;
const to = `${root}public/models/avatar.glb`;
const run = (...args) => execFileSync(`${root}node_modules/.bin/gltf-transform`, args, { stdio: ['ignore', 'ignore', 'inherit'] });

await mkdir(`${root}public/models`, { recursive: true });
const scratch = await mkdtemp(`${tmpdir()}/avatar-`);
try {
  run('webp', from, `${scratch}/a.glb`, '--quality', '90');
  run('draco', `${scratch}/a.glb`, to, '--quantize-position', '15', '--quantize-normal', '12', '--quantize-texcoord', '14');
} finally {
  await rm(scratch, { recursive: true });
}
const mb = async (file) => `${((await stat(file)).size / 1e6).toFixed(1)} MB`;
console.log(`${await mb(from)} -> ${await mb(to)}`);
