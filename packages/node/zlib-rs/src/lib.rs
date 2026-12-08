// zlib's one-shot calls for the runtime (packages/node/src/zlib.js): the whole input in, the whole output out.
// Single-threaded, as the runtime's worker is. The caller allocates the input here, copies it in, calls transform,
// copies the output out, and releases both. A null result means the input or format failed; the caller then asks
// pako, which gives Node's error.
use flate2::read::{DeflateDecoder, MultiGzDecoder, ZlibDecoder};
use flate2::write::{DeflateEncoder, GzEncoder, ZlibEncoder};
use flate2::Compression;
use std::io::{Read, Write};

static mut OUTPUT_LEN: usize = 0;

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

#[no_mangle]
pub unsafe extern "C" fn output_len() -> usize {
    OUTPUT_LEN
}

// Formats: 0 gzip, 1 zlib (deflate), 2 raw deflate.
fn encode(input: &[u8], format: u32, level: u32) -> std::io::Result<Vec<u8>> {
    let level = Compression::new(level);
    match format {
        0 => { let mut e = GzEncoder::new(Vec::new(), level); e.write_all(input)?; e.finish() }
        1 => { let mut e = ZlibEncoder::new(Vec::new(), level); e.write_all(input)?; e.finish() }
        _ => { let mut e = DeflateEncoder::new(Vec::new(), level); e.write_all(input)?; e.finish() }
    }
}

// Gzip reads every member, as Node's gunzip does with members joined one after another.
fn decode(input: &[u8], format: u32) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    match format {
        0 => MultiGzDecoder::new(input).read_to_end(&mut out)?,
        1 => ZlibDecoder::new(input).read_to_end(&mut out)?,
        _ => DeflateDecoder::new(input).read_to_end(&mut out)?,
    };
    Ok(out)
}

#[no_mangle]
pub unsafe extern "C" fn transform(ptr: *const u8, len: usize, format: u32, decompress: u32, level: u32) -> *mut u8 {
    let input = std::slice::from_raw_parts(ptr, len);
    let result = if decompress != 0 { decode(input, format) } else { encode(input, format, level) };
    match result {
        Ok(bytes) => { OUTPUT_LEN = bytes.len(); Box::into_raw(bytes.into_boxed_slice()) as *mut u8 }
        Err(_) => { OUTPUT_LEN = 0; std::ptr::null_mut() }
    }
}
