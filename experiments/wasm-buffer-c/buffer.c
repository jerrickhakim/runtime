// buffer.wasm's validators in C, with the Rust module's ABI (packages/node/buffer-rs/src/lib.rs):
// allocate(len) → pointer, release(pointer, len), is_ascii(pointer, len), is_utf8(pointer, len).
// is_ascii checks 128 bytes a step; is_utf8 is the Keiser–Lemire "lookup" algorithm (Validating UTF-8 In Less Than
// One Instruction Per Byte, 2021), the one simdutf8 uses, on WebAssembly SIMD, with a 64-byte ASCII fast path and,
// as simdutf8's basic flavour, one look at the errors at the end.
#include <stdint.h>
#include <stddef.h>
#include <wasm_simd128.h>

extern unsigned char __heap_base;
static uintptr_t heap = 0;

// A bump allocator: buffer-rust.js keeps one scratch area and releases it only to take a bigger one.
__attribute__((export_name("allocate"))) uint8_t *allocate(size_t len) {
  if (!heap) heap = (uintptr_t)&__heap_base;
  uintptr_t at = (heap + 15) & ~(uintptr_t)15;
  uintptr_t end = at + len;
  size_t have = __builtin_wasm_memory_size(0) * 65536;
  if (end > have && __builtin_wasm_memory_grow(0, (end - have + 65535) / 65536) == (size_t)-1) return 0;
  heap = end;
  return (uint8_t *)at;
}

__attribute__((export_name("release"))) void release(uint8_t *ptr, size_t len) {
  // The last allocation is given back; anything else stays until the module goes.
  if ((uintptr_t)ptr + len == heap) heap = (uintptr_t)ptr;
}

// Whether any byte has its high bit set: a compare and all_true, as simdutf8 does, rather than bitmask, which
// costs several instructions on ARM (the Mac's and the iPhone's).
static inline int any_high(v128_t v) { return !wasm_i8x16_all_true(wasm_u8x16_lt(v, wasm_u8x16_splat(0x80))); }

__attribute__((export_name("is_ascii"))) int is_ascii(const uint8_t *ptr, size_t len) {
  size_t i = 0;
  for (; i + 128 <= len; i += 128) {
    v128_t x = wasm_v128_or(wasm_v128_or(wasm_v128_load(ptr + i), wasm_v128_load(ptr + i + 16)),
      wasm_v128_or(wasm_v128_load(ptr + i + 32), wasm_v128_load(ptr + i + 48)));
    v128_t y = wasm_v128_or(wasm_v128_or(wasm_v128_load(ptr + i + 64), wasm_v128_load(ptr + i + 80)),
      wasm_v128_or(wasm_v128_load(ptr + i + 96), wasm_v128_load(ptr + i + 112)));
    if (any_high(wasm_v128_or(x, y))) return 0;
  }
  for (; i + 16 <= len; i += 16) if (any_high(wasm_v128_load(ptr + i))) return 0;
  for (; i < len; i++) if (ptr[i] & 0x80) return 0;
  return 1;
}

// The error classes of the lookup algorithm.
#define TOO_SHORT (1 << 0)
#define TOO_LONG (1 << 1)
#define OVERLONG_3 (1 << 2)
#define TOO_LARGE (1 << 3)
#define SURROGATE (1 << 4)
#define OVERLONG_2 (1 << 5)
#define TOO_LARGE_1000 (1 << 6)
#define OVERLONG_4 (1 << 6)
#define TWO_CONTS (1 << 7)
#define CARRY (TOO_SHORT | TOO_LONG | TWO_CONTS)

// The lookup tables and constants, read from memory once a call: kept in locals, not rebuilt as constants inside the
// loop, which Chromium's compiler does each time they're used.
uint8_t repogo_utf8_tables[8][16] = {
  { TOO_LONG, TOO_LONG, TOO_LONG, TOO_LONG, TOO_LONG, TOO_LONG, TOO_LONG, TOO_LONG,
    TWO_CONTS, TWO_CONTS, TWO_CONTS, TWO_CONTS,
    TOO_SHORT | OVERLONG_2, TOO_SHORT, TOO_SHORT | OVERLONG_3 | SURROGATE, TOO_SHORT | TOO_LARGE | TOO_LARGE_1000 | OVERLONG_4 },
  { CARRY | OVERLONG_3 | OVERLONG_2 | OVERLONG_4, CARRY | OVERLONG_2, CARRY, CARRY, CARRY | TOO_LARGE,
    CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000,
    CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000,
    CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000 | SURROGATE,
    CARRY | TOO_LARGE | TOO_LARGE_1000, CARRY | TOO_LARGE | TOO_LARGE_1000 },
  { TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT,
    TOO_LONG | OVERLONG_2 | TWO_CONTS | OVERLONG_3 | TOO_LARGE_1000 | OVERLONG_4,
    TOO_LONG | OVERLONG_2 | TWO_CONTS | OVERLONG_3 | TOO_LARGE,
    TOO_LONG | OVERLONG_2 | TWO_CONTS | SURROGATE | TOO_LARGE, TOO_LONG | OVERLONG_2 | TWO_CONTS | SURROGATE | TOO_LARGE,
    TOO_SHORT, TOO_SHORT, TOO_SHORT, TOO_SHORT },
  { 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0xf0 - 1, 0xe0 - 1, 0xc0 - 1 },
  { 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f },
  { 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x60 },
  { 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70, 0x70 },
  { 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80 },
};
struct constants { v128_t byte_1_high, byte_1_low, byte_2_high, max, low_nibble, third, fourth, high; };

