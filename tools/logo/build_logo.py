"""
Builds the MDG logo set from outlined Barlow Semi Condensed glyphs.

All type is converted to paths, so the logo renders identically on every
device and never depends on installed fonts.

Run:  python3 tools/logo/build_logo.py            (writes public/img/brand/*.svg)
      python3 tools/logo/build_logo.py --sheet    (also writes a contact sheet)
"""
import math, os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'public', 'img', 'brand')

# Brand colours
GREEN = '#12780C'       # letterhead green (supplied)
GREEN_ON_DARK = '#5DBB4C'
INK = '#23292B'         # asphalt
INK_SOFT = '#4A5250'
WHITE = '#FFFFFF'

FONTS = {}
def font(weight, family='barlow-semi-condensed'):
    key = (family, weight)
    if key not in FONTS:
        FONTS[key] = TTFont(os.path.join(HERE, 'fonts', f'{family}-latin-{weight}-normal.woff'))
    return FONTS[key]


def kern_pairs(f):
    """Collect simple pair kerning (PairPos format 1) from GPOS, if present."""
    pairs = {}
    if 'GPOS' not in f:
        return pairs
    gpos = f['GPOS'].table
    for lookup in gpos.LookupList.Lookup:
        if lookup.LookupType != 2:
            continue
        for st in lookup.SubTable:
            if getattr(st, 'Format', None) == 1:
                cov = st.Coverage.glyphs
                for i, first in enumerate(cov):
                    for pvr in st.PairSet[i].PairValueRecord:
                        v = pvr.Value1
                        if v is not None and getattr(v, 'XAdvance', 0):
                            pairs[(first, pvr.SecondGlyph)] = v.XAdvance
            elif getattr(st, 'Format', None) == 2:
                cov = st.Coverage.glyphs
                cd1 = st.ClassDef1.classDefs if st.ClassDef1 else {}
                cd2 = st.ClassDef2.classDefs if st.ClassDef2 else {}
                for first in cov:
                    c1 = cd1.get(first, 0)
                    rec = st.Class1Record[c1]
                    for second, c2 in cd2.items():
                        v = rec.Class2Record[c2].Value1
                        if v is not None and getattr(v, 'XAdvance', 0):
                            pairs.setdefault((first, second), v.XAdvance)
    return pairs

KERN = {}

def text_path(text, weight, size, x, y, tracking=0.0, family='barlow-semi-condensed'):
    """Return (svg path d, advance width, bbox) for text with baseline at y."""
    f = font(weight, family)
    if (family, weight) not in KERN:
        KERN[(family, weight)] = kern_pairs(f)
    kern = KERN[(family, weight)]
    upm = f['head'].unitsPerEm
    scale = size / upm
    cmap = f.getBestCmap()
    gs = f.getGlyphSet()
    hmtx = f['hmtx']
    d_parts = []
    cursor = x
    prev = None
    for ch in text:
        gname = cmap.get(ord(ch))
        if gname is None:
            continue
        if prev is not None:
            cursor += kern.get((prev, gname), 0) * scale
        pen = SVGPathPen(gs, ntos=lambda v: ('%.2f' % v).rstrip('0').rstrip('.'))
        tpen = TransformPen(pen, (scale, 0, 0, -scale, cursor, y))
        gs[gname].draw(tpen)
        cmd = pen.getCommands()
        if cmd:
            d_parts.append(cmd)
        adv = hmtx[gname][0] * scale
        cursor += adv + tracking * size
        prev = gname
    width = cursor - x - (tracking * size if text else 0)
    return ' '.join(d_parts), width


def ink_left(text, weight, size, family='barlow-semi-condensed'):
    """Left side bearing of the first glyph, scaled (to optically align stems)."""
    f = font(weight, family)
    g = f.getBestCmap()[ord(text[0])]
    return f['hmtx'][g][1] * size / f['head'].unitsPerEm


def arc_path(cx, cy, r, a0=180, a1=270):
    """Arc from angle a0 to a1 (degrees, SVG coords: 180 = left, 270 = up)."""
    p0 = (cx + r * math.cos(math.radians(a0)), cy + r * math.sin(math.radians(a0)))
    p1 = (cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1)))
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f'M{p0[0]:.2f} {p0[1]:.2f}A{r:.2f} {r:.2f} 0 {large} 1 {p1[0]:.2f} {p1[1]:.2f}'


