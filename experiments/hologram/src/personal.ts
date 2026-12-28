// Only the dev server has access to these local files. Keep the camera paired
// with the GLB it was calculated for, even after rebuilding the working model.
const versions = [
  { id: 'me', label: '自分（最新版）', url: '/private/avatar-work.glb', camera: '/private/photo-camera-work.json' },
  { id: 'original', label: '自分（原本）', url: '/private/avatar.glb', camera: '/private/photo-camera.json' },
];

export async function personalModels(select: HTMLSelectElement) {
  if (!import.meta.env.DEV) return [];
  const available = await Promise.all(versions.map(({ url }) =>
    fetch(url, { method: 'HEAD' }).then(r => r.ok && !r.headers.get('Content-Type')?.includes('html'), () => false)));
  const models = versions.filter((_, i) => available[i]);
  select.prepend(...models.map(({ label, id }) => new Option(label, id)));
  return models;
}