// The errors in `input`, whose 3 bytes before are the end of `previous`.
static inline v128_t check_block(const struct constants *k, v128_t input, v128_t previous) {
  v128_t prev1 = wasm_i8x16_shuffle(previous, input, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30);
  v128_t prev2 = wasm_i8x16_shuffle(previous, input, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29);
  v128_t prev3 = wasm_i8x16_shuffle(previous, input, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28);
  v128_t special = wasm_v128_and(
    wasm_v128_and(wasm_i8x16_swizzle(k->byte_1_high, wasm_u8x16_shr(prev1, 4)),
      wasm_i8x16_swizzle(k->byte_1_low, wasm_v128_and(prev1, k->low_nibble))),
    wasm_i8x16_swizzle(k->byte_2_high, wasm_u8x16_shr(input, 4)));
  // A third or fourth byte of a sequence must be a continuation: that's where TWO_CONTS is expected.
  v128_t third = wasm_u8x16_sub_sat(prev2, k->third);
  v128_t fourth = wasm_u8x16_sub_sat(prev3, k->fourth);
  v128_t must23 = wasm_v128_and(wasm_v128_or(third, fourth), k->high);
  return wasm_v128_xor(must23, special);
}

// Non-zero where the block's last bytes start a sequence it doesn't finish.
static inline v128_t incomplete(const struct constants *k, v128_t input) {
  return wasm_u8x16_sub_sat(input, k->max);
}

__attribute__((export_name("is_utf8"))) int is_utf8(const uint8_t *ptr, size_t len) {
  const struct constants k = { wasm_v128_load(repogo_utf8_tables[0]), wasm_v128_load(repogo_utf8_tables[1]), wasm_v128_load(repogo_utf8_tables[2]),
    wasm_v128_load(repogo_utf8_tables[3]), wasm_v128_load(repogo_utf8_tables[4]), wasm_v128_load(repogo_utf8_tables[5]), wasm_v128_load(repogo_utf8_tables[6]),
    wasm_v128_load(repogo_utf8_tables[7]) };
  v128_t error = wasm_i64x2_splat(0);
  v128_t previous = wasm_i64x2_splat(0);
  v128_t previous_incomplete = wasm_i64x2_splat(0);
  size_t i = 0;
  // The ASCII before the first other byte, with nothing to carry: the common case for source code.
  for (; i + 128 <= len; i += 128) {
    v128_t x = wasm_v128_or(wasm_v128_or(wasm_v128_load(ptr + i), wasm_v128_load(ptr + i + 16)),
      wasm_v128_or(wasm_v128_load(ptr + i + 32), wasm_v128_load(ptr + i + 48)));
    v128_t y = wasm_v128_or(wasm_v128_or(wasm_v128_load(ptr + i + 64), wasm_v128_load(ptr + i + 80)),
      wasm_v128_or(wasm_v128_load(ptr + i + 96), wasm_v128_load(ptr + i + 112)));
    if (any_high(wasm_v128_or(x, y))) break;
  }
  // The 16 bytes before i, ASCII when there are any (or none, at the start).
  if (i) previous = wasm_v128_load(ptr + i - 16);
  for (; i + 64 <= len; i += 64) {
    v128_t a = wasm_v128_load(ptr + i), b = wasm_v128_load(ptr + i + 16);
    v128_t c = wasm_v128_load(ptr + i + 32), d = wasm_v128_load(ptr + i + 48);
    if (!any_high(wasm_v128_or(wasm_v128_or(a, b), wasm_v128_or(c, d)))) {
      // All ASCII: only a sequence left open before it is an error.
      error = wasm_v128_or(error, previous_incomplete);
    } else {
      error = wasm_v128_or(error, check_block(&k, a, previous));
      error = wasm_v128_or(error, check_block(&k, b, a));
      error = wasm_v128_or(error, check_block(&k, c, b));
      error = wasm_v128_or(error, check_block(&k, d, c));
      previous_incomplete = incomplete(&k, d);
    }
    previous = d;
  }
  for (; i + 16 <= len; i += 16) {
    v128_t a = wasm_v128_load(ptr + i);
    error = wasm_v128_or(error, check_block(&k, a, previous));
    previous_incomplete = incomplete(&k, a);
    previous = a;
  }
  if (i < len) {
    // The rest, padded with ASCII zeros.
    uint8_t rest[16] = {0};
    for (size_t j = 0; i + j < len; j++) rest[j] = ptr[i + j];
    v128_t a = wasm_v128_load(rest);
    error = wasm_v128_or(error, check_block(&k, a, previous));
    previous_incomplete = incomplete(&k, a);
  }
  error = wasm_v128_or(error, previous_incomplete);
  return !wasm_v128_any_true(error);
}
