// An in-memory file store: write, append, read, stat. Test-only (wasm-file-service finding).
//
// One request at a time, through a fixed control block and request area in linear memory. The same `handle()`
// runs called directly (variant 3) or by a service worker sharing this memory (variant 4). File bytes live in
// power-of-two blocks; an append that outgrows its block moves to one at least twice as large, so a file built
// from n appends copies O(size) bytes in total, not O(size × n).
#![no_std]

use core::arch::wasm32;
use core::ptr::{addr_of_mut, copy_nonoverlapping};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    wasm32::unreachable()
}

// Control words (Int32), shared with JS: see protocol.js.
#[allow(dead_code)]
const STATE: usize = 0; // 1 request posted, 2 answered (caller-owned again)
const OP: usize = 2;
const PATH_LEN: usize = 3;
const DATA_LEN: usize = 4;
const RESULT: usize = 5; // >= 0: size / bytes; < 0: -errno
const PTR: usize = 6; // read: where the file's bytes are (valid until the next request)
const LEN: usize = 7;
const HEAP_USED: usize = 8;
const FILES: usize = 9;

const OP_WRITE: i32 = 1;
const OP_APPEND: i32 = 2;
const OP_READ: i32 = 3;
const OP_STAT: i32 = 4;
const OP_RESET: i32 = 5;
const OP_CRASH: i32 = 90; // tests only: a trap, as a bug would cause

const ENOENT: i32 = -2;
const E2BIG: i32 = -7;
const EINVAL: i32 = -22;
const ENFILE: i32 = -23;
const ENOSPC: i32 = -28;
const ENAMETOOLONG: i32 = -36;

pub const PATH_MAX: usize = 4096;
pub const DATA_MAX: usize = 4 << 20;
const SLOTS: usize = 32768; // open addressing, at most half full
const MAX_FILES: usize = SLOTS / 2;
const MIN_CLASS: u32 = 4;
const MAX_CLASS: u32 = 30;

#[derive(Clone, Copy)]
struct Slot {
    generation: u32, // live only when equal to State.generation + 1: a reset clears every slot at once
    hash: u32,
    path: u32,
    path_len: u32,
    data: u32,
    len: u32,
    class: u32, // 0: no block (empty file)
}

struct State {
    control: [i32; 16],
    request: [u8; PATH_MAX + DATA_MAX],
    slots: [Slot; SLOTS],
    generation: u32,
    files: u32,
    free: [u32; 32], // per class: first free block; a free block's first word is the next
    heap_start: u32,
    heap_top: u32,
}

static mut S: State = State {
    control: [0; 16],
    request: [0; PATH_MAX + DATA_MAX],
    slots: [Slot { generation: 0, hash: 0, path: 0, path_len: 0, data: 0, len: 0, class: 0 }; SLOTS],
    generation: 0, // all zero, so the state stays in .bss rather than a 5 MiB data segment
    files: 0,
    free: [0; 32],
    heap_start: 0,
    heap_top: 0,
};

extern "C" {
    static __heap_base: u8;
}

fn state() -> &'static mut State {
    unsafe { &mut *addr_of_mut!(S) }
}

