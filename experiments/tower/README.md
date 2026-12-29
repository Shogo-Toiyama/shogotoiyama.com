# Tower (prototype)

The world past the portal: one tower between an endless ground and a great cloud. It settles sizes,
the ride, how a floor opens and how detailed the tower is. What stands inside the floors, the
figure and the text are still stand-ins.

```sh
npm ci
npm run dev     # http://localhost:5340
```

## The world

- **Core**, at the bottom: half sunk in the ground, always open, under eight pillars. The library
  (latest posts), the introduction to the world and the message to visitors go here.
- **Project floors**: oldest at the bottom, newest at the top, in one unbroken tower that never
  turns. The five sides towards the front wear armour; the middle one carries the floor's sign in a
  round lock and opens onto the stage, the others are plain machinery. The three at the back are
  white frosted glass over a lab, the same on every floor, for the research and the stories behind
  the work. The deck goes round to it, and the glass parts along the middle, up and down.
- **The floor being built**, under the cloud, which holds the ideas and feeds the next floor.
- **Deck**: the lift. It carries the hologram (About Me), the map and the controls. Seen from the
  side it is the tower's emblem: flat on top, as deep as a whole floor at its root, thinning to the bow.

## How it works

- `src/dims.ts` derives every measure from the few in `DEFAULTS`. The sizes are settled and have no sliders;
  the URL still sets them (`?width=40`). The sliders are for looks still being judged, and write to the URL too.
- The pillars spread wider than the ring round the tower. Near the core the deck therefore folds
  its rear arms and slides forward along their curve (`deckSlide`, `armsFolded`).
- `src/doors.ts` is the doors. `T` holds the timing of the opening: the lock feints and turns, the
  clamps let go, the leaves part around the lock, then all the doors swing round the tower's axis and
  stack inside its flanks, edge-on to the deck. `clear` is the depth at which they miss the walls. Every pose is worked out
  from the seconds since the deck stopped, so closing is the same thing backwards.
- `src/smoke.ts` is the vapour, also a function of that time. Letting go of one of its sliders opens the doors again.
- `src/detail.ts` is what everything is made of: the metals, a drawn sheet of panel lines laid on
  every surface, `machinery` (a field of small works for any flat face) and lines of moving light.
  `Kit` sorts parts by metal and merges them, so detail costs few draw calls.
- `src/floors.ts` is the bands between floors, the ceiling and four kinds of stand-in stage.
- `src/lab.ts` is the back half: the dividing wall, servers, desks, robot arms and the glass. The glass
  draws the scene behind it a second time, so it is only drawn when it can be seen.
- `src/world.ts` is the ground, core, library and building floor.
- `src/air.ts` is the mist, what distance does to colours (`airPale`), space and the planet. It replaces three's fog, so every material works
  out for itself how much mist lies before the eye. A new `ShaderMaterial` has to call `throughAir` itself.
- `src/rays.ts` is the faint warm shafts coming out of the cloud. The light showing through its thin places is in
  `src/clouds.ts` (`WARM`, `lining`): it changes the colour there and darkens nothing, so there is no heavy shade.
- `src/clouds.ts` is the cloud: its shape and light are baked into a 3D texture when the tower is built, then
  walked through by rays at half resolution. What lies beyond the tower is drawn before it, the rest after.
  The noise comes from `../cloud-layout`. It is a white cloud, and `candy` lays pale colours over it,
  violet at the tower's tip to pink at the rim. Distance does not pale it, and it takes only half the mist;
  the beam goes up through it (`energy` kind 2 is where it dissolves).
- `src/lens.ts` smears the world while the deck moves (not the deck, and not when only the view turns),
  hardest in gusts: bands of noise that stand in the world and are passed. Then it finishes the picture: sun shafts, tones, dark corners, grain.

`src/body.ts` is walking: steps, jumps, falls, and what stops them. Nothing drawn is tested for that. A part that
should be solid adds an unseen box or round block to the `Solids` it is given, right where it is built; a new table or
wall needs its own. The tower is one block, but for the inside of the floor that is open (`Floors.spaces`).
On the deck the visitor's feet are measured from the deck, so it carries them. Calling the deck brings them back to it.
Flying passes through everything.

The deck has a height and an angle round the tower, each moved by a `Glide` in `src/main.ts`. It stays
on its side as it rides, except to the core and the floor being built, which only have a front.

The heart and the beam look like amber glass with the energy running inside, but no surface is see-through: the
shader works out where the eye's way meets an inner dome or tube and draws the stream there.

`energy` in `src/world.ts` draws the heart and the beam by when a spark passes each point, so the
stream can gather speed up the dome. `BEAM` is its speed, `HEART` the dome's at its rim and top.

Only what is on screen is drawn. Everything repeated up the tower is a `FloorMesh`, which hands the
graphics card just the floors `Floors.cull` picks. Shadows come from plain boxes (`shadowOnly`), not
from the detailed parts: a new part that should cast one needs its own. `warm` in `src/main.ts` draws
everything once at the start, so nothing stalls the first time it appears.

When the frame rate stays under 42 for a few seconds, `watch` in `src/main.ts` steps the picture down
(`QUALITY`). It never steps back up.

The ground takes no shadow map: `shadeAt` in `src/world.ts` works its shadows out from the tower's, the legs' and
the deck's shapes. Something new standing on the ground has to be added there.

`?haze=`, `?fade=`, `?wind=`, `?puff=` and `?tint=` set the mist, the paleness of distance, the wind, and the cloud's
puffiness and colour; 0 turns each off.

The vapour has sliders (`SLIDERS` in `src/main.ts`). The other looks are settled in `DEFAULTS` and only have URL names. All of them: `rays`, `coreBlur`, `coreSpeed`, `pipeBlur`,
`pipeSpeed`, and for the vapour `smoke`, `smokePush`, `smokeCurl`, `smokeSpread`, `smokeLast`, `smokeFray` (see `Settings`).
Once the user settles a value, put it in `DEFAULTS` and drop its slider.

`?stop=3` starts at a floor (0 is the core) and skips the arrival; `&side=back` starts at its lab. `?view=whole` starts at a view.
`?manual` stops the clock for tests, which then call `step(seconds)`.
