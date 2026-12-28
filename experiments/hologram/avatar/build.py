"""Build the working avatar. The original avatar.glb and photo-camera.json stay untouched."""
import json

import hair as hair_step
import head as head_step
from body import *
from fit import JAW
from trousers import trousers
from views import FOCAL

# The neck as the photos show it, in face space (m): height, half its width, front and back.
NECK = np.array([[-0.035, 0.0530, -0.040, -0.146], [-0.055, 0.0525, -0.040, -0.140], [-0.075, 0.0520, -0.040, -0.142],
                 [-0.095, 0.0525, -0.042, -0.149], [-0.112, 0.0555, -0.048, -0.158], [-0.135, 0.0640, -0.052, -0.168]])


def shape_neck(p, neck):
    """Lay the neck on the measured sections, height by height. neck: 1 where it is neck."""
    y = NECK[:, 0]
    inside = (neck > 0.95) & (np.abs(p[:, 0]) < 0.085)
    found = []
    for at in y:
        q = p[inside & (np.abs(p[:, 1] - at) < 0.010)]
        found.append([np.percentile(np.abs(q[:, 0]), 96), q[np.abs(q[:, 0]) < 0.03, 2].min()])
    side, back = (np.interp(-p[:, 1], -y, k) for k in np.array(found).T)
    wide, front, rear = (np.interp(-p[:, 1], -y, NECK[:, k]) for k in (1, 2, 3))
    # Which way each point lies from the middle of the base's own neck; the new one has it there too.
    deep = (-0.049 - back) / 2
    angle = np.arctan2(p[:, 0] / side, (p[:, 2] - back - deep) / deep)
    round_ = lambda t: np.sign(t) * np.abs(t) ** 0.94
    # The two long muscles from behind the ears to the collar bones, just visible, and the larynx between.
    lean = 0.95 - 4.0 * np.clip(p[:, 1] + 0.055, -0.09, 0.02)
    grow = 0.0022 * np.exp(-((np.abs(angle) - np.clip(lean - 0.55, 0.35, 1.2)) / 0.16) ** 2) * smoothstep(-p[:, 1], 0.07, 0.10)
    grow = grow + 0.0030 * np.exp(-(angle / 0.17) ** 2 - ((p[:, 1] + 0.112) / 0.010) ** 2)
    goal = np.stack([(wide + grow) * round_(np.sin(angle)), p[:, 1], (front + rear) / 2 + ((front - rear) / 2 + grow) * round_(np.cos(angle))], 1)
    share = neck * smoothstep(p[:, 1], -0.178, -0.135)
    return p + (goal - p) * share[:, None]


if __name__ == '__main__':
    k = float(np.load(CACHE / 'align.npz')['k'])
    base = Base(scan_arms(k))
    parts, warp, fit = head_step.build()
    # The base's own neck joint says where the head goes.
    neck = warp((base.joints['Neck'] - [0, BASE_FLOOR, 0])[None])[0]
    move = base.joints['Neck'] + HEAD_SHIFT - neck
    for name in ('Head', 'HeadTop_End'):
        base.joints[name] = base.joints[name] + HEAD_SHIFT
    print('head moved by', move.round(3))
    out = []
    hair = hair_step.build(fit)
    for part in [*parts, hair]:
        plain = part['v']
        part['v'] = head_step.portrait(part['v'], fit.views.pose['front']) + move
        if part['name'].startswith('eye'):
            part['v'] = head_step.settle_features(part['v'] - move, None, eyeball=True) + move
        if part['name'] == 'head':
            # The neck comes out of the body's own shoulders; jaw and chin stay where the photos have them.
            jaw = plain[:, 2] - np.interp(-plain[:, 1], -JAW[:, 1], JAW[:, 0])
            up = np.maximum(smoothstep(part['v'][:, 1], 1.45, 1.52), smoothstep(jaw, -0.012, 0.0) * smoothstep(plain[:, 1], -0.125, -0.105))[:, None]
            part['v'] = part['v'] * up + base.v[part['base']] * (1 - up)
            # Neck: behind the jaw and below the ears; at the back it starts under the hair.
            jaw = part['v'] - move
            jaw = jaw[:, 2] - np.interp(-jaw[:, 1], -JAW[:, 1], JAW[:, 0])
            neck = smoothstep(-jaw, 0.002, 0.016) * smoothstep(-part['v'][:, 1] + move[1], 0.012, 0.040)
            part['v'] = shape_neck(part['v'] - move, neck) + move
            # Settle the turn from the jaw into the neck. On places, not on texture corners.
            _, first, corner = np.unique(part['base'], return_index=True, return_inverse=True)
            n = neck[first]
            soft = smoothstep(n, 0.0, 0.15) * (1 - 0.75 * smoothstep(n, 0.8, 1.0)) * smoothstep(part['v'][first, 1] - move[1], -0.150, -0.120)
            link = neighbours(corner[part['f']], len(first))
            p = part['v'][first]
            for _ in range(12):
                p = p + 0.5 * soft[:, None] * (link @ p - p)
            part['v'] = p[corner]
            before = smooth_normals(part['v'], part['f'], corner)
            part['v'] = head_step.settle_features(head_step.raise_cheeks(part['v'] - move, before), before) + move
            # The shading is softened for the plain shape only, so the raised cheeks keep theirs.
            n = head_step.cheek_normals(plain, before) + smooth_normals(part['v'], part['f'], corner) - before
            part['n'] = n / np.linalg.norm(n, axis=1, keepdims=True)
            w = base.weights[part['base']]
        else:
            w = np.zeros((len(part['v']), len(NAMES)))
            w[:, NAMES.index('Head')] = 1
        out.append({**part, **pack(w)})
    coat = jacket(base, k)
    out += [coat, waistband(coat), *trimmings(base, coat, out[0]), trousers(base, lasts(base)), *shoes(base), hands(base, head_step.SKIN)]
    for part in out:
        print(f"{part['name']:12s} {len(part['v']):6d} vertices {len(part['f']):6d} triangles")
    model = PRIVATE / 'avatar-work.glb'
    write_glb(model, out, base.bones())
    # Where the front photo was taken from, for laying it over the model (compare.html).
    c = head_step.eye(fit.views.pose['front'])
    far = head_step.FAR
    camera = dict(photo=head_step.photo_file('front').name, width=2160, height=3840, focal=FOCAL * far / c[2], position=[c[0] + move[0], c[1] + move[1], far + move[2]])
    (PRIVATE / 'photo-camera-work.json').write_text(json.dumps(camera))
    print('written', model.name, round(model.stat().st_size / 1e6, 1), 'MB')
