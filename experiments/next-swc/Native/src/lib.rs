use std::{ffi::{CString, c_char}, panic::{catch_unwind, AssertUnwindSafe}, sync::Arc};
use next_custom_transforms::chain_transforms::{TransformOptions, custom_before_pass};
use swc_core::{
    base::{Compiler, HandlerOpts, try_with_handler},
    common::{FileName, FilePathMapping, GLOBALS, Mark, SourceMap, comments::SingleThreadedComments, errors::ColorConfig},
    ecma::ast::noop_pass,
};

#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn transform(source: &str, options: &[u8]) -> Result<String, String> {
    let mut options: serde_json::Map<String, serde_json::Value> = serde_json::from_slice(options).map_err(|e| e.to_string())?;
    // The standalone compiler receives all configuration from its caller, never the device filesystem.
    options.insert("swcrc".into(), false.into());
    options.insert("configFile".into(), false.into());
    if options.get("jsc").and_then(|v| v.pointer("/experimental/plugins")).and_then(|v| v.as_array()).is_some_and(|v| !v.is_empty()) {
        return Err("SWC plugins are not supported by this standalone compiler".into());
    }
    let mut opts: TransformOptions = serde_json::from_value(options.into()).map_err(|e| e.to_string())?;
    let c = Compiler::new(Arc::new(SourceMap::new(FilePathMapping::empty())));
    let output = try_with_handler(c.cm.clone(), HandlerOpts { color: ColorConfig::Never, skip_filename: false }, |handler| {
        GLOBALS.set(&Default::default(), || {
            let unresolved_mark = Mark::new();
            opts.swc.unresolved_mark = Some(unresolved_mark);
            let filename = if opts.swc.filename.is_empty() { FileName::Anon } else { FileName::Real(opts.swc.filename.clone().into()) };
            let fm = c.cm.new_source_file(filename.into(), source.to_owned());
            let comments = SingleThreadedComments::default();
            c.process_js_with_custom_pass(fm.clone(), None, handler, &opts.swc, comments.clone(), |_| {
                custom_before_pass(c.cm.clone(), fm, &opts, comments, Default::default(), unresolved_mark, Default::default())
            }, |_| noop_pass())
        })
    }).map_err(|e| e.to_pretty_error().to_string())?;
    // Straight to the JSON the caller gets: no intermediate Value.
    serde_json::to_string(&output).map_err(|e| e.to_string())
}

/// The caller owns the returned JSON string and must release it with next_swc_free.
/// Source and options point to their stated readable lengths for the duration of this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn next_swc_transform(input: *const u8, length: usize, options: *const u8, options_length: usize) -> *mut c_char {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if (input.is_null() && length != 0) || options.is_null() { return Err("null request".into()); }
        let bytes = if length == 0 { &[] } else { unsafe { std::slice::from_raw_parts(input, length) } };
        let source = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
        transform(source, unsafe { std::slice::from_raw_parts(options, options_length) })
    }));
    let json = match result {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => serde_json::json!({"error": error}).to_string(),
        Err(_) => serde_json::json!({"error": "compiler panicked"}).to_string(),
    };
    CString::new(json).expect("JSON escapes NUL").into_raw()
}

/// Accepts only a pointer returned by next_swc_transform, at most once; null is allowed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn next_swc_free(output: *mut c_char) {
    if !output.is_null() { drop(unsafe { CString::from_raw(output) }); }
}
