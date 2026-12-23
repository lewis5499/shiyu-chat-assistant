from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "build"
OUT.mkdir(exist_ok=True)

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
# soft shadow
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle((84, 100, 940, 952), radius=225, fill=(20, 54, 125, 100))
shadow = shadow.filter(ImageFilter.GaussianBlur(34))
img.alpha_composite(shadow)

# gradient rounded tile
tile = Image.new("RGBA", (S, S), (0, 0, 0, 0))
for y in range(56, 960):
    t = (y - 56) / 904
    r = int(74 + (30 - 74) * t)
    g = int(139 + (88 - 139) * t)
    b = int(246 + (215 - 246) * t)
    ImageDraw.Draw(tile).line((56, y, 968, y), fill=(r, g, b, 255))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((56, 56, 968, 968), radius=220, fill=255)
img.alpha_composite(Image.composite(tile, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))
d = ImageDraw.Draw(img)
# top shine arc
d.arc((84, 82, 940, 500), 200, 340, fill=(255, 255, 255, 55), width=12)
# subtle inner border
d.rounded_rectangle((58, 58, 966, 966), radius=218, outline=(255, 255, 255, 58), width=8)

# chat bubble (two overlapping bubbles = dialogue / archive layers)
def bubble(box, fill, tail):
    d.rounded_rectangle(box, radius=94, fill=fill)
    d.polygon(tail, fill=fill)

bubble((208, 246, 742, 662), (244, 249, 255, 244), [(300, 636), (400, 636), (294, 770)])
# back bubble offset (translucent)
back = Image.new("RGBA", (S, S), (0, 0, 0, 0))
bd = ImageDraw.Draw(back)
bd.rounded_rectangle((356, 392, 834, 772), radius=88, fill=(255, 255, 255, 236))
bd.polygon([(716, 752), (800, 752), (808, 852)], fill=(255, 255, 255, 236))
img.alpha_composite(back)
d = ImageDraw.Draw(img)
# lines on front bubble
for i, (x2, color) in enumerate([(600, (54, 120, 238, 235)), (652, (54, 120, 238, 205)), (548, (54, 120, 238, 175))]):
    y = 350 + i * 82
    d.rounded_rectangle((290, y, x2, y + 36), radius=18, fill=color)
# gold spark on back bubble
d.ellipse((620, 492, 736, 608), fill=(244, 190, 92, 255))
d.polygon([(678, 498), (696, 538), (738, 550), (696, 562), (678, 604), (660, 562), (618, 550), (660, 538)], fill=(255, 248, 230, 255))

img = img.resize((512, 512), Image.LANCZOS)
img.save(OUT / "icon.png")
img.save(OUT / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icon written")
