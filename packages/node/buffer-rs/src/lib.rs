// Private synchronous ABI. buffer-rust.js owns the scratch allocation and bounds.
use std::arch::wasm32::*;
#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}
#[no_mangle]
pub unsafe extern "C" fn is_ascii(ptr: *const u8, len: usize) -> bool {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let mut i = 0;
    // 128 bytes a step, their high bits OR-ed into one test: 3-4x the 16-byte loop (experiments/wasm-buffer-c).
    let at = |offset: usize| v128_load(ptr.add(offset) as *const v128);
    while i + 128 <= len {
        let x = v128_or(v128_or(at(i), at(i + 16)), v128_or(at(i + 32), at(i + 48)));
        let y = v128_or(v128_or(at(i + 64), at(i + 80)), v128_or(at(i + 96), at(i + 112)));
        if i8x16_bitmask(v128_or(x, y)) != 0 { return false; }
        i += 128;
    }
    while i + 16 <= len {
        if i8x16_bitmask(v128_load(ptr.add(i) as *const v128)) != 0 { return false; }
        i += 16;
    }
    bytes[i..].is_ascii()
}
#[no_mangle]
pub unsafe extern "C" fn is_utf8(ptr: *const u8, len: usize) -> bool {
    simdutf8::basic::from_utf8(std::slice::from_raw_parts(ptr, len)).is_ok()
}
