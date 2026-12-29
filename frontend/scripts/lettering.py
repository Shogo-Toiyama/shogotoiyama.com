"""Makes src/clouds/lettering.json: the words of the opening, as outlines, and the signature, as pen strokes.

    python -I scripts/lettering.py <signature.pdf> <Jost[wght].ttf>

Needs fonttools, skia-pathops, uharfbuzz, pypdf, numpy and opencv-python-headless, in a venv of their own.
The font is Jost (SIL Open Font License), from github.com/google/fonts/tree/main/ofl/jost.
The signature is a PDF whose strokes are ink annotations, which is how GoodNotes and others export them:
each holds the points the pen went through, in order, and beside them the outline as drawn.
"""
import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import uharfbuzz as hb
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps
from fontTools.varLib.instancer import instantiateVariableFont
from pypdf import PdfReader
from pypdf.generic import ContentStream

WORDS = [("Welcome", 400), ("to", 400), ("the world of", 500), ("SHOGO", 600)]


def words(path):
    out = {}
    for text, weight in WORDS:
        font = instantiateVariableFont(TTFont(path), {"wght": weight})
        removeOverlaps(font)
        data = io.BytesIO()
        font.save(data)
        em = font["head"].unitsPerEm
        shaper = hb.Font(hb.Face(data.getvalue()))
        buffer = hb.Buffer()
        buffer.add_str(text)
        buffer.guess_segment_properties()
        hb.shape(shaper, buffer, {"kern": True, "liga": False})
        glyphs = font.getGlyphSet()
        letters, x = [], 0
        for info, place in zip(buffer.glyph_infos, buffer.glyph_positions):
            pen = DecomposingRecordingPen(glyphs)
            glyphs[font.getGlyphName(info.codepoint)].draw(pen)
            commands = []
            for op, points in pen.value:
                if op == "qCurveTo":  # Split the implied points of TrueType curves.
                    for i, c in enumerate(points[:-1]):
                        end = points[-1] if i == len(points) - 2 else tuple((a + b) / 2 for a, b in zip(c, points[i + 1]))
                        commands.append(["Q", *c, *end])
                elif op in ("moveTo", "lineTo"):
                    commands.append([op[0].upper(), *points[0]])
                elif op == "curveTo":
                    commands.append(["C", *(v for p in points for v in p)])
            if commands:
                letters.append({"x": round((x + place.x_offset) / em, 4), "path": [[c[0], *(round(v / em, 4) for v in c[1:])] for c in commands]})
            x += place.x_advance
        out[text] = {"width": round(x / em, 4), "cap": round(font["OS/2"].sCapHeight / em, 4), "letters": letters}
    return out


SCALE = 24


def drawn(annotation, reader):
    """The stroke as it was drawn, filled in, and where a point of the page lies in it."""
    form = annotation["/AP"]["/N"].get_object()
    left, bottom, right, top = (float(v) for v in annotation["/Rect"])
    image = np.zeros((int((top - bottom + 4) * SCALE), int((right - left + 4) * SCALE)), np.uint8)
    path, at = [], None

    def fill():
        if len(path) > 2:
            cv2.fillPoly(image, [np.round((np.array(path) + 2) * SCALE).astype(np.int32)], 255)

    for operands, op in ContentStream(form, reader).operations:
        v = [float(o) for o in operands] if op in (b"m", b"l", b"c") else []
        if op == b"m":
            fill()
            path, at = [v], v
        elif op == b"l":
            path.append(v)
            at = v
        elif op == b"c":
            a, b, c, d = np.array(at), np.array(v[:2]), np.array(v[2:4]), np.array(v[4:])
            path.extend((a * (1 - t) ** 3 + 3 * b * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + d * t**3).tolist() for t in np.linspace(0.125, 1, 8))
            at = v[4:]
        elif op in (b"h", b"f", b"f*"):
            fill()
            path = [at] if op == b"h" and at else []
    return image, lambda p: np.round((p - [left, bottom] + 2) * SCALE).astype(int)


def signature(path):
    reader = PdfReader(path)
    strokes = []
    for annotation in (a.get_object() for a in reader.pages[0]["/Annots"]):
        if annotation["/Subtype"] != "/Ink":
            continue
        image, place = drawn(annotation, reader)
        inside = cv2.distanceTransform(image, cv2.DIST_L2, 5) / SCALE
        for ink in annotation["/InkList"]:
            raw = np.array([float(v) for v in ink]).reshape(-1, 2)
            raw = raw[np.r_[True, np.linalg.norm(np.diff(raw, axis=0), axis=1) > 1e-4]]
            gone = np.r_[0, np.cumsum(np.linalg.norm(np.diff(raw, axis=0), axis=1))]
            s = np.linspace(0, gone[-1], int(gone[-1] / 0.8) + 1)
            points = np.c_[np.interp(s, gone, raw[:, 0]), np.interp(s, gone, raw[:, 1])]
            at = place(points)
            radius = inside[at[:, 1].clip(0, image.shape[0] - 1), at[:, 0].clip(0, image.shape[1] - 1)]
            # Where the stroke crosses itself it seems thicker for a moment.
            wide = np.pad(radius, 5, mode="edge")
            radius = np.array([np.median(wide[i : i + 11]) for i in range(len(radius))])
            radius = np.convolve(np.pad(radius, 2, mode="edge"), np.ones(5) / 5, "valid").clip(0.35)
            # A hand slows down where the line bends: speed goes with the cube root of the radius of the bend.
            way = np.gradient(cv2.GaussianBlur(points.astype(np.float32), (1, 9), 0), axis=0)
            turn = np.abs(np.gradient(np.unwrap(np.arctan2(way[:, 1], way[:, 0])))) / 0.8
            pace = (turn + 0.012) ** (-1 / 3)
            time = np.r_[0, np.cumsum(0.8 / pace[1:])]
            strokes.append((points, radius, time))
    low = np.min([p.min(0) for p, _, _ in strokes], 0)
    high = np.max([p.max(0) for p, _, _ in strokes], 0)
    size = high[0] - low[0]
    total = sum(t[-1] for _, _, t in strokes)
    lift = total * 0.05  # The pen in the air between two strokes.
    whole = total + lift * (len(strokes) - 1)
    out, start = [], 0
    for points, radius, time in strokes:
        rows = np.c_[(points - low) / size, radius / size, (time + start) / whole]
        out.append([[round(float(v), 5) for v in row] for row in rows])
        start += time[-1] + lift
    return {"height": round(float((high[1] - low[1]) / size), 4), "strokes": out}


sign, font = sys.argv[1:3]
to = Path(__file__).parent.parent / "src/clouds/lettering.json"
made = {"words": words(font), "signature": signature(sign)}
to.write_text(json.dumps(made, separators=(",", ":"), ensure_ascii=False) + "\n")
print(to, to.stat().st_size, [len(s) for s in made["signature"]["strokes"]], {k: (v["width"], v["cap"]) for k, v in made["words"].items()})
