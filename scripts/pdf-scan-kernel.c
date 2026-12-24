// Browser worker inference for the 2x pixel-unshuffle restoration network.
// No imports. All pointers crossing the JS boundary are byte offsets.
#include <stddef.h>
#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define PARAMS 4804
static float raw[PARAMS], packed[PARAMS];
extern unsigned char __heap_base;
static unsigned active_w, active_h;
static float *image, *a, *b;

EXPORT(weights) float *weights(void) { return raw; }

// Convert PyTorch OIHW kernels to contiguous rows of HWIO once per worker.
EXPORT(prepare) void prepare(void) {
    unsigned offset = 0;
    for (unsigned layer = 0; layer < 5; ++layer) {
        const unsigned in = layer == 0 ? 4 : 12;
        const unsigned out = layer == 4 ? 4 : 12;
        for (unsigned k = 0; k < 9; ++k)
            for (unsigned i = 0; i < in; ++i)
                for (unsigned o = 0; o < out; ++o)
                    packed[offset + (k*in + i)*out + o] = raw[offset + (o*in + i)*9 + k];
        offset += 9*in*out;
        for (unsigned o = 0; o < out; ++o) packed[offset + o] = raw[offset + o];
        offset += out;
    }
}

// Process four adjacent pixels at a time. Include one cell of zero padding
// on every side and round the working width up for the last SIMD group.
static unsigned stride(unsigned width) { return ((width + 3) & ~3u) + 2; }

EXPORT(buffer) float *buffer(unsigned w, unsigned h) {
    active_w = active_h = 0;
    if (!w || !h || ((w | h) & 1) || w > 65536 || h > 65536 || (uint64_t)w*h > 16777216)
        return 0;
    const unsigned size = stride(w/2) * (h/2 + 2) * 12;
    image = (float *)(uintptr_t)(((uintptr_t)&__heap_base + 15) & ~15u);
    a = image + w*h;
    b = a + size;
    const unsigned pages = ((uintptr_t)(b + size) + 65535) >> 16;
    const unsigned have = __builtin_wasm_memory_size(0);
    if (pages > have && __builtin_wasm_memory_grow(0, pages - have) == (size_t)-1) return 0;
    active_w = w;
    active_h = h;
    return image;
}

// Compute four neighbouring outputs with the same three weight vectors.
// The last layer has only four outputs and no activation. Specialize these
// two cases at compile time, avoiding conditionals inside the hot loop.
static inline __attribute__((always_inline))
const float *conv(const float *restrict src, float *restrict dst, const float *params,
                  unsigned width, unsigned height, unsigned in, unsigned out) {
    const unsigned pitch = stride(width);
    const float *bias = params + 9*in*out;
    const v128_t zero = wasm_f32x4_splat(0);
    __builtin_memset(dst, 0, pitch*out*sizeof(float));
    __builtin_memset(dst + (height + 1)*pitch*out, 0, pitch*out*sizeof(float));
    for (unsigned y = 0; y < height; ++y) {
        float *row = dst + (y + 1)*pitch*out;
        __builtin_memset(row, 0, out*sizeof(float));
        for (unsigned x = 0; x < width; x += 4) {
            v128_t sum[4][3];
            for (unsigned j = 0; j < 4; ++j)
                for (unsigned o = 0; o < out/4; ++o) sum[j][o] = wasm_v128_load(bias + o*4);
            const float *weight = params;
            for (unsigned ky = 0; ky < 3; ++ky) {
                const float *s = src + ((y + ky)*pitch + x)*in;
                for (unsigned i = 0; i < 3*in; ++i, weight += out) {
                    v128_t kernel[3];
                    for (unsigned o = 0; o < out/4; ++o) kernel[o] = wasm_v128_load(weight + o*4);
                    for (unsigned j = 0; j < 4; ++j) {
                        const v128_t sample = wasm_v128_load32_splat(s + j*in + i);
                        for (unsigned o = 0; o < out/4; ++o)
                            sum[j][o] = wasm_f32x4_add(sum[j][o], wasm_f32x4_mul(sample, kernel[o]));
                    }
                }
            }
            for (unsigned j = 0; j < 4; ++j)
                for (unsigned o = 0; o < out/4; ++o) {
                    const v128_t v = out == 4 ? sum[j][o] : wasm_f32x4_max(zero, sum[j][o]);
                    wasm_v128_store(row + (x + j + 1)*out + o*4, v);
                }
        }
        // Bias can make the padded right-hand pixels nonzero.
        __builtin_memset(row + (1 + width)*out, 0, (pitch-1-width)*out*sizeof(float));
    }
    return bias + out;
}

EXPORT(run) int run(unsigned w, unsigned h) {
    if (!w || w != active_w || h != active_h) return 0;
    const unsigned width = w/2, height = h/2, pitch = stride(width);
    __builtin_memset(a, 0, pitch*(height + 2)*4*sizeof(float));
    for (unsigned y = 0; y < height; ++y)
        for (unsigned x = 0; x < width; ++x) {
            float *p = a + ((y + 1)*pitch + x + 1)*4;
            const float *v = image + 2*(y*w + x);
            p[0] = v[0]; p[1] = v[1]; p[2] = v[w]; p[3] = v[w+1];
        }
    const float *params = conv(a, b, packed, width, height, 4, 12);
    params = conv(b, a, params, width, height, 12, 12);
    params = conv(a, b, params, width, height, 12, 12);
    params = conv(b, a, params, width, height, 12, 12);
    conv(a, b, params, width, height, 12, 4);
    for (unsigned y = 0; y < height; ++y)
        for (unsigned x = 0; x < width; ++x) {
            const float *p = b + ((y + 1)*pitch + x + 1)*4;
            float *v = image + 2*(y*w + x);
            v[0] = p[0]; v[1] = p[1]; v[w] = p[2]; v[w+1] = p[3];
        }
    return 1;
}