# ---------------------------------------------------------------------------
# Geometry (units are arbitrary; the viewBox is computed)
# ---------------------------------------------------------------------------
INIT_SIZE = 100            # initials: cap height 70
CAP = 70
REST_SIZE = 64             # small caps: cap height 44.8 (0.64 of the initial)
REST_TRACK = 0.07
PITCH = 104                # baseline-to-baseline
INIT_GAP = 5               # space between an initial and its word
ARC_T1, ARC_T2, ARC_D = 8.5, 4.2, 12.5    # thick stroke, thin stroke, centre-to-centre gap
ARC_CLEAR = 15             # clearance between inner arc and type

LINES = [('M', 'AKHULUSENI'), ('D', 'EVELOPMENT'), ('G', 'ROUP')]


def arcs(cx, cy, r_inner, color, t1=ARC_T1, t2=ARC_T2, d=ARC_D):
    return (f'<path d="{arc_path(cx, cy, r_inner)}" fill="none" stroke="{color}" stroke-width="{t1}"/>'
            f'<path d="{arc_path(cx, cy, r_inner + d)}" fill="none" stroke="{color}" stroke-width="{t2}"/>')


def stacked_logo(init_color=GREEN, rest_color=INK, arc_color=GREEN):
    """Primary letterhead logo: double arc + stacked small-cap wordmark."""
    x0 = 0.0
    # Common column for the words: right-align each initial against it.
    inits = []
    for ini, _ in LINES:
        _, w = text_path(ini, 700, INIT_SIZE, 0, 0)
        inits.append(w)
    col = x0 + max(inits) + INIT_GAP
    parts = []
    maxx = 0
    for i, (ini, rest) in enumerate(LINES):
        base = i * PITCH
        w = inits[i]
        d, _ = text_path(ini, 700, INIT_SIZE, col - INIT_GAP - w, base)
        parts.append(f'<path d="{d}" fill="{init_color}"/>')
        d2, w2 = text_path(rest, 500, REST_SIZE, col, base, REST_TRACK)
        parts.append(f'<path d="{d2}" fill="{rest_color}"/>')
        maxx = max(maxx, col + w2)
    y_top = -CAP
    y_bot = (len(LINES) - 1) * PITCH
    # Arc centre: a cap-height right of the column, on the last baseline
    cx = x0 + (y_bot - y_top) * 0.78
    cy = y_bot + 8
    corner = math.hypot(cx - x0, cy - y_top)
    r = corner + ARC_CLEAR
    parts.insert(0, arcs(cx, cy, r, arc_color))
    pad = 6
    minx = cx - (r + ARC_D) - ARC_T2 / 2 - pad
    miny = cy - (r + ARC_D) - ARC_T2 / 2 - pad
    maxx = max(maxx, cx) + pad
    maxy = y_bot + 14 + pad
    return parts, (minx, miny, maxx - minx, maxy - miny)


def mark_vertical(init_color=GREEN, arc_color=GREEN):
    """Compact mark: double arc + stacked initials (for small sizes)."""
    size = INIT_SIZE
    pitch = 96
    widths = [text_path(c, 700, size, 0, 0)[1] for c, _ in LINES]
    colw = max(widths)
    parts = []
    for i, (ini, _) in enumerate(LINES):
        w = widths[i]
        d, _ = text_path(ini, 700, size, (colw - w) / 2, i * pitch)
        parts.append(f'<path d="{d}" fill="{init_color}"/>')
    y_top, y_bot = -CAP, 2 * pitch
    cx = colw + 10
    cy = y_bot
    corner = math.hypot(cx, cy - y_top)
    r = corner + 16
    t1, t2, dd = 15, 7.5, 21
    parts.insert(0, arcs(cx, cy, r, arc_color, t1, t2, dd))
    pad = 4
    minx = cx - (r + dd) - t2 / 2 - pad
    miny = cy - (r + dd) - t2 / 2 - pad
    maxx = cx + 2 + pad
    maxy = y_bot + pad
    return parts, (minx, miny, maxx - minx, maxy - miny)


