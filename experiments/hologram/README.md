# Hologram (prototype)

About Me, as the first thing seen past the portal: a person projected from the rift's eight
crystals, who idles, looks at the cursor and acts when clicked. A button or the wheel closes in on the face. Two pages share one body code.

```sh
npm ci
npm run setup   # fetches the pose model and two placeholder characters into public/ (not in git)
npm run dev     # http://localhost:5330
```

- **`/` hologram**: actions, arrival, look controls. Drop any GLB with Mixamo bone names on it.
  A model without an idle borrows idle, nod, head shake and walk from the mannequin.
- **`/tracker.html` tracker**: a video in, a motion out. *Save* writes `motions/<name>.json`
  (dev server only), and the hologram page then lists it. A motion named `待機` or `idle`
  becomes the idle. The video itself is never stored or sent.

## How it works

- `src/motion.ts` cleans the 33 MediaPipe landmarks. Across and up come from the picture, depth
  from the model's metric estimate, which is the weak part.
- `src/retarget.ts` keeps motions as landmarks and solves them onto whatever skeleton is loaded.
  Feet are stood on the floor, so jumps are lost. Fingers only get a relaxed curl.
- `src/hologram-material.ts` is the look; it reads only colour and texture from the model.
- `src/avatar.ts` plays the moves. `slouch` leans the neck forward over any of them (0.5 by default).
- `src/stage.ts` is the pedestal, reusing the crystals of `../cloud-layout`. Its sky is a stand-in.

## The avatar

`avatar/` builds the working model `private/avatar-work.glb` from five face photos and a Polycam scan. It needs Python 3.13 in
`.venv` with numpy, scipy, opencv-python, mediapipe, trimesh, embreex, rtree, pillow.

```sh
cd avatar
../.venv/bin/python measure.py   # landmarks of three photos, solved into 3D
../.venv/bin/python views.py     # all five photos as cameras; what is hair, face, neck in each
../.venv/bin/python build.py     # head, hair, clothes, skeleton: about 15 s, 20 s more if the trousers changed
```

Keep `private/avatar.glb` and `private/photo-camera.json` as the original pair. All further edits
use `avatar-work.glb` and `photo-camera-work.json` in the same folder. Both pages default to the
working model. Select 自分（原本） to compare, or open `/compare.html?model=original&mix=1`.

- `fit.py` bends the MakeHuman base head (CC0) until its outline lies on the photos' outlines.
  Where the photos disagree the front one wins. `eyelids.py` fits the lid margins to each eye
  before `head.py` paints the skin and eyes.
- The skin is painted in one even tone (`SKIN_LAB`, measured on the lit parts of the photos), so no
  stubble, spots or shadows. Only features come from photos: brows, lids, lashes and eyes from
  `private/references/05-styled-hair-outdoors.png`, whose light is even, laid over the front photo by
  landmarks; the grain of the lips from the front one. Keep faint lines there: the crease of the lid,
  the corners and the roll below the lashes are what make the eyes his.
- `flatten_sockets` brings the eye sockets out to the depth of the scan. The base head's are deeper.
- `raise_cheeks` lifts the soft part of the cheeks beside the mouth (`CHEEK`), which the fit leaves flat.
- `settle_features` sets the eyes a little apart, rounds the wings of the nose and shortens the lip under it.
  `OPEN` opens the lids a touch. The
  photos were taken from close by, where the eyes turn inwards; `build` turns them back out.
- `hair.py` takes the hair's volume from the outlines and its flow from the strands in the photos.
- `body.py` smooths and recolours the scan's jacket. The shoes are low beige trainers with a suede toe, three brown stripes and a gum
  sole, no logo; the trousers hang over plainer shapes (`lasts`), so changing `shoes` leaves the hem alone. Cuffs and collar are made up, the hands are
  the base body's. `build.py` gives the neck the sections measured from the photos (`NECK`).
- `trousers.py` cuts loose straight denim with worn-in creases (`CREASES`), hangs it on the legs and shoes
  in a small cloth simulation, and paints seams, pockets and fading on the pattern. The result is
  kept in `avatar/cache/trousers.npz` until the cut, the body or the shoes change. How the hem falls
  depends on `SLACK`, `RUB` and `SEED`: try a few and pick one.
- The head is widened a little towards the viewer (`portrait`), so that from across the room it looks
  as it does in the close-up photo. `FAR` (1.2 m) says how much; more made the head too narrow at the ears.
- **`/compare.html`** (dev server only) lays the front photo over the model, from the photo's own camera.

Two inputs in `avatar/cache/` came from one-off renders and are not remade by these steps:
`base-head.jpg` and `align.npz`. The scripts that made them are kept in `avatar/cache/once/`.
Polycam asks for a credit where a model made with it is shown in public.

## Personal files

Photos, scans and source videos go in `private/`. It, `motions/` and `public/` are git-ignored.
