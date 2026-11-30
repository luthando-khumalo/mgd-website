"""
Generates the site's survey-style drawings:
  public/img/drawings/terrain-hero.svg      contour map for the home hero
  views/partials/hero-road.ejs              road alignment overlay (inline, animated)
  public/img/drawings/plan-{1..6}.svg       project plan thumbnails

Terrain is synthetic (seeded noise), drawn in the manner of a 1:5000 survey
sheet: thin contours with every fifth contour heavier.

Run: python3 tools/drawings/build_drawings.py
"""
import os, math
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
IMG = os.path.join(ROOT, 'public', 'img', 'drawings')
PARTIALS = os.path.join(ROOT, 'views', 'partials')
os.makedirs(IMG, exist_ok=True)
os.makedirs(PARTIALS, exist_ok=True)

CONTOUR = '#C5D0C3'
CONTOUR_INDEX = '#A9B8A7'
GREEN = '#12780C'
INK = '#23292B'


def terrain(w, h, seed, hills=7, scale=1.0):
    rng = np.random.default_rng(seed)
    ys, xs = np.mgrid[0:h, 0:w].astype(float)
    z = np.zeros((h, w))
    for _ in range(hills):
        cx, cy = rng.uniform(-0.1, 1.1) * w, rng.uniform(-0.1, 1.1) * h
        sx, sy = rng.uniform(0.12, 0.35) * w * scale, rng.uniform(0.12, 0.35) * h * scale
        amp = rng.uniform(0.5, 1.3) * rng.choice([1, 1, 1, -0.6])
        z += amp * np.exp(-(((xs - cx) / sx) ** 2 + ((ys - cy) / sy) ** 2))
    # gentle multi-octave ripple so contours wander like real ground
    for octave in range(3):
        f = (octave + 1) * 2.2
        ph = rng.uniform(0, 2 * np.pi, 4)
        z += 0.06 / (octave + 1) * (np.sin(xs / w * f * np.pi + ph[0]) * np.cos(ys / h * f * 1.3 * np.pi + ph[1])
                                    + np.sin((xs + ys) / (w + h) * f * 2 * np.pi + ph[2]))
    return z


def rdp(points, eps):
    """Ramer-Douglas-Peucker line simplification."""
    if len(points) < 3:
        return points
    a, b = points[0], points[-1]
    ab = b - a
    n = np.hypot(*ab)
    if n == 0:
        dists = np.hypot(*(points - a).T)
    else:
        rel = points - a
        dists = np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0]) / n
    i = int(np.argmax(dists))
    if dists[i] > eps:
        left = rdp(points[:i + 1], eps)
        right = rdp(points[i:], eps)
        return np.vstack([left[:-1], right])
    return np.vstack([a, b])


def contour_paths(z, levels, eps=1.1):
    fig = plt.figure()
    cs = plt.contour(z, levels=levels)
    out = []
    for i, segs in enumerate(cs.allsegs):
        for seg in segs:
            if len(seg) < 6:
                continue
            seg = rdp(np.asarray(seg), eps)
            if len(seg) < 3:
                continue
            # relative coordinates keep the file small
            pts = np.round(seg).astype(int)
            d = f'M{pts[0][0]} {pts[0][1]}l' + ' '.join(f'{dx} {dy}' for dx, dy in np.diff(pts, axis=0) if dx or dy)
            out.append((i, d))
    plt.close(fig)
    return out


def terrain_svg(w, h, seed, n_levels=22, hills=7, bg=None, index_every=5):
    z = terrain(w, h, seed, hills)
    levels = np.linspace(z.min(), z.max(), n_levels + 2)[1:-1]
    paths = contour_paths(z, levels)
    thin = ''.join(d for i, d in paths if i % index_every)
    heavy = ''.join(d for i, d in paths if i % index_every == 0)
    bgr = f'<rect width="{w}" height="{h}" fill="{bg}"/>' if bg else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice">{bgr}'
            f'<path d="{thin}" fill="none" stroke="{CONTOUR}" stroke-width="1" vector-effect="non-scaling-stroke"/>'
            f'<path d="{heavy}" fill="none" stroke="{CONTOUR_INDEX}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>\n'), z


