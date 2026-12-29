import { AmbientLight, BoxGeometry, DirectionalLight, EdgesGeometry, LineBasicMaterial, LineSegments, MathUtils, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Scene, WebGLRenderer } from 'three';

// Draws the object over the page. On the plane z = 0 one unit is one screen pixel.
export function createCubeView(canvas) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const colors = ['#e5707e', '#8e6fd8', '#e8c25a', '#e4efeb', '#6fa8e8', '#7ce2aa'];
  const geometry = new BoxGeometry();
  const cube = new Mesh(geometry, colors.map((color) => new MeshStandardMaterial({ color, roughness: 0.6 })));
  const edges = new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: '#ffffff' }));
  cube.add(edges);
  const light = new DirectionalLight('#ffffff', 2);
  light.position.set(-1, 2, 3);
  scene.add(cube, light, new AmbientLight('#ffffff', 1.4));
  let shown = '';
  return ({ position, quaternion, scale }, size, held) => {
    const now = `${innerWidth} ${innerHeight} ${devicePixelRatio}`;
    if (now !== shown) {
      shown = now;
      const distance = innerHeight * 1.2;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(innerWidth, innerHeight, false);
      Object.assign(camera, { fov: 2 * MathUtils.radToDeg(Math.atan(innerHeight / 2 / distance)),
        aspect: innerWidth / innerHeight, near: 10, far: distance * 4 });
      camera.position.z = distance;
      camera.updateProjectionMatrix();
    }
    cube.position.copy(position);
    cube.quaternion.copy(quaternion);
    cube.scale.setScalar(scale * size);
    edges.visible = held;
    renderer.render(scene, camera);
  };
}
