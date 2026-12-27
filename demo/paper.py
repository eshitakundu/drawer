# python demo/paper.py   draws demo/hound/paper.webp, a sheet of paper that repeats without a seam. Needs numpy, scipy and pillow.
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
rng, N = np.random.default_rng(7), 720
blur = lambda a, s: gaussian_filter(a, s, mode='wrap')
norm = lambda a: (a - a.mean()) / a.std()
noise = lambda s: norm(blur(rng.standard_normal((N, N)), s))
fibres = np.zeros((N, N))
for _ in range(1500):  # short curved hairs
    x, y, a, turn, tone = *rng.uniform(0, N, 2), rng.uniform(0, 6.28), rng.normal(0, .035), rng.choice([-1, 1], p=[.35, .65])
    for _ in range(rng.integers(10, 46)):
        fibres[int(y) % N, int(x) % N] += tone; x += np.cos(a); y += np.sin(a); a += turn
mottle = noise(3.2) * .55 + noise(1.3) * .45 + noise(26) * .5
v = 3.1 * mottle + 5.5 * np.clip(blur(fibres, .6), -1, 1) + 1.6 * noise(.5)
rgb = np.stack([242 + v, 236 + v * 1.03, 224 + v * 1.18], -1)
Image.fromarray(np.clip(rgb, 0, 255).astype('uint8')).save('demo/hound/paper.webp', quality=84, method=6)
