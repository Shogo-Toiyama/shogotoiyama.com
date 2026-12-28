"""Shared by the steps that build the avatar. Space: metres, y up, the figure faces +z, its left is +x."""
from pathlib import Path
import json
import numpy as np

HERE = Path(__file__).parent
CACHE = HERE / 'cache'
PRIVATE = HERE.parent / 'private'
MH = CACHE / 'mh'


def load_base():
    """The MakeHuman base body (CC0) as a young man: vertices, uvs, and quads by group."""
    v, vt, groups, group = [], [], {}, None
    for line in open(MH / 'base.obj'):
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            v.append([float(x) for x in p[1:4]])
        elif p[0] == 'vt':
            vt.append([float(x) for x in p[1:3]])
        elif p[0] == 'g':
            group = p[1]
        elif p[0] == 'f':
            corners = [c.split('/') for c in p[1:]]
            groups.setdefault(group, []).append(([int(c[0]) - 1 for c in corners], [int(c[1]) - 1 for c in corners]))
    v = np.array(v)
    for name, amount in [('caucasian-male-young', 1 / 3), ('asian-male-young', 1 / 3), ('african-male-young', 1 / 3),
                         ('universal-male-young-averagemuscle-averageweight', 1)]:
        for line in open(MH / f'{name}.target'):
            if line.startswith('#') or not line.strip():
                continue
            i, *d = line.split()
            v[int(i)] += amount * np.array([float(x) for x in d])
    return v * 0.1, np.array(vt), groups


def load_rig():
    rig = json.load(open(MH / 'default.mhskel'))
    weights = json.load(open(MH / 'default_weights.mhw'))['weights']
    return rig, weights


def smoothstep(x, a, b):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def quads_to_tris(faces):
    """Faces as (vertex ids, uv ids); returns triangles of each."""
    tv, tt = [], []
    for ids, uvs in faces:
        for k in range(1, len(ids) - 1):
            tv.append([ids[0], ids[k], ids[k + 1]])
            tt.append([uvs[0], uvs[k], uvs[k + 1]])
    return np.array(tv), np.array(tt)


def split_uv(v, vt, tv, tt):
    """One vertex per (position, uv) pair, as GPUs want. Also returns which position each came from."""
    pairs, inverse = np.unique(np.stack([tv.ravel(), tt.ravel()], 1), axis=0, return_inverse=True)
    uv = vt[pairs[:, 1]].copy()
    uv[:, 1] = 1 - uv[:, 1]
    return v[pairs[:, 0]], uv, inverse.reshape(-1, 3), pairs[:, 0]


def smooth_normals(v, f, source=None):
    """Area-weighted normals, shared by vertices that sit on the same source point."""
    source = np.arange(len(v)) if source is None else source
    n = np.zeros((source.max() + 1, 3))
    face = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, source[f[:, k]], face)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return n[source]


def write_glb(path, parts, bones=None):
    """parts: dicts of name, v, f, n, uv, image (a jpeg/png path) or color, and joints, weights if
    there are bones. bones: list of (name, parent index or -1, world position)."""
    import struct
    blob, views, accessors, meshes, materials, images, textures, nodes = b'', [], [], [], [], [], [], []

    def view(data, target=None):
        nonlocal blob
        blob += b'\0' * (-len(blob) % 4)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), **({'target': target} if target else {})})
        blob += data
        return len(views) - 1

    def accessor(a, kind, dtype, target=None):
        a = np.ascontiguousarray(a, dtype)
        codes = {'<f4': 5126, '<u4': 5125, '<u2': 5123}
        entry = {'bufferView': view(a.tobytes(), target), 'componentType': codes[dtype], 'count': len(a) if kind != 'SCALAR' else a.size, 'type': kind}
        if kind == 'VEC3':
            entry |= {'min': a.min(0).tolist(), 'max': a.max(0).tolist()}
        accessors.append(entry)
        return len(accessors) - 1

    if bones:
        for name, parent, at in bones:
            origin = bones[parent][2] if parent >= 0 else np.zeros(3)
            nodes.append({'name': name, 'translation': (np.array(at) - origin).tolist()})
        for i, (_, parent, _) in enumerate(bones):
            if parent >= 0:
                nodes[parent].setdefault('children', []).append(i)
    roots = [i for i, b in enumerate(bones or []) if b[1] < 0]
    for part in parts:
        attributes = {'POSITION': accessor(part['v'], 'VEC3', '<f4', 34962), 'NORMAL': accessor(part['n'], 'VEC3', '<f4', 34962)}
        if 'uv' in part:
            attributes['TEXCOORD_0'] = accessor(part['uv'], 'VEC2', '<f4', 34962)
        if bones:
            attributes['JOINTS_0'] = accessor(part['joints'], 'VEC4', '<u2', 34962)
            attributes['WEIGHTS_0'] = accessor(part['weights'], 'VEC4', '<f4', 34962)
        pbr = {'metallicFactor': 0, 'roughnessFactor': part.get('roughness', 0.9)}
        if part.get('image'):
            data = Path(part['image']).read_bytes()
            images.append({'bufferView': view(data), 'mimeType': 'image/png' if str(part['image']).endswith('png') else 'image/jpeg'})
            textures.append({'source': len(images) - 1})
            pbr['baseColorTexture'] = {'index': len(textures) - 1}
        else:
            pbr['baseColorFactor'] = [*part.get('color', (0.7, 0.7, 0.7)), 1]
        materials.append({'name': part['name'], 'pbrMetallicRoughness': pbr, 'doubleSided': True})
        meshes.append({'name': part['name'], 'primitives': [{'attributes': attributes, 'indices': accessor(part['f'].ravel(), 'SCALAR', '<u4', 34963), 'material': len(materials) - 1}]})
        nodes.append({'name': part['name'], 'mesh': len(meshes) - 1, **({'skin': 0} if bones else {})})
        roots.append(len(nodes) - 1)
    doc = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': roots}], 'nodes': nodes, 'meshes': meshes, 'materials': materials}
    if bones:
        inverse = np.tile(np.eye(4), (len(bones), 1, 1))
        inverse[:, 3, :3] = [-np.array(b[2]) for b in bones]  # column-major
        doc['skins'] = [{'joints': list(range(len(bones))), 'inverseBindMatrices': accessor(inverse.reshape(-1, 16), 'MAT4', '<f4'), 'skeleton': 0}]
    if images:
        doc |= {'images': images, 'textures': textures}
    doc |= {'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    text = json.dumps(doc).encode()
    text += b' ' * (-len(text) % 4)
    blob += b'\0' * (-len(blob) % 4)
    Path(path).write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(blob)) + struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', len(blob), b'BIN\0') + blob)
