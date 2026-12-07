"""Synthetic photos of a sheet of paper for the detector tests (PLAN2 §8).

Writes detect/*.jpg + detect/fixtures.json ({file, width, height, corners [[x,y]x4] TL-TR-BR-BL px,
difficulty}) and frame-perspective.png (the fake camera frame). Deterministic (seeded).
"""
import json
import math
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

A4 = math.sqrt(2)


def flat_paper(width, seed, crumpled=False, fill=False):
    rnd = random.Random(seed)
    height = int(width * A4)
    img = Image.new("RGB", (width, height), (242, 242, 238))
    d = ImageDraw.Draw(img)
    m = width // 10
    if fill:  # a light grey header box with white lettering (D36: print, not a shadow)
        d.rectangle([m // 2, m // 2, width - m // 2, m // 2 + width // 4], fill=(200, 200, 196))
        for row, (size, length) in enumerate([(width // 30, 0.55), (width // 30, 0.7), (width // 60, 0.6), (width // 60, 0.5)]):
            y0 = m + row * width // 18
            x = m
            while x < m + length * width:
                word = rnd.randint(width // 30, width // 8)
                d.rectangle([x, y0, x + word, y0 + size], fill=(250, 250, 248))
                x += word + width // 40
        y = m // 2 + width // 4 + width // 20
    else:
        d.rectangle([m, m, m + width // 2, m + width // 22], fill=(35, 35, 40))  # heading
        y = m + width // 8
    while y < height - m:
        x = m
        if rnd.random() < 0.12:  # paragraph break
            y += width // 25
            continue
        while x < width - m:
            word = rnd.randint(width // 40, width // 10)
            d.rectangle([x, y, min(x + word, width - m), y + width // 90], fill=(60, 60, 66))
            x += word + width // 60
        y += width // 28
    if crumpled:
        arr = np.asarray(img).astype(np.float32)
        r = np.random.default_rng(seed)
        low = r.normal(0, 1, (8, 6)).astype(np.float32)
        low = np.asarray(Image.fromarray(low).resize((width, height), Image.BICUBIC))
        arr *= (1 + 0.09 * low)[..., None]
        img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
        d = ImageDraw.Draw(img)
        for _ in range(7):  # folds
            x0, y0, x1, y1 = (rnd.randint(0, width), 0, rnd.randint(0, width), height) if rnd.random() < 0.5 else (0, rnd.randint(0, height), width, rnd.randint(0, height))
            d.line([(x0, y0), (x1, y1)], fill=(200, 200, 196), width=3)
    return img


def background(w, h, kind, seed):
    r = np.random.default_rng(seed)
    if kind == "wood":
        base = np.array([72, 50, 32], np.float32)
        rows = np.cumsum(r.normal(0, 1.2, h)).astype(np.float32)
        rows = (rows - rows.mean()) / (rows.std() + 1e-6) * 12
        arr = np.tile(base, (h, w, 1)) + rows[:, None, None]
        arr += r.normal(0, 6, (h, w, 1))
    elif kind == "grey":
        arr = np.full((h, w, 3), 118, np.float32) + r.normal(0, 7, (h, w, 1))
    elif kind == "cloth":
        arr = np.tile(np.array([42, 52, 74], np.float32), (h, w, 1)) + r.normal(0, 9, (h, w, 3))
    elif kind == "light":
        arr = np.tile(np.array([214, 210, 202], np.float32), (h, w, 1)) + r.normal(0, 5, (h, w, 1))
    else:
        raise ValueError(kind)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def paper_quad(w, h, *, size, angle, tilt, shift=(0, 0)):
    """A4 portrait sheet `size` x the image height, rotated, top edge narrower by `tilt`."""
    ph = size * min(w, h) if h < w else size * h * 0.75
    pw = ph / A4
    t = tilt * pw / 2
    pts = [(-pw / 2 + t, -ph / 2), (pw / 2 - t, -ph / 2), (pw / 2, ph / 2), (-pw / 2, ph / 2)]
    a = math.radians(angle)
    cx, cy = w / 2 + shift[0], h / 2 + shift[1]
    return [(cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a)) for x, y in pts]


def homography(src, dst):
    """3x3 H with dst ~ H * src."""
    rows = []
    for (x, y), (u, v) in zip(src, dst):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    _, _, vt = np.linalg.svd(np.array(rows, np.float64))
    return (vt[-1] / vt[-1, -1]).reshape(3, 3)


def place(photo, sheet, quad):
    sw, sh = sheet.size
    # PIL wants the mapping output (photo) -> input (sheet).
    hm = homography(quad, [(0, 0), (sw, 0), (sw, sh), (0, sh)])
    coeffs = (hm.flatten() / hm[2, 2])[:8]
    warped = sheet.transform(photo.size, Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    mask = Image.new("L", sheet.size, 255).transform(photo.size, Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    photo.paste(warped, (0, 0), mask)


def shadow(photo, seed):
    w, h = photo.size
    arr = np.asarray(photo).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w]
    edge = (xx * 0.8 + yy * 0.6) - (w * 0.55)
    factor = 1 - 0.55 / (1 + np.exp(-edge / 25))  # soft-edged diagonal shadow
    arr *= factor[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def corner_shadow(photo, quad):
    """A faint soft shadow entering the sheet at its bottom-left corner (a hand / the phone)."""
    w, h = photo.size
    arr = np.asarray(photo).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w]
    bl = quad[3]
    dist = np.hypot(xx - bl[0], yy - bl[1]) / w
    factor = 1 - 0.14 / (1 + np.exp((dist - 0.35) / 0.06))
    arr *= factor[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def camera(photo, seed):
    r = np.random.default_rng(seed)
    photo = photo.filter(ImageFilter.GaussianBlur(0.8))
    arr = np.asarray(photo).astype(np.float32) + r.normal(0, 3, (photo.size[1], photo.size[0], 1))
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


CASES = [
    # name, w, h, background, difficulty, quad args, extras
    ("easy-wood-landscape", 1600, 1200, "wood", "easy", dict(size=0.8, angle=5, tilt=0.08), {}),
    ("easy-grey-portrait", 1200, 1600, "grey", "easy", dict(size=0.85, angle=-12, tilt=0.10), {}),
    ("easy-cloth-landscape", 1600, 1200, "cloth", "easy", dict(size=0.75, angle=20, tilt=0.05), {}),
    ("easy-wood-portrait", 1200, 1600, "wood", "easy", dict(size=0.9, angle=0, tilt=0.15), {}),
    ("easy-grey-small-rotated", 1600, 1200, "grey", "easy", dict(size=0.62, angle=-25, tilt=0.06, shift=(80, 20)), {}),
    ("easy-cloth-portrait", 1200, 1600, "cloth", "easy", dict(size=0.8, angle=8, tilt=0.12, shift=(-40, 30)), {}),
    ("hard-light-desk", 1600, 1200, "light", "hard", dict(size=0.8, angle=7, tilt=0.08), {}),
    ("hard-shadow", 1200, 1600, "grey", "hard", dict(size=0.85, angle=-6, tilt=0.1), {"shadow": True}),
    ("hard-corner-outside", 1600, 1200, "wood", "hard", dict(size=0.95, angle=14, tilt=0.06, shift=(360, -120)), {}),
    ("hard-crumpled", 1200, 1600, "grey", "hard", dict(size=0.8, angle=10, tilt=0.1), {"crumpled": True}),
    ("hard-header-box", 1200, 1600, "cloth", "hard", dict(size=0.8, angle=-4, tilt=0.08), {"fill": True}),
    ("hard-faint-shadow", 1200, 1600, "cloth", "hard", dict(size=0.8, angle=3, tilt=0.08), {"corner_shadow": True}),
]


def main():
    meta = []
    for i, (name, w, h, bg, difficulty, qargs, extra) in enumerate(CASES):
        photo = background(w, h, bg, seed=100 + i)
        quad = paper_quad(w, h, **qargs)
        place(photo, flat_paper(900, seed=200 + i, crumpled=extra.get("crumpled", False), fill=extra.get("fill", False)), quad)
        if extra.get("shadow"):
            photo = shadow(photo, seed=i)
        if extra.get("corner_shadow"):
            photo = corner_shadow(photo, quad)
        photo = camera(photo, seed=300 + i)
        photo.save(f"detect/{name}.jpg", quality=82, optimize=True)
        meta.append({"file": f"{name}.jpg", "width": w, "height": h, "difficulty": difficulty,
                     "corners": [[round(x, 1), round(y, 1)] for x, y in quad]})
    with open("detect/fixtures.json", "w") as f:
        json.dump(meta, f, indent=1)
        f.write("\n")

    # Fake camera frame: a portrait A4 sheet in mild perspective on a desk.
    frame = background(1280, 720, "wood", seed=7)
    place(frame, flat_paper(700, seed=8), paper_quad(1280, 720, size=0.82, angle=4, tilt=0.07))
    camera(frame, seed=9).save("frame-perspective.png")


main()
