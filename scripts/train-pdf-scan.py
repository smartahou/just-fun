"""Train the offline reader on synthetic paired scans, never on library files.

Python 3.12, torch 2.7.1 CPU, numpy 2.2.6, Pillow 11.3.0.
Pass NotoSansSC-VF.ttf then NotoSerifSC-VF.ttf. No OCR or text generation.
"""
import argparse
import io
import math
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import torch
from torch import nn


def page(rng, path):
    # Some print is already rasterized at scanner resolution. Other scans
    # retain subpixel detail in curves. Include both in the training pairs.
    ratio = float(rng.choice([1., 1.2, 1.4, 1.4, 1.4]))
    w, h = 384, 256
    size = (round(w*ratio), round(h*ratio))
    oversample = int(rng.choice([1, 2, 3]))
    alpha = Image.new('L', (w*oversample, h*oversample))
    draw = ImageDraw.Draw(alpha)
    px = int(rng.integers(13, 42))
    font = ImageFont.truetype(str(path), px*oversample)
    font.set_variation_by_axes([int(rng.choice([200, 300, 350, 400, 400, 500, 600]))])
    alphabet = list('01234567890123456789.,:;!?+-×=() ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')
    contrast = np.empty((h, 1), np.float32)
    step = int(px*1.39)
    for y in range(0, h, step):
        # Mix faint folios, captions and darker text on the same page.
        contrast[y:y+step] = rng.uniform(23, 77) if rng.random()<.35 else rng.uniform(80, 228)
        if rng.random() < .09:
            for x in range(6, w-px, px+4):
                dx = int(rng.integers(3, px-1))
                span = int(rng.integers(2, 8))
                points = [(x, y+4), (x+dx, y+4), (x+dx, y+px)]
                for off in (0, span):
                    draw.line([((a+off)*oversample,(b+off)*oversample) for a,b in points],
                              fill=255, width=oversample)
            continue
        if rng.random() < .66:
            line = ''.join(chr(x) for x in rng.integers(0x4e00, 0x9fa0, w//px+2))
        else:
            line = ''.join(rng.choice(alphabet, 2*w//px+5))
        draw.text((4*oversample, y*oversample), line, 255, font=font)
        if rng.random()<.14:
            draw.line((0, y*oversample, w*oversample, y*oversample), 230, max(1, oversample))
    # Pair every scan with its actual antialiased glyphs at output resolution.
    def resized(image, dims):
        return np.asarray(image.resize(dims, Image.Resampling.LANCZOS), np.float32)/255

    paper = float(rng.uniform(195, 251))
    mask = resized(alpha, (w, h))
    faded = paper - mask*np.minimum(paper-8, contrast)
    source = Image.fromarray(faded.astype(np.uint8))
    sigma = float(rng.uniform(.4, 1.5)) if rng.random()<.86 else float(rng.uniform(0, .37))
    low = np.asarray(source.filter(ImageFilter.GaussianBlur(sigma)), np.float32)
    if rng.random() < .65:
        verso = Image.fromarray((mask[:, ::-1]*255).astype(np.uint8))
        echo = np.asarray(verso.filter(ImageFilter.GaussianBlur(rng.uniform(1.45, 3.2))), np.float32)
        low = low - np.roll(echo, int(rng.integers(2, 24)), axis=0) * rng.uniform(.05, .23)
    # Keep coarse grain from turning into punctuation or fine print.
    if rng.random() < .32:
        grain = rng.uniform(-1,1,(h//2,w//2)).astype(np.float32)
        low += np.repeat(np.repeat(grain,2,axis=0),2,axis=1)*rng.uniform(3,17)
    low = low + rng.normal(0, rng.uniform(0, 6), low.shape)
    buf = io.BytesIO()
    Image.fromarray(np.clip(low, 0, 255).astype(np.uint8)).save(
        buf, format='JPEG', quality=int(rng.integers(53, 99)))
    method = Image.Resampling.BICUBIC if rng.random() < .65 else Image.Resampling.BILINEAR
    blurred = np.asarray(Image.open(buf).resize(size, method), np.float32)
    tone = np.interp(np.arange(size[1])/ratio, np.arange(h), contrast[:, 0]).astype(np.float32)[:, None]
    # A small shoulder on each outline helps retain thin, antialiased stems.
    original = Image.fromarray((resized(alpha, size)*255).astype(np.uint8))
    ink = np.asarray(original.filter(ImageFilter.GaussianBlur(.43)), np.float32)/255
    target = paper - ink*(paper-15)*np.clip(.72+tone/200, .83, 1)
    return np.stack(((235-blurred)/192, (blurred-target)/192)).astype(np.float32)


def network():
    layers = [nn.PixelUnshuffle(2)]
    for c_in, c_out in [(4,12), (12,12), (12,12), (12,12), (12,4)]:
        layers.append(nn.Conv2d(c_in, c_out, kernel_size=3, padding=1))
        if c_out != 4:
            layers.append(nn.ReLU())
    return nn.Sequential(*layers, nn.PixelShuffle(2)).to(memory_format=torch.channels_last)


def samples(rng, pages, count, side=64):
    batch = []
    for i in rng.integers(0, len(pages), count):
        pair = pages[i]
        y, x = [int(rng.integers(0, length-side+1)) for length in pair.shape[1:]]
        batch.append(pair[:, y:y+side, x:x+side])
    data = torch.from_numpy(np.stack(batch))
    return data[:, :1].contiguous(), data[:, 1:].contiguous()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fonts', nargs='+', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--steps', type=int, default=15000)
    args = parser.parse_args()
    torch.set_num_threads(4)
    torch.manual_seed(7220)
    rng = np.random.default_rng(7220)
    started = time.monotonic()
    pages = [page(rng, args.fonts[i % len(args.fonts)]) for i in range(512)]
    val_x, val_y = samples(rng, pages[-16:], 96)
    model = network()
    optimizer = torch.optim.Adam(model.parameters(), lr=.002)
    print('Training with 496 paired sheets and 16 held out.', flush=True)
    for step in range(1, args.steps+1):
        x, y = samples(rng, pages[:-16], 12)
        optimizer.param_groups[0]['lr'] = .00013+.00185*(1+math.cos(math.pi*step/args.steps))*.5
        optimizer.zero_grad(set_to_none=True)
        error = (model(x)-y)[:, :, 10:-10, 10:-10]
        # Jointly fit the ink and the change across its boundaries. The
        # border is excluded, matching overlap in the reader's tiled passes.
        loss = error.square().mean() + .08*error.abs().mean()
        loss = loss+.14*(error.diff(dim=2).square().mean()+error.diff(dim=3).square().mean())
        loss.backward()
        optimizer.step()
        if step % 500 == 0 or step in [1, 100, args.steps]:
            with torch.no_grad():
                diff = (model(val_x)-val_y)[:, :, 10:-10, 10:-10]
                rms = diff.square().mean().sqrt().item()*192
                params = np.concatenate([t.detach().numpy().ravel() for t in model.parameters()])
                args.out.write_bytes(params.astype('<f4').tobytes())
                print('step', step, 'validation RMS', round(rms,3), 'seconds',
                      round(time.monotonic()-started,1), flush=True)


if __name__ == '__main__':
    main()