def catmull_rom(points, samples=40):
    pts = [points[0]] + points + [points[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = map(np.array, pts[i - 1:i + 3])
        for t in np.linspace(0, 1, samples, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(np.array(points[-1]))
    return np.array(out)


def to_bezier_d(points):
    """Catmull-Rom through points -> cubic Bezier path string."""
    pts = [points[0]] + points + [points[-1]]
    d = f'M{points[0][0]:.1f} {points[0][1]:.1f}'
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = map(np.array, pts[i - 1:i + 3])
        c1 = p1 + (p2 - p0) / 6
        c2 = p2 - (p3 - p1) / 6
        d += f'C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f}'
    return d


def chainage(points, every, label_every, start_km=0.0, metres_per_unit=1.0, side=1, tick=30):
    """Perpendicular ticks + labels along the alignment."""
    curve = catmull_rom(points, 60)
    seg = np.linalg.norm(np.diff(curve, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    marks = []
    s = every
    n = 1
    while s < cum[-1] - every * 0.5:
        i = np.searchsorted(cum, s)
        p = curve[i]
        tvec = curve[min(i + 1, len(curve) - 1)] - curve[max(i - 1, 0)]
        tvec = tvec / np.linalg.norm(tvec)
        nvec = np.array([-tvec[1], tvec[0]]) * side
        a = p + nvec * tick * 0.55
        b = p + nvec * tick * 1.0
        label = None
        if n % label_every == 0:
            m = s * metres_per_unit + start_km * 1000
            label = (p + nvec * (tick * 1.0 + 16), f'{int(m // 1000)}+{int(m % 1000):03d}', math.degrees(math.atan2(tvec[1], tvec[0])))
        marks.append((a, b, label))
        s += every
        n += 1
    return marks


def road_group(points, width, centre=True, edge=GREEN, ticks=None, cls='', label_attrs=''):
    d = to_bezier_d(points)
    parts = [
        f'<path class="road-bed" d="{d}" fill="none" stroke="#FFFFFF" stroke-width="{width + 14}" stroke-linecap="butt"/>',
        f'<path class="road-edge" d="{d}" fill="none" stroke="{edge}" stroke-width="{width}" stroke-linecap="butt"/>',
        f'<path class="road-surface" d="{d}" fill="none" stroke="#FFFFFF" stroke-width="{width - 7}" stroke-linecap="butt"/>',
    ]
    if centre:
        parts.append(f'<path class="road-centre" d="{d}" fill="none" stroke="{INK}" stroke-width="1.4" stroke-dasharray="14 12"/>')
    if ticks:
        tk, lb = [], []
        for a, b, label in ticks:
            tk.append(f'M{a[0]:.1f} {a[1]:.1f}L{b[0]:.1f} {b[1]:.1f}')
            if label:
                (lx, ly), text, ang = label
                if ang > 90 or ang < -90:
                    ang += 180
                lb.append(f'<text x="{lx:.1f}" y="{ly:.1f}" transform="rotate({ang:.1f} {lx:.1f} {ly:.1f})">{text}</text>')
        parts.append(f'<path class="road-ticks" d="{"".join(tk)}" fill="none" stroke="{INK}" stroke-width="1.4"/>')
        parts.append(f'<g class="road-labels"{label_attrs}>{"".join(lb)}</g>')
    return f'<g class="{cls}">' + ''.join(parts) + '</g>'


def north_arrow(x, y, s=1.0):
    return (f'<g transform="translate({x} {y}) scale({s})" fill="{INK}">'
            f'<path d="M0 -26 L9 10 L0 4 L-9 10 Z" fill="none" stroke="{INK}" stroke-width="1.6" stroke-linejoin="round"/>'
            f'<path d="M0 -26 L0 4 L-9 10 Z"/>'
            f'<text x="0" y="28" text-anchor="middle" font-family="Barlow, Arial, sans-serif" font-size="13" font-weight="600">N</text></g>')


def scale_bar(x, y, w=120):
    q = w / 4
    segs = ''.join(f'<rect x="{x + i * q:.1f}" y="{y}" width="{q:.1f}" height="5" fill="{INK if i % 2 == 0 else "#fff"}" stroke="{INK}" stroke-width="1"/>' for i in range(4))
    return (f'<g font-family="Barlow, Arial, sans-serif" font-size="11" fill="{INK}">{segs}'
            f'<text x="{x}" y="{y + 19}">0</text><text x="{x + w}" y="{y + 19}" text-anchor="end">200 m</text></g>')


# ---------------------------------------------------------------------------
# Home hero
# ---------------------------------------------------------------------------
W, H = 1600, 900
svg, z = terrain_svg(W, H, seed=11, n_levels=26, hills=9)
open(os.path.join(IMG, 'terrain-hero.svg'), 'w').write(svg)

road_pts = [(700, 980), (800, 820), (930, 670), (1090, 555), (1270, 455), (1440, 375), (1680, 320)]
ticks = chainage(road_pts, every=80, label_every=2, metres_per_unit=250 / 80, side=-1, tick=44)
hero_overlay = (
    f'<svg class="hero-road" viewBox="0 0 {W} {H}" preserveAspectRatio="xMinYMid slice" aria-hidden="true" focusable="false">'
    + road_group(road_pts, 40, ticks=ticks, cls='alignment')
    + f'<g class="hero-sheet">{north_arrow(1350, 118, 1.1)}{scale_bar(1140, 132, 140)}</g>'
    + '</svg>\n')
open(os.path.join(PARTIALS, 'hero-road.ejs'), 'w').write(
    '<%# Generated by tools/drawings/build_drawings.py. Do not edit by hand. %>\n' + hero_overlay)

# ---------------------------------------------------------------------------
# Project plan thumbnails (6 variants)
# ---------------------------------------------------------------------------
PW, PH = 800, 520
variants = [
    (3, [(-20, 400), (180, 360), (380, 380), (560, 300), (820, 230)]),
    (7, [(-20, 140), (220, 200), (420, 320), (600, 330), (820, 420)]),
    (19, [(120, 540), (200, 380), (330, 260), (520, 200), (820, 170)]),
    (23, [(-20, 300), (200, 260), (400, 300), (600, 240), (820, 260)]),
    (31, [(-20, 470), (240, 420), (380, 280), (430, 120), (520, -20)]),
    (43, [(-20, 220), (160, 300), (360, 260), (520, 380), (820, 380)]),
]
for i, (seed, pts) in enumerate(variants, start=1):
    tsvg, _ = terrain_svg(PW, PH, seed=seed, n_levels=16, hills=6, bg='#F4F7F3')
    inner = tsvg[tsvg.index('>') + 1:tsvg.rindex('</svg>')]
    tk = chainage(pts, every=70, label_every=2, metres_per_unit=100 / 70, side=1, tick=32)
    plan = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {PW} {PH}" preserveAspectRatio="xMidYMid slice">'
            + inner + road_group(pts, 30, ticks=tk, label_attrs=f' font-family="Barlow, Arial, sans-serif" font-size="13" fill="{INK}"') + north_arrow(PW - 46, 56, 0.9) + '</svg>\n')
    open(os.path.join(IMG, f'plan-{i}.svg'), 'w').write(plan)

for f in sorted(os.listdir(IMG)):
    print(f, os.path.getsize(os.path.join(IMG, f)))
print('hero-road.ejs', os.path.getsize(os.path.join(PARTIALS, 'hero-road.ejs')))
