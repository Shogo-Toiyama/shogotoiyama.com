# shogotoiyama.com

The site itself: a valley of clouds, a flight through the rift, and the tower beyond it, whose deck
carries the hologram. The studies it grew from are in `../experiments`, and their READMEs explain how
each part works. The code here is a copy that has gone its own way.

What is to change next is in [PLAN.md](PLAN.md).

```sh
npm ci
npm run avatar     # makes public/models/avatar.glb from the private model (only on the author's machine)
npm run dev        # http://localhost:5350
npm run typecheck
npm run build      # dist/, static files for any host
```

- `src/main.ts` runs the whole way on one canvas. The tower is built while the clouds are on screen,
  in pieces, and the white of the rift hides the change. A click before it is ready is remembered.
- `src/clouds/` is the way in (from `cloud-layout` and `cloud-world`).
  `title.ts` is the opening words and the signature. Their shapes are in `lettering.json`, made by
  `scripts/lettering.py`; the clouds are drawn in three layers so that they lie before and behind the words.
- `src/tower/` is the world past the rift. `createTower` in `index.ts` builds it.
  `arrival.ts` is the visitor's way in, second by second: the fall, the landing and getting up.
  `shards.ts` is the pieces of the rift that overtake them on the way down and become the hologram's stones.
- `src/hologram/` is About Me. The body stands on the deck only at the core,
  looks straight ahead and can be walked into (`lens.ts` draws what is seen from inside). Its stage and the eight
  stones in it (`dais.ts`, `stage.ts`) are always there and power the console. `idle.ts` works
  out how it stands, as body landmarks, so a motion saved by the tracker can take its place.
- `src/page.ts` is everything that is HTML: hints, the floor buttons, help, and what is seen while loading.
  The word there is set in the few letters of Jost (SIL Open Font License) embedded in `style.css`.

`public/models/avatar.glb` is **not in git**, because this repository is public. A build made without it
still works, with the crystals and their light but no body. A host that builds from git will not have it:
build here and upload `dist/`.

How often it draws: 30 times a second, and some 60 while the visitor turns their head (`looking` in
`tower/index.ts`), never more on faster screens. While loading, the tower times one picture (`gauge`) and starts coarser on a slow
computer. Set `site.every = true` in development to draw at every chance, for measuring.

In development `window.site.tower.test` has what tests need: `skip(floor, back)`, `step(seconds)`, `state()`,
and `at(seconds)`, which holds the fall at a moment.
