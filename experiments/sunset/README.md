# Planet above the clouds

A fixed-camera WebGL scene built with Vite, TypeScript, and Three.js.
The fragment shader draws a star field, a planet, and rounded volumetric clouds backlit by warm light.

```sh
npm ci
npm run dev
```

- `/?quality=low` lowers the render pixel budget and cloud sample count.
- `/?benchmark` renders continuously and prints frame intervals after warm-up.
  Combine it with `quality=low` to compare presets in the same browser and viewport.
  The benchmark reports animation frame intervals, including display pacing.

Production portfolio code belongs in `frontend/` and server code in `backend/`.
Standalone studies, including future hand-tracking prototypes, live in `experiments/`.
