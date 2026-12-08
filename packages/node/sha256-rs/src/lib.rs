// createHash('sha256') for the runtime (packages/node/src/crypto.js). Single-threaded, as the runtime's worker is.
// The caller holds each hash's state by its address: hash_new, hash_update with input it copied here, hash_clone for
// copy(), and hash_finish (which frees the state and returns the 32-byte digest to release) or hash_free.
use sha2::{Digest, Sha256};

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

#[no_mangle]
pub extern "C" fn hash_new() -> *mut Sha256 {
    Box::into_raw(Box::new(Sha256::new()))
}

#[no_mangle]
pub unsafe extern "C" fn hash_update(state: *mut Sha256, ptr: *const u8, len: usize) {
    (*state).update(std::slice::from_raw_parts(ptr, len));
}

#[no_mangle]
pub unsafe extern "C" fn hash_clone(state: *const Sha256) -> *mut Sha256 {
    Box::into_raw(Box::new((*state).clone()))
}

#[no_mangle]
pub unsafe extern "C" fn hash_free(state: *mut Sha256) {
    drop(Box::from_raw(state));
}

#[no_mangle]
pub unsafe extern "C" fn hash_finish(state: *mut Sha256) -> *mut u8 {
    let hash = *Box::from_raw(state);
    Box::into_raw(hash.finalize().to_vec().into_boxed_slice()) as *mut u8
}
