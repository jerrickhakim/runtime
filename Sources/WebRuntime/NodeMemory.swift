import Darwin
import Foundation

/// The app's memory as iOS counts it against the app, for the log lines around a server's web process. A web view's
/// pages run in WebKit's own process, whose memory the app can't read; the app's footprint and what iOS still allows it
/// show how close the phone is to ending processes, and a memory warning comes before WebKit's process is ended.
enum NodeMemory {
  /// The app's footprint (what jetsam counts) in bytes, or nil if the kernel doesn't say.
  static func footprint() -> UInt64? {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
    }
    return result == KERN_SUCCESS ? info.phys_footprint : nil
  }

  /// How much more the app may use before iOS ends it, in bytes; nil off iOS, where there's no such limit.
  static func available() -> UInt64? {
    #if os(iOS)
    return UInt64(os_proc_available_memory())
    #else
    return nil
    #endif
  }

  /// "app memory 812 MB, 1203 MB available", or as much of it as is known.
  static var summary: String {
    let used = footprint().map { "app memory \(megabytes($0)) MB" } ?? "app memory unknown"
    return available().map { "\(used), \(megabytes($0)) MB available" } ?? used
  }

  private static func megabytes(_ bytes: UInt64) -> UInt64 { bytes / 1_048_576 }
}
