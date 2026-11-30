"""
Prepares the illustrative work pictures for the web.

These are AI-generated images (Figma AI), not photos of MDG projects. The site
labels every one of them "Illustration" and never uses them for a project.
Replace them with real site photos when MDG has them.

  - strips all metadata by re-encoding
  - writes responsive WebP sizes to public/img/work/
  - prints the average colour, used as the frame background while loading

Run: python3 tools/photos/process_illustrations.py
"""
import os
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(os.path.dirname(__file__), 'illustrations-src')
OUT = os.path.join(ROOT, 'public', 'img', 'work')
WIDTHS = [480, 800, 1280]

os.makedirs(OUT, exist_ok=True)
for f in sorted(os.listdir(SRC)):
    if not f.endswith('.jpg'):
        continue
    name = f[:-4]
    im = Image.open(os.path.join(SRC, f)).convert('RGB')
    im = im.filter(ImageFilter.UnsharpMask(radius=1.0, percent=40, threshold=3))
    for w in WIDTHS:
        out = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        out.save(os.path.join(OUT, f'{name}-{w}.webp'), 'WEBP', quality=72, method=6)
    avg = im.resize((1, 1), Image.LANCZOS).getpixel((0, 0))
    print(f'{name:22} {im.size}  avg #%02X%02X%02X' % avg)
