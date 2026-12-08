# Rust WASM Buffer validation

- ID: `wasm-buffer`
- Tags: buffer, wasm, simd
- Status: **shipped**
- Evidence scope: desktop microbench; limited app evidence
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/buffer-rust.js](../../packages/node/src/buffer-rust.js); [packages/node/app/buffer.wasm](../../packages/node/app/buffer.wasm)
- Related: [buffer-copy-views](buffer-copy-views.md), [wasm-sha256](wasm-sha256.md)

## Current conclusion

Guarded Rust validators are committed and enabled; the old timeline claim that they were uncommitted is obsolete.

## Hypothesis

SIMD validation may outweigh input-copy costs for medium/large buffers.

## Evidence

Historical 64 KB UTF-8 5.02× Chromium / 10.12× WebKit. Rust ASCII 71.6× / 54.8×, but a JS word scan already gave ~42× / 38×. Equals only 1.22× / 1.14× with early-exit regressions. iOS not run in the isolated trial; app benefit estimated in milliseconds. Current source guards 4 KB–1 MB and falls back while loading.

- [TIMELINE.md: wasm-buffer](../../TIMELINE.md#wasm-buffer)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

C port, 2026-10-09 ([log](../../benchmarks/LOG.md#2026-10-09--buffers-validators-in-c-against-the-rust-module-c-is_ascii-33-4-faster-rusts-is_utf8-5-35-faster),
`experiments/wasm-buffer-c`): the same ABI in C agrees on 7,104 cases; C's `is_ascii` (128 bytes a step) is 3.3–4×
faster than this module's (16 a step), while simdutf8's `is_utf8` stays 5–35% faster than a C lookup-algorithm port.
Exploratory, desktop only; the difference is the loop, not the language.
The loop then moved into the Rust module ([log](../../benchmarks/LOG.md#2026-10-09--rusts-is_ascii-128-bytes-a-step-as-fast-as-c-34-faster-than-before)):
`is_ascii` 1 MB 34 / 41 → 11 / 11 µs (Chromium / WebKit), as fast as C; `is_utf8` unchanged.
Tuning the C `is_utf8` ([log](../../benchmarks/LOG.md#2026-10-09--tuning-the-c-is_utf8-against-simdutf8-a-tie-in-webkit-within-4-in-chromium-c-ahead-on-ascii)):
with simdutf8's structure and its tables held in locals (Chromium otherwise rebuilt them in the loop), C ties Rust in
WebKit, is within ~4% in Chromium, and is 10–20% faster on ASCII (a 128-byte ASCII prefix loop). Same algorithm, same
speed; the Rust module stays.

## Decision

Committed in 240d957 (0.1.35), RUST_BUFFER=true; broad Rust comparison/search replacements were not justified.

## Revisit when

Validators become material in real profiles, or loading/copy cost changes.

## Next experiment

Count rustBufferAnswers and eligible byte volumes; benchmark early exits and malformed UTF-8 before widening the range.
