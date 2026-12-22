"""Generate the Tide Harbor Windows icon from the same palette as the web favicon.

Requires Pillow and numpy (only needed when changing the icon):
    python packaging/windows/make-icon.py
"""
from pathlib import Path
import math

import numpy as np
from PIL import Image, ImageChops, ImageDraw

HERE = Path(__file__).resolve().parent
SIZE = 512
canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Diagonal teal gradient clipped to a rounded square.
xs = np.linspace(0.0, 1.0, SIZE, dtype=np.float32)[None, :]
ys = np.linspace(0.0, 1.0, SIZE, dtype=np.float32)[:, None]
t = np.clip((xs + ys) / 2.0, 0.0, 1.0)
start = np.array([15, 66, 86], dtype=np.float32)
end = np.array([5, 32, 46], dtype=np.float32)
gradient = (start[None, None, :] * (1.0 - t[..., None]) + end[None, None, :] * t[..., None]).astype(np.uint8)
background = Image.fromarray(gradient, "RGB").convert("RGBA")
mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=108, fill=255)
canvas.paste(background, (0, 0), mask)

# Sun.
art = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(art)
draw.ellipse((338, 92, 458, 212), fill=(255, 203, 115, 255))


def wave(y0: float, amplitude: float, period: float, phase: float, color: tuple[int, int, int, int]) -> None:
    points = [(x, y0 + amplitude * math.sin(2 * math.pi * x / period + phase)) for x in range(0, SIZE + 1, 4)]
    points += [(SIZE, SIZE), (0, SIZE)]
    draw.polygon(points, fill=color)


wave(368, 18, 300, 0.4, (47, 166, 162, 180))
wave(396, 22, 270, 2.1, (62, 198, 180, 220))
wave(430, 20, 340, 4.0, (35, 135, 150, 235))
wave_alpha = ImageChops.multiply(mask, art.split()[3])
canvas.paste(art, (0, 0), wave_alpha)

# Anchor (same motif as the web favicon).
anchor = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(anchor)
cream = (255, 243, 219, 255)
cx = 256
draw.ellipse((cx - 25, 92, cx + 25, 142), outline=cream, width=20)
draw.rounded_rectangle((cx - 12, 139, cx + 12, 388), radius=10, fill=cream)
draw.rounded_rectangle((cx - 92, 196, cx + 92, 220), radius=10, fill=cream)
draw.arc((134, 204, 378, 400), start=15, end=165, fill=cream, width=22)
canvas.alpha_composite(anchor)

preview = canvas.resize((256, 256), Image.Resampling.LANCZOS)
preview.save(HERE / "tide-harbor-icon.png")
preview.save(
    HERE / "tide-harbor.ico",
    format="ICO",
    sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
)
print("Wrote tide-harbor.ico and tide-harbor-icon.png")