#[no_mangle]
pub extern "C" fn control_ptr() -> *mut i32 {
    state().control.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn request_ptr() -> *mut u8 {
    state().request.as_mut_ptr()
}

fn class_for(n: usize) -> u32 {
    let n = n.max(1 << MIN_CLASS);
    usize::BITS - (n - 1).leading_zeros()
}

impl State {
    fn alloc(&mut self, class: u32) -> Option<u32> {
        if class > MAX_CLASS {
            return None;
        }
        let head = self.free[class as usize];
        if head != 0 {
            self.free[class as usize] = unsafe { *(head as *const u32) };
            return Some(head);
        }
        if self.heap_start == 0 {
            self.heap_start = ((unsafe { &__heap_base } as *const u8 as u32) + 15) & !15;
            self.heap_top = self.heap_start;
        }
        let size = 1u64 << class;
        let end = self.heap_top as u64 + size;
        let have = (wasm32::memory_size(0) as u64) << 16;
        if end > have {
            let pages = ((end - have + 0xffff) >> 16) as usize;
            if wasm32::memory_grow(0, pages) == usize::MAX {
                return None;
            }
        }
        let block = self.heap_top;
        self.heap_top = end as u32;
        Some(block)
    }

    fn release(&mut self, block: u32, class: u32) {
        if class == 0 {
            return;
        }
        unsafe { *(block as *mut u32) = self.free[class as usize] };
        self.free[class as usize] = block;
    }

    // The slot for `path`, made if `create`. Err: -errno.
    fn find(&mut self, path_len: usize, create: bool) -> Result<usize, i32> {
        let path = &self.request[..path_len];
        let mut hash: u32 = 0x811c9dc5;
        for &b in path {
            hash = (hash ^ b as u32).wrapping_mul(0x01000193);
        }
        let mut i = hash as usize & (SLOTS - 1);
        loop {
            let slot = self.slots[i];
            if slot.generation != self.generation.wrapping_add(1) {
                break;
            }
            if slot.hash == hash && slot.path_len as usize == path_len {
                let stored = unsafe { core::slice::from_raw_parts(slot.path as *const u8, path_len) };
                if stored == path {
                    return Ok(i);
                }
            }
            i = (i + 1) & (SLOTS - 1);
        }
        if !create {
            return Err(ENOENT);
        }
        if self.files as usize >= MAX_FILES {
            return Err(ENFILE);
        }
        let class = class_for(path_len);
        let block = self.alloc(class).ok_or(ENOSPC)?;
        unsafe { copy_nonoverlapping(self.request.as_ptr(), block as *mut u8, path_len) };
        self.slots[i] = Slot { generation: self.generation.wrapping_add(1), hash, path: block, path_len: path_len as u32, data: 0, len: 0, class: 0 };
        self.files += 1;
        Ok(i)
    }

    fn write(&mut self, path_len: usize, n: usize, append: bool) -> Result<i32, i32> {
        let i = self.find(path_len, true)?;
        let slot = self.slots[i];
        let capacity = if slot.class == 0 { 0 } else { 1usize << slot.class };
        let source = unsafe { self.request.as_ptr().add(path_len) };
        let start = if append { slot.len as usize } else { 0 };
        let need = start + n;
        if need > u32::MAX as usize >> 2 {
            return Err(ENOSPC);
        }
        let (mut data, mut class) = (slot.data, slot.class);
        // Keep the block if it fits; an overwrite also gives up a block more than twice what it needs.
        let keep = need <= capacity && (append || capacity <= 2 * need.max(1 << MIN_CLASS));
        if !keep {
            if need == 0 {
                self.release(data, class);
                data = 0;
                class = 0;
            } else {
                let wanted = class_for(if append { need.max(2 * capacity) } else { need });
                let block = self.alloc(wanted).ok_or(ENOSPC)?;
                if start > 0 {
                    unsafe { copy_nonoverlapping(data as *const u8, block as *mut u8, start) };
                }
                self.release(data, class);
                data = block;
                class = wanted;
            }
        }
        if n > 0 {
            unsafe { copy_nonoverlapping(source, (data as usize + start) as *mut u8, n) };
        }
        self.slots[i] = Slot { data, class, len: need as u32, ..slot };
        Ok(need as i32)
    }

    fn reset(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        if self.generation == u32::MAX {
            self.generation = 0; // + 1 must not be 0, which every unused slot holds
        }
        self.files = 0;
        self.free = [0; 32];
        self.heap_top = self.heap_start;
    }
}

// Answers the request in the control block. Never blocks; the caller (JS) owns waiting and notifying.
#[no_mangle]
pub extern "C" fn handle() {
    let s = state();
    let op = s.control[OP];
    let path_len = s.control[PATH_LEN] as usize;
    let data_len = s.control[DATA_LEN] as usize;
    s.control[PTR] = 0;
    s.control[LEN] = 0;
    let result = if path_len > PATH_MAX {
        Err(ENAMETOOLONG)
    } else if data_len > DATA_MAX {
        Err(E2BIG)
    } else {
        match op {
            OP_WRITE | OP_APPEND => s.write(path_len, data_len, op == OP_APPEND),
            OP_READ | OP_STAT => s.find(path_len, false).map(|i| {
                let slot = s.slots[i];
                if op == OP_READ {
                    s.control[PTR] = slot.data as i32;
                    s.control[LEN] = slot.len as i32;
                }
                slot.len as i32
            }),
            OP_RESET => {
                s.reset();
                Ok(0)
            }
            OP_CRASH => wasm32::unreachable(),
            _ => Err(EINVAL),
        }
    };
    s.control[RESULT] = match result {
        Ok(v) => v,
        Err(e) => e,
    };
    s.control[HEAP_USED] = (s.heap_top - s.heap_start) as i32;
    s.control[FILES] = s.files as i32;
}
