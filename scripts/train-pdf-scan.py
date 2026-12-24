"""Offline training only. Python 3.12, scikit-learn 1.7.2, numpy 2.2.6,
scipy 1.15.3, Pillow 11.3.0. No PDFs or user libraries are read.
Pass paths to Noto Sans SC and Noto Serif SC as positional arguments.
"""
import argparse
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from sklearn.neural_network import MLPRegressor
from threadpoolctl import threadpool_limits


def samples(rng, font_path, count):
    # Oversample the target so fine strokes have natural antialiasing.
    size = int(rng.integers(17, 50))
    ink = Image.new('L', (1280, 800))
    font = ImageFont.truetype(font_path, size * 2)
    # The two Noto variable fonts default to Thin and ExtraLight.
    # Include normal body copy and bolder print in the same training set.
    if '-VF' in Path(font_path).stem:
        font.set_variation_by_axes([int(rng.choice([200, 300, 400, 400, 500, 600]))])
    draw = ImageDraw.Draw(ink)
    alphabet = list('0123456789.,:;!?+-×=() ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')
    for y in range(0, 800, int(size * 2.45)):
        if rng.random() < .55:
            line = ''.join(chr(n) for n in rng.integers(0x4e00, 0x9fa0, 48))
        else:
            line = ''.join(rng.choice(alphabet, 90))
        draw.text((10, y), line, 255, font=font)
    ink = ink.resize((640, 400), Image.Resampling.LANCZOS)
    paper = rng.uniform(202, 255)
    target = paper - np.asarray(ink, np.float32) * ((paper - 18) / 255)
    faded = paper - np.asarray(ink, np.float32) * ((paper - rng.uniform(20, 132)) / 255)
    # Match the reader's native-resolution and resampled scan paths.
    degraded = Image.fromarray(faded.astype(np.uint8)).filter(ImageFilter.GaussianBlur(rng.uniform(.2, 1.95)))
    ratio = rng.choice([1., 1.4, 1.4, 1.4, 1.7])
    degraded = degraded.resize((int(640 / ratio), int(400 / ratio)), Image.Resampling.LANCZOS)
    grain = rng.normal(0, rng.uniform(0, 7), (degraded.height, degraded.width))
    degraded = Image.fromarray(np.clip(np.asarray(degraded) + grain, 0, 255).astype(np.uint8))
    buf = io.BytesIO()
    degraded.save(buf, format='JPEG', quality=int(rng.integers(42, 96)))
    interpolation = Image.Resampling.BICUBIC if rng.random() < .75 else Image.Resampling.BILINEAR
    low = np.asarray(Image.open(buf).resize(ink.size, interpolation), np.float32)
    y, x = rng.integers(10, 390, count), rng.integers(10, 630, count)
    p = low[y, x]

    def ring(r, diagonal=False):
        dx, dy = (r, r) if diagonal else (r, 0)
        return np.array([low[y+dy, x+dx], low[y-dy, x-dx], low[y+dx, x-dy], low[y-dx, x+dy]])

    # Retain directional evidence. A line is dark along one axis, while a
    # spot is dark on neither. Absolute differences preserve 90° symmetry.
    features = [p]
    for r in (1, 2, 4):
        for diagonal in (False, True):
            features.append(p - ring(r, diagonal).mean(0))
    neighborhood = np.vstack((ring(2), ring(4)))
    features.extend([p - ring(7).mean(0), p - neighborhood.min(0), neighborhood.max(0) - p])
    for group in (ring(2), ring(4), ring(1, True), ring(2, True)):
        a, b, c, d = group
        features.append(np.abs(a + b - c - d) * .5)
    for group in (ring(1), ring(2)):
        a, b, c, d = group
        features.append((np.abs(a - b) + np.abs(c - d)) * .5)
    # Compare short parallel runs, so a narrow white channel can be told
    # apart from a single bright pixel inside a solid patch.
    def column(dx):
        return (low[y, x+dx] + low[y-1, x+dx] + low[y+1, x+dx]) / 3

    def row(dy):
        return (low[y+dy, x] + low[y+dy, x-1] + low[y+dy, x+1]) / 3

    h, v = column(0), row(0)
    for distance in (1, 2):
        left, right = column(-distance), column(distance)
        top, bottom = row(-distance), row(distance)
        features.append(np.maximum(h - np.maximum(left, right), v - np.maximum(top, bottom)))
        features.append(np.maximum(np.minimum(left, right) - h, np.minimum(top, bottom) - v))
    return np.column_stack(features), target[y, x] - p


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fonts', nargs='+')
    args = parser.parse_args()
    rng = np.random.default_rng(7217)
    x, y = (np.concatenate(a) for a in zip(*(samples(rng, args.fonts[i % len(args.fonts)], 3200)
                                            for i in range(132))))
    split = 120 * 3200
    scale = np.array([255, 12, 20, 34, 42, 54, 54, 54, 70, 70, 45, 55, 22, 44, 40, 60,
                      20, 20, 36, 36], dtype=np.float32)
    model = MLPRegressor(hidden_layer_sizes=(16,), batch_size=1024, random_state=7217,
                         learning_rate_init=.004, max_iter=140, tol=.00001, n_iter_no_change=12)
    with threadpool_limits(limits=1):
        model.fit(x[:split] / scale, y[:split] / 100)
    # Fold feature and target scaling into the exported coefficients.
    weights = np.column_stack((model.coefs_[0].T / scale, model.intercepts_[0], model.coefs_[1] * 100))
    bias = float(model.intercepts_[1][0] * 100)
    valid = x[split:]
    corrected = np.maximum(0, valid @ weights[:, :-2].T + weights[:, -2]) @ weights[:, -1] + bias
    print('iterations', model.n_iter_, 'held-out RMS residual before / after',
          np.mean(y[split:]**2)**.5, np.mean((y[split:] - corrected)**2)**.5)
    rows = [json.dumps([float(f'{v:.8g}') for v in row], separators=(',', ':')) for row in weights]
    source = (f'// Generated by scripts/train-pdf-scan.py. Each row is {len(scale)} inputs, bias and output weight.\n'
              f'const jfPdfScanModel={{bias:{bias:.8g},units:[\n  ' + ',\n  '.join(rows) + '\n]};\n')
    dest = Path(__file__).resolve().parents[1] / 'src/client/scripts/98e-pdf-scan-model.js'
    dest.write_text(source, encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
