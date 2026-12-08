// Stands in for the file worker: owns the file's SyncAccessHandle and appends on request, while another thread
// reads the same file through File snapshots.
let handle
onmessage = async ({ data }) => {
  try {
    if (data.type === 'open') {
      const file = await (await navigator.storage.getDirectory()).getFileHandle(data.name)
      handle = await file.createSyncAccessHandle()
      postMessage({ type: 'opened', size: handle.getSize() })
    } else if (data.type === 'append') {
      const at = handle.getSize()
      handle.write(new Uint8Array(data.bytes), { at })
      handle.flush()
      postMessage({ type: 'appended', size: handle.getSize() })
    } else if (data.type === 'overwrite') {
      handle.write(new Uint8Array(data.bytes), { at: data.at })
      handle.flush()
      postMessage({ type: 'overwritten' })
    } else if (data.type === 'close') {
      handle?.close()
      handle = null
      postMessage({ type: 'closed' })
    }
  } catch (error) {
    postMessage({ type: 'error', error: `${error.name}: ${error.message}` })
  }
}
