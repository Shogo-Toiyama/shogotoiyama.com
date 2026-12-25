# Flight through the clouds (prototype)

A WebGL scene built with Vite, TypeScript and Three.js. Towering clouds frame a gap lit by a
low sun; they keep slowly boiling and drifting. One input (click, tap, scroll, Space, Enter
or Arrow Down) flies the camera through the gap along a fixed path to the planet.

```sh
npm ci
npm run dev            # this machine only
npm run dev -- --host  # also reachable from a phone on the same network
```

## How it renders

- **Cloud forms**: 67 puffs are baked once at load into a 3D signed-distance texture
  (`src/volumes.ts`), so the shader reads the large forms with one fetch per sample.
  Rounded billows come from three octaves of tileable inverted Worley noise.
- **Motion**: the forms are sampled through a slow, bounded flow warp and each billow octave
  rises at its own speed (`src/shaders/cloud-field.glsl`). Clouds are a function of time only.
- **Light**: art-directed rather than physical. A line of light along the gap lights the
  inner faces of both towers, with forward scattering, multiple-scattering octaves and
  colour-dependent extinction for warm, translucent edges, plus a glowing mist in the gap.
- **Two quality modes** (`TIERS` in `src/main.ts`):
  - *rest*: full resolution, fine steps and all billow octaves; frames are accumulated over
    time, so the still view converges to a clean image.
  - *flight*: reduced resolution, coarse steps; temporal reprojection with neighbourhood
    clamping upsamples it, and a zoom blur along the flight carries the speed.
  Each mode adapts its own resolution scale to a frame-time target.
- **Post**: composite with the sky, planet and far sea at output resolution, quarter-res
  bloom, ACES tone mapping and dithering (`src/shaders/post.frag`).

## Test options

- `?tier=light` or `?tier=full` forces a tier (phones and tablets default to `light`).
- `?hud=0` hides the stats overlay; `h` toggles it, `r` returns to the start.
- `?progress=0.04` freezes the camera at that fraction of the path; add `&moving` to see
  flight quality there. `?time=20` freezes cloud time.