def mark(init_color=GREEN, arc_color=GREEN):
    """Compact mark, variant B: the double arc sweeping over a tight 'MDG'."""
    size = INIT_SIZE
    d, w = text_path('MDG', 700, size, 0, 0, 0.02)
    lsb = ink_left('M', 700, size)
    parts = [f'<path d="{d}" fill="{init_color}"/>']
    cx, cy = w + 6, 0
    corner = math.hypot(cx - lsb, CAP)
    r = corner + 18
    t1, t2, dd = 13, 6.5, 19
    parts.insert(0, arcs(cx, cy, r, arc_color, t1, t2, dd))
    pad = 4
    minx = cx - (r + dd) - t2 / 2 - pad
    miny = cy - (r + dd) - t2 / 2 - pad
    maxx = cx + 3 + pad
    maxy = cy + pad
    return parts, (minx, miny, maxx - minx, maxy - miny)


def background_mark():
    """Outline version of the compact mark for large background use, with chainage
    ticks along the outer arc (the arc doubles as a road curve). Strokes only, so
    the page can draw them on with CSS. Every path has pathLength=1."""
    size = INIT_SIZE
    d, w = text_path('MDG', 700, size, 0, 0, 0.02)
    lsb = ink_left('M', 700, size)
    cx, cy = w + 6, 0
    r = math.hypot(cx - lsb, CAP) + 18
    dd = 19
    ticks, labels = [], []
    r_out = r + dd
    n = 0
    for deg in range(180, 271, 6):
        a = math.radians(deg)
        x1, y1 = cx + (r_out + 4) * math.cos(a), cy + (r_out + 4) * math.sin(a)
        long = n % 3 == 0
        x2, y2 = cx + (r_out + (13 if long else 9)) * math.cos(a), cy + (r_out + (13 if long else 9)) * math.sin(a)
        ticks.append(f'M{x1:.1f} {y1:.1f}L{x2:.1f} {y2:.1f}')
        if long and deg in (198, 252):
            lx, ly = cx + (r_out + 17) * math.cos(a), cy + (r_out + 17) * math.sin(a)
            rot = deg - 180 - 90
            m = n * 50
            labels.append(f'<text x="{lx:.1f}" y="{ly:.1f}" transform="rotate({rot:.1f} {lx:.1f} {ly:.1f})" text-anchor="middle">{m // 1000}+{m % 1000:03d}</text>')
        n += 1
    pad = 30
    minx = cx - r_out - pad
    miny = cy - r_out - pad
    width = cx + 4 - minx
    height = cy + 8 - miny
    vb = f'{minx:.1f} {miny:.1f} {width:.1f} {height:.1f}'
    body = (
        f'<path class="wm-arc wm-arc--inner" pathLength="1" d="{arc_path(cx, cy, r)}"/>'
        f'<path class="wm-arc wm-arc--outer" pathLength="1" d="{arc_path(cx, cy, r_out)}"/>'
        f'<path class="wm-ticks" d="{"".join(ticks)}"/>'
        f'<g class="wm-labels">{"".join(labels)}</g>'
        f'<path class="wm-letters" pathLength="1" d="{d}"/>'
    )
    return (
        '<%# Generated by tools/logo/build_logo.py (background_mark). Do not edit by hand. %>\n'
        f'<svg class="brand-watermark <%= locals.cls || \'\' %>" viewBox="{vb}" aria-hidden="true" focusable="false">{body}</svg>\n'
    )


def favicon_glyph(fg=WHITE, bg=GREEN, size=64):
    """Tiny-size icon: the double arc and a bold M only, drawn on a 64 grid."""
    d, w = text_path('M', 700, 36, 0, 0)
    tx = 52 - w
    ty = 51
    cx, cy = 50, 50
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
            f'<rect width="64" height="64" rx="12" fill="{bg}"/>'
            f'<path d="{arc_path(cx, cy, 34)}" fill="none" stroke="{fg}" stroke-width="5"/>'
            f'<path d="{arc_path(cx, cy, 42)}" fill="none" stroke="{fg}" stroke-width="2.5"/>'
            f'<g transform="translate({tx:.2f} {ty:.2f})"><path d="{d}" fill="{fg}"/></g></svg>\n')


