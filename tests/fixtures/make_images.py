"""White 'paper' with text-like lines on a dark background."""
import random

from PIL import Image, ImageDraw


def paper(width, height, seed):
    rnd = random.Random(seed)
    img = Image.new("RGB", (width, height), (62, 44, 32))
    d = ImageDraw.Draw(img)
    for y in range(0, height, 14):
        shade = rnd.randint(-10, 10)
        d.line([(0, y), (width, y + rnd.randint(-8, 8))], fill=(62 + shade, 44 + shade, 32 + shade), width=6)
    mx, my = int(width * 0.18), int(height * 0.1)
    d.polygon([(mx, my), (width - mx - 30, my + 20), (width - mx, height - my), (mx + 15, height - my - 25)],
              fill=(240, 240, 236))
    left, right = mx + int(width * 0.06), width - mx - int(width * 0.08)
    d.rectangle([left, my + int(height * 0.08), left + (right - left) // 2, my + int(height * 0.12)], fill=(30, 30, 30))
    y = my + int(height * 0.18)
    while y < height - my - int(height * 0.1):
        x = left
        while x < right:
            word = rnd.randint(width // 80, width // 20)
            d.rectangle([x, y, min(x + word, right), y + max(3, height // 120)], fill=(55, 55, 60))
            x += word + width // 100
        y += int(height * 0.045)
    return img


paper(1280, 720, 1).save("frame.png")
paper(800, 1200, 2).save("portrait.png", optimize=True)

# Stored landscape (1200x800) with EXIF orientation 6 -> must be displayed as portrait 800x1200.
upright = paper(800, 1200, 3)
stored = upright.transpose(Image.Transpose.ROTATE_90)
exif = Image.Exif()
exif[0x0112] = 6
stored.save("exif6.jpg", quality=85, exif=exif)
