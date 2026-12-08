#!/bin/sh
# Builds buffer-c.wasm from buffer.c: Apple's clang for the object, the Rust nightly toolchain's wasm-ld to link.
set -e
cd "$(dirname "$0")"
# Rust's own lld, in its wasm flavour (rustup's stable toolchain has it).
LD="${RUST_LLD:-$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld | head -1)}"
clang --target=wasm32 ${OPT:--O3} -msimd128 -nostdlib -ffreestanding -fno-builtin -c buffer.c -o /tmp/buffer-c.o
"$LD" -flavor wasm --no-entry --strip-all --export-dynamic -o "${OUT_WASM:-buffer-c.wasm}" /tmp/buffer-c.o
ls -l "${OUT_WASM:-buffer-c.wasm}"