def lockup(init_color=GREEN, rest_color=INK, soft_color=INK_SOFT, arc_color=GREEN):
    """Horizontal lockup: compact mark + two-line wordmark (for headers).
    Line 2 shares the MDG baseline; line 1 sits one line above it."""
    m_parts, (mx, my, mw, mh) = mark(init_color, arc_color)
    gap = 40
    x = mx + mw + gap
    l1_size, l2_size = 118, 72
    base2 = 0
    base1 = base2 - 0.7 * l2_size - 40
    d1, w1 = text_path('MAKHULUSENI', 600, l1_size, x, base1, 0.03)
    d2, w2 = text_path('DEVELOPMENT GROUP', 500, l2_size, x, base2, 0.118)
    parts = m_parts + [f'<path d="{d1}" fill="{rest_color}"/>', f'<path d="{d2}" fill="{soft_color}"/>']
    maxx = x + max(w1, w2) + 6
    return parts, (mx, my, maxx - mx, mh)


def svg(parts, box, title, extra_attrs='', bg=None):
    x, y, w, h = box
    bgrect = f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" fill="{bg}"/>' if bg else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x:.2f} {y:.2f} {w:.2f} {h:.2f}" '
            f'role="img" aria-labelledby="t"{extra_attrs}><title id="t">{title}</title>{bgrect}{"".join(parts)}</svg>\n')


def icon_tile(size=512, radius_ratio=0.18, bg=GREEN, fg=WHITE, maskable=False):
    """Square app icon: white mark on a green tile."""
    m_parts, (mx, my, mw, mh) = mark(fg, fg)
    inner = 0.62 if not maskable else 0.50
    s = size * inner / max(mw, mh)
    tx = (size - mw * s) / 2 - mx * s
    ty = (size - mh * s) / 2 - my * s
    r = 0 if maskable else size * radius_ratio
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
            f'<rect width="{size}" height="{size}" rx="{r:.1f}" fill="{bg}"/>'
            f'<g transform="translate({tx:.2f} {ty:.2f}) scale({s:.4f})">{"".join(m_parts)}</g></svg>\n')


def write(name, content):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), 'w') as fh:
        fh.write(content)


def main():
    title = 'Makhuluseni Development Group'
    p, b = stacked_logo(); write('mdg-logo-stacked.svg', svg(p, b, title))
    p, b = stacked_logo(GREEN_ON_DARK, WHITE, GREEN_ON_DARK); write('mdg-logo-stacked-reverse.svg', svg(p, b, title))
    p, b = lockup(); write('mdg-logo-horizontal.svg', svg(p, b, title))
    p, b = lockup(GREEN_ON_DARK, WHITE, '#C9D2CC', GREEN_ON_DARK); write('mdg-logo-horizontal-reverse.svg', svg(p, b, title))
    p, b = mark(); write('mdg-mark.svg', svg(p, b, 'MDG'))
    p, b = mark(GREEN_ON_DARK, GREEN_ON_DARK); write('mdg-mark-reverse.svg', svg(p, b, 'MDG'))
    write('mdg-icon.svg', icon_tile())
    write('mdg-icon-maskable.svg', icon_tile(maskable=True))
    write('favicon.svg', favicon_glyph())
    with open(os.path.join(ROOT, 'views', 'partials', 'brand-watermark.ejs'), 'w') as fh:
        fh.write(background_mark())
    if '--sheet' in sys.argv:
        files = ['mdg-logo-stacked.svg', 'mdg-logo-horizontal.svg', 'mdg-mark.svg', 'mdg-icon.svg',
                 'mdg-logo-stacked-reverse.svg', 'mdg-logo-horizontal-reverse.svg', 'mdg-mark-reverse.svg', 'favicon.svg']
        cells = ''.join(f'<figure class="{"dark" if "reverse" in f else ""}"><img src="{OUT}/{f}"><figcaption>{f}</figcaption></figure>' for f in files)
        sizes = ''.join(f'<img src="mdg-logo-horizontal.svg" style="height:{h}px">' for h in (28, 40, 52)) + \
                ''.join(f'<img src="favicon.svg" style="height:{h}px">' for h in (16, 32, 64))
        open('/tmp/mdg-logo-sheet.html', 'w').write(f'''<!doctype html><style>body{{margin:0;font:13px sans-serif;background:#fff}}
        .g{{display:grid;grid-template-columns:repeat(4,1fr);gap:0}} figure{{margin:0;padding:28px;border:1px solid #eee;display:grid;place-items:center;min-height:220px}}
        figure img{{max-width:100%;max-height:170px}} img{{}} .dark{{background:#23292B;color:#ccc}}
        .s{{display:flex;gap:28px;align-items:center;padding:28px}}</style><div class="g">{cells}</div><div class="s">{sizes}</div>''')


if __name__ == '__main__':
    main()
