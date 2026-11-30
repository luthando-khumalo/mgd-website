"""
Prepares site photos for the web:
  - blurs number plates (POPIA: registration numbers can identify people)
  - light, consistent tone correction and sharpening
  - strips all metadata (location, device) by re-encoding
  - writes responsive WebP sizes to public/img/site/

Run: python3 tools/photos/process_photos.py <source-folder>
"""
import os, sys
from PIL import Image, ImageFilter, ImageOps, ImageEnhance

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'img', 'site')
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), 'originals')

PHOTOS = {
    'gabion-wall': {'redact': [], 'contrast': 1.08, 'autocontrast': 1.0},
    'crack-sealing': {'redact': [], 'contrast': 1.03, 'autocontrast': 0.3},
    'asphalt-paving': {'redact': [(416, 670, 466, 694), (335, 678, 374, 696)], 'contrast': 1.05, 'autocontrast': 0.5},
}
WIDTHS = [480, 800, 1280]


def redact(im, box):
    region = im.crop(box)
    w, h = region.size
    region = region.resize((max(1, w // 8), max(1, h // 8)), Image.BILINEAR).resize((w, h), Image.NEAREST)
    region = region.filter(ImageFilter.GaussianBlur(2))
    im.paste(region, box)


os.makedirs(OUT, exist_ok=True)
for name, opts in PHOTOS.items():
    im = Image.open(os.path.join(SRC, f'{name}.jpg'))
    im = ImageOps.exif_transpose(im).convert('RGB')
    for box in opts['redact']:
        redact(im, box)
    im = ImageOps.autocontrast(im, cutoff=opts['autocontrast'])
    im = ImageEnhance.Contrast(im).enhance(opts['contrast'])
    im = im.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
    for w in sorted({min(w, im.width) for w in WIDTHS}):
        out = im if w == im.width else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        # File names carry the real pixel width, for srcset
        out.save(os.path.join(OUT, f'{name}-{w}.webp'), 'WEBP', quality=74, method=6)
    # small blurred placeholder colour for the frame background
    avg = im.resize((1, 1), Image.LANCZOS).getpixel((0, 0))
    print(name, im.size, 'avg #%02X%02X%02X' % avg)

for f in sorted(os.listdir(OUT)):
    print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
