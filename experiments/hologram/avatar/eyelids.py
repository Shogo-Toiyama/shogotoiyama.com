"""Fit the actual lid edges of the MakeHuman head to the two photographed eyes."""
import numpy as np
from scipy.interpolate import CubicSpline

from views import FOCAL, project

# The loop along the wet margin in base.obj. Start at the outer corner and
# follow the upper lid to the inner corner, then return along the lower lid.
RIM = np.array([6781, 6758, 6759, 6760, 6761, 6762, 6757, 6756, 6763, 6775, 6773, 6768, 6767, 6769,
                6764, 6765, 6766, 6782, 6771, 6772, 6774, 6776, 6777, 6778, 6770, 6783, 6779, 6780])


def arc(points):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    return d / d[-1]


def fit_lids(placed, faces, contours, pose):
    """Move only a few loops on either side of the lid. Keep eye centres and depth fixed."""
    quads = np.array([corners for corners, _ in faces])
    adjacent = [set() for _ in placed]
    for i, j in zip(quads.ravel(), np.roll(quads, 1, axis=1).ravel()):
        adjacent[i].add(j)
        adjacent[j].add(i)

    for rim, points in zip((RIM, RIM + 6596), contours):
        # The lip and its lining both obscure the eyeball. Moving the visible
        # edge alone leaves the old aperture behind it, especially at the nose.
        pairs = np.array([list(adjacent[i].difference(rim)) for i in rim])
        outer, inner = pairs[np.arange(len(rim))[:, None], np.argsort(-placed[pairs, 2], axis=1)].T
        front = project(placed[outer], pose)
        goal = project(points, pose)
        target = np.empty_like(front)
        for direction in (1, -1):
            part = np.arange(15) * direction
            curve = goal[np.arange(9) * direction]
            target[part] = CubicSpline(arc(curve), curve, bc_type='natural')(arc(front[part]))

        # Preserve the thickness of the edge, with a slight inset on the
        # lining. Projecting along the camera rays keeps the original depth.
        centre = goal.mean(0)
        motion = np.zeros_like(placed)
        for ids, scale in ((outer, [1.045, 1.12]), (rim, [1, 1]), (inner, [0.97, 0.97])):
            delta = centre + (target - centre) * scale - project(placed[ids], pose)
            motion[ids, :2] = delta * [1, -1] * (-(placed[ids, 2:] + pose[5]) / FOCAL)

        # Harmonic falloff along the mesh, so nearby but disconnected
        # surfaces (including the opposite lid) do not pull each other.
        fixed = set(np.concatenate([outer, rim, inner]))
        region = fixed.copy()
        for _ in range(5):
            region.update(set().union(*(adjacent[i] for i in region)))
        free = np.array(sorted(region - fixed))
        links = [(j, k) for j, i in enumerate(free) for k in adjacent[i]]
        rows, neighbours = np.array(links).T
        degree = np.bincount(rows)[:, None]
        for _ in range(40):
            total = np.zeros((len(free), 3))
            np.add.at(total, rows, motion[neighbours])
            motion[free] = total / degree
        placed += motion
