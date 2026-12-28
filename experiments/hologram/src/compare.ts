import { AmbientLight, Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { holo, makeHologram } from './hologram-material';
import { personalModels } from './personal';

// Lays the avatar over the front photo, seen from where the photo was taken. Dev server only: the
// photo and the avatar are personal and never leave this machine.
interface PhotoCamera { photo: string; width: number; height: number; focal: number; position: [number, number, number] }

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [stage, mix, blink, look, status] = [get('stage'), get<HTMLInputElement>('mix'), get<HTMLButtonElement>('blink'), get<HTMLButtonElement>('look'), get('status')];
const CROP = { x: 230, y: 800, width: 1660, height: 2120 }; // of the photo, round the head

async function start() {
  const version = get<HTMLSelectElement>('version');
  const models = await personalModels(version);
  if (!models.length) throw new Error('先に avatar/build.py を実行してください');
  const params = new URLSearchParams(location.search);
  version.value = params.get('model') ?? '';
  if (!version.value) version.selectedIndex = 0;
  mix.value = params.get('mix') ?? mix.value;
  const shots: PhotoCamera[] = await Promise.all(models.map(async m => (await fetch(m.camera)).json()));
  const shot = shots[version.selectedIndex];
  const photo = new Image();
  photo.src = `/private/${shot.photo}`;
  photo.alt = '正面の写真';
  await photo.decode();

  const back = document.createElement('canvas');
  [back.width, back.height] = [CROP.width, CROP.height];
  back.getContext('2d')!.drawImage(photo, -CROP.x, -CROP.y);
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  stage.append(back, renderer.domElement);
  renderer.setSize(CROP.width, CROP.height, false);

  const views = await Promise.all(models.map(async (model, i) => {
    const { width, height, focal, position } = shots[i];
    const camera = new PerspectiveCamera((2 * Math.atan(height / 2 / focal) * 180) / Math.PI, width / height, 0.5, 20);
    camera.position.set(...position);
    camera.setViewOffset(width, height, CROP.x, CROP.y, CROP.width, CROP.height);
    const plain = new Scene();
    // The photo's own light: one lamp in the ceiling in front of him, and pale walls.
    const key = new DirectionalLight(0xffffff, 2.0);
    key.position.set(0, 3.6, 4);
    const avatar = (await new GLTFLoader().loadAsync(model.url)).scene;
    plain.add(avatar, key, new HemisphereLight(0xffffff, 0xc4b0a4, 1.45), new AmbientLight(0xffffff, 0.2));
    return { camera, avatar, plain, hologram: null as Scene | null };
  }));

  const draw = () => {
    const view = views[version.selectedIndex];
    const projected = look.getAttribute('aria-pressed') === 'true';
    if (projected && !view.hologram) {
      const model = clone(view.avatar);
      makeHologram(model);
      view.hologram = new Scene();
      view.hologram.background = new Color(0x0b0a14);
      view.hologram.add(model);
    }
    const share = blink.getAttribute('aria-pressed') === 'true' ? Number(Math.floor(performance.now() / 700) % 2) : mix.valueAsNumber;
    renderer.domElement.style.opacity = String(share);
    renderer.render(projected && view.hologram ? view.hologram : view.plain, view.camera);
  };
  const toggle = (button: HTMLButtonElement) => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  blink.addEventListener('click', () => {
    toggle(blink);
    mix.disabled = blink.getAttribute('aria-pressed') === 'true';
  });
  holo.reveal.value = 1;
  look.addEventListener('click', () => toggle(look));
  renderer.setAnimationLoop(draw);
  status.textContent = '';
}

start().catch((error: Error) => (status.textContent = error.message));
