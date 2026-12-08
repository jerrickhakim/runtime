package app.repogo.runtimelab

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructStat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream

/// Sources/NodeFS/NodeFS.swift on Android: Node's fs for the runtime's worker, which calls these routes with
/// synchronous XHRs. The same routes and answers: `Stats` fields, dirents, the errno name as the error, `tree`,
/// `sources`, `tree-light`, `list`, `pack`, `pack-folder`, `batch` and `persist`. The runtime's `/` is the site
/// root, and no path leaves it, through `..` or a symlink. No stored answers (NodeFSStore): every folder is read live.
object NodeFS {
    const val PREFIX = "/__repogo/node/fs/"
    const val PACK_LIMIT = 32 shl 20
    const val PACK_FILE_LIMIT = 4 shl 20
    private val skippedSources = setOf("node_modules", ".next", ".git")
    private val batchOps = setOf("tree", "list", "pack", "pack-folder")

    /// One answer: a body, then a file whose bytes follow it.
    class Response(val status: Int, val contentType: String, val body: ByteArray, val file: File? = null)

    class FSError(val code: String) : Exception(code) {
        val status: Int get() = when (code) {
            "ENOENT", "ENOTDIR" -> 404
            "EACCES", "EPERM" -> 403
            "EFBIG" -> 413
            else -> 400
        }
    }

    private fun errno(value: Int) = FSError(when (value) {
        OsConstants.ENOENT -> "ENOENT"
        OsConstants.ENOTDIR -> "ENOTDIR"
        OsConstants.EISDIR -> "EISDIR"
        OsConstants.EACCES -> "EACCES"
        OsConstants.EPERM -> "EPERM"
        OsConstants.ELOOP -> "ELOOP"
        OsConstants.EINVAL -> "EINVAL"
        OsConstants.ENAMETOOLONG -> "ENAMETOOLONG"
        OsConstants.EFBIG -> "EFBIG"
        else -> "EIO"
    })

    private fun text(status: Int, message: String) = Response(status, "text/plain; charset=utf-8", message.toByteArray())
    private fun json(body: String) = Response(200, "application/json", body.toByteArray())
    private fun failure(error: Throwable): Response = when (error) {
        is FSError -> Response(error.status, "application/json", "{\"code\":\"${error.code}\"}".toByteArray())
        is ErrnoException -> failure(errno(error.errno))
        else -> Response(400, "application/json", "{\"code\":\"EIO\"}".toByteArray())
    }

    /// The path and query of a request target, the query's values percent-decoded (`+` stays `+`, as URLComponents keeps it).
    fun split(target: String): Pair<String, Map<String, String>> {
        val mark = target.indexOf('?')
        val path = if (mark < 0) target else target.substring(0, mark)
        val query = HashMap<String, String>()
        if (mark >= 0) for (pair in target.substring(mark + 1).split('&')) {
            if (pair.isEmpty()) continue
            val equals = pair.indexOf('=')
            val name = decode(if (equals < 0) pair else pair.substring(0, equals))
            if (!query.containsKey(name)) query[name] = if (equals < 0) "" else decode(pair.substring(equals + 1))
        }
        return decode(path) to query
    }

    private fun decode(text: String): String {
        if (!text.contains('%')) return text
        val out = ByteArrayOutputStream(text.length)
        var index = 0
        while (index < text.length) {
            val char = text[index]
            if (char == '%' && index + 2 < text.length) {
                val value = text.substring(index + 1, index + 3).toIntOrNull(16)
                if (value != null) { out.write(value); index += 3; continue }
            }
            out.write(char.toString().toByteArray())
            index++
        }
        return out.toString(Charsets.UTF_8.name())
    }

    /// The answer for a `/__repogo/node/fs/…` target, or null for any other path.
    fun handle(method: String, target: String, body: ByteArray, root: File): Response? {
        if (!target.startsWith(PREFIX)) return null
        val (path, query) = split(target)
        if (path == PREFIX + "batch") return if (method == "POST") batch(body, root) else text(405, "Only POST is served here")
        if (path.startsWith(PREFIX + "persist/")) {
            if (method != "POST") return text(405, "Only POST is served here")
            val site = try { site(root) } catch (error: Throwable) { return failure(error) }
            val op = path.removePrefix(PREFIX + "persist/")
            if (op == "batch") return persistBatch(body, site)
            return persistOne(op, query["path"] ?: "", query["append"] == "1", query["to"], body, site)
        }
        if (method != "GET" && method != "HEAD") return text(405, "Only GET is served here")
        return respond(path.removePrefix(PREFIX), query["path"] ?: "", root)
    }

    fun respond(op: String, path: String, root: File): Response = try {
        val site = site(root)
        when (op) {
            "stat" -> json(statJSON(info(locate(path, site, true), true)))
            "lstat" -> json(statJSON(info(locate(path, site, false), false)))
            "readdir" -> {
                val folder = locate(path, site, true)
                val out = StringBuilder("[")
                for ((index, entry) in entries(folder).withIndex()) {
                    if (index > 0) out.append(',')
                    out.append("{\"name\":").append(quote(entry.first)).append(",\"type\":\"").append(entry.second).append("\"}")
                }
                json(out.append(']').toString())
            }
            "realpath" -> {
                val url = locate(path, site, true)
                json("{\"path\":${quote(runtimePath(url, site))}}")
            }
            "read" -> {
                val url = locate(path, site, true)
                val stat = info(url, true)
                if (!OsConstants.S_ISREG(stat.st_mode)) throw FSError("EISDIR")
                Response(200, "application/octet-stream", ByteArray(0), File(url))
            }
            "readlink" -> {
                val url = locate(path, site, false)
                if (!OsConstants.S_ISLNK(info(url, false).st_mode)) throw FSError("EINVAL")
                val target = Os.readlink(url)
                if (!target.startsWith("/")) json("{\"path\":${quote(target)}}")
                else {
                    val resolved = standardize(target)
                    if (!within(site, resolved)) throw FSError("EACCES")
                    json("{\"path\":${quote(runtimePath(resolved, site))}}")
                }
            }
            "tree", "sources", "tree-light", "list" -> {
                val url = locate(path, site, true)
                val top = runtimePath(url, site)
                val out = StringBuilder(1 shl 16).append('[')
                treeEntry(out, top, info(url, false), null, false)
                collectTree(url, top, site, if (op == "sources") skippedSources else emptySet(),
                    if (op == "tree-light") setOf("node_modules") else emptySet(), op != "list", out)
                Response(200, "application/json", out.append(']').toString().toByteArray())
            }
            "pack", "pack-folder" -> {
                val url = locate(path, site, true)
                Response(200, "application/octet-stream", pack(url, runtimePath(url, site), op == "pack"))
            }
            else -> text(404, "Not found")
        }
    } catch (error: Throwable) { failure(error) }

    /// `batch`, POST: a JSON array of `[op, path]` (`batchOps`); each answer follows as its status and length (4 bytes
    /// each, big-endian), then its bytes.
    private fun batch(body: ByteArray, root: File): Response {
        val requests = try { JSONArray(String(body)) } catch (error: Throwable) { return text(400, "Expected [[op, path]]") }
        val out = ByteArrayOutputStream(1 shl 20)
        fun append(status: Int, bytes: ByteArray, file: File? = null) {
            val extra = file?.readBytes()
            val length = bytes.size + (extra?.size ?: 0)
            out.write(int32(status)); out.write(int32(length)); out.write(bytes)
            if (extra != null) out.write(extra)
        }
        for (index in 0 until requests.length()) {
            val request = requests.optJSONArray(index)
            if (request == null || request.length() != 2 || request.optString(0) !in batchOps) {
                append(400, "{\"code\":\"EINVAL\"}".toByteArray()); continue
            }
            val answer = respond(request.getString(0), request.getString(1), root)
            try { append(answer.status, answer.body, answer.file) }
            catch (error: Throwable) { append(500, "{\"code\":\"EIO\"}".toByteArray()) }
        }
        return Response(200, "application/octet-stream", out.toByteArray())
    }

    private fun int32(value: Int) = byteArrayOf((value ushr 24).toByte(), (value ushr 16).toByte(), (value ushr 8).toByte(), value.toByte())

    /// `persist/batch`: copies framed as a 4-byte length, a JSON header `{"op","path","append"?,"to"?}`, a 4-byte
    /// length, the bytes. Answers each copy's status.
    private fun persistBatch(body: ByteArray, site: String): Response {
        var offset = 0
        val statuses = ArrayList<Int>()
        fun length(): Int? {
            if (offset + 4 > body.size) return null
            val value = ((body[offset].toInt() and 255) shl 24) or ((body[offset + 1].toInt() and 255) shl 16) or
                ((body[offset + 2].toInt() and 255) shl 8) or (body[offset + 3].toInt() and 255)
            offset += 4
            return value
        }
        while (offset < body.size) {
            val headerLength = length() ?: return text(400, "Invalid batch")
            if (offset + headerLength > body.size) return text(400, "Invalid batch")
            val header = try { JSONObject(String(body, offset, headerLength)) } catch (error: Throwable) { return text(400, "Invalid batch") }
            offset += headerLength
            val bodyLength = length() ?: return text(400, "Invalid batch")
            if (offset + bodyLength > body.size) return text(400, "Invalid batch")
            val one = body.copyOfRange(offset, offset + bodyLength)
            offset += bodyLength
            val op = header.optString("op"); val path = header.optString("path")
            statuses += persistOne(op, path, header.optBoolean("append", false), if (header.has("to")) header.getString("to") else null, one, site).status
        }
        return json(statuses.joinToString(",", "[", "]"))
    }

    private fun persistOne(op: String, path: String, append: Boolean, to: String?, body: ByteArray, site: String): Response { return try {
        val file = File(persisted(path, site))
        when (op) {
            "write" -> {
                file.parentFile?.mkdirs()
                FileOutputStream(file, append).use { it.write(body) }
            }
            "mkdir" -> file.mkdirs()
            "rm" -> if (exists(file.path)) file.deleteRecursively()
            "rename" -> {
                val destination = File(persisted(to ?: "", site))
                destination.parentFile?.mkdirs()
                val existing = try { Os.lstat(destination.path) } catch (error: ErrnoException) { null }
                if (existing != null && OsConstants.S_ISDIR(existing.st_mode)) destination.deleteRecursively()
                Os.rename(file.path, destination.path)
            }
            else -> return text(404, "Not found")
        }
        json("{}")
    } catch (error: Throwable) { failure(error) } }

    private fun exists(path: String) = try { Os.lstat(path); true } catch (error: ErrnoException) { false }

    fun isPersisted(path: String) = listOf("/.next/cache/", "/.next/dev/cache/", "/.next/static/", "/.next/dev/static/",
        "/node_modules/.vite/", "/node_modules/.cache/repogo/").any { "$path/".contains(it) }

    private fun persisted(path: String, site: String): String {
        if (!path.startsWith("/") || path.contains('\u0000') || !isPersisted(path) ||
            path.split('/').any { it == ".." || it == "." }) throw FSError("EACCES")
        var folder = site
        val parts = path.split('/').filter { it.isNotEmpty() }
        for (part in parts.dropLast(1)) {
            folder = "$folder/$part"
            val found = try { Os.lstat(folder) } catch (error: ErrnoException) { null }
            if (found != null && OsConstants.S_ISLNK(found.st_mode)) throw FSError("EACCES")
        }
        return site + path
    }

    /// The project folder's real path, resolved once per folder rather than on every request.
    private val sites = java.util.concurrent.ConcurrentHashMap<String, String>()
    private fun site(root: File): String = sites[root.path] ?: real(root.path).also { sites[root.path] = it }

    private fun statJSON(stat: StructStat): String =
        StringBuilder(64).append("{\"mode\":").append(stat.st_mode).append(",\"size\":").append(stat.st_size)
            .append(",\"mtimeMs\":").also { appendMtime(it, stat) }.append('}').toString()

    /// mtimeMs, whole milliseconds then the nanoseconds' remainder as decimals: no floating-point formatting.
    private fun appendMtime(out: StringBuilder, stat: StructStat) {
        val nanos = stat.st_mtim.tv_nsec
        out.append(stat.st_mtim.tv_sec * 1000 + nanos / 1_000_000)
        var rest = nanos % 1_000_000
        if (rest == 0L) return
        out.append('.')
        var digit = 100_000L
        while (rest > 0) { out.append(('0' + (rest / digit).toInt())); rest %= digit; digit /= 10 }
    }

    private fun treeEntry(out: StringBuilder, path: String, stat: StructStat, link: String?, outside: Boolean) {
        out.append("{\"path\":"); appendQuoted(out, path)
        out.append(",\"mode\":").append(stat.st_mode).append(",\"size\":").append(stat.st_size).append(",\"mtimeMs\":")
        appendMtime(out, stat)
        if (link != null) { out.append(",\"link\":"); appendQuoted(out, link) }
        if (outside) out.append(",\"outside\":true")
        out.append('}')
    }

    private fun child(path: String, name: String) = (if (path == "/") "" else path) + "/" + name

    private fun collectTree(folder: String, path: String, site: String, skipping: Set<String>, pruning: Set<String>,
        deep: Boolean, out: StringBuilder) {
        for (name in names(folder)) {
            val full = "$folder/$name"
            val stat = try { Os.lstat(full) } catch (error: ErrnoException) { throw errno(error.errno) }
            val inside = child(path, name)
            when {
                OsConstants.S_ISLNK(stat.st_mode) -> {
                    val target = Os.readlink(full)
                    out.append(',')
                    when {
                        !target.startsWith("/") -> treeEntry(out, inside, stat, target, false)
                        within(site, standardize(target)) -> treeEntry(out, inside, stat, runtimePath(standardize(target), site), false)
                        else -> treeEntry(out, inside, stat, null, true)
                    }
                }
                OsConstants.S_ISDIR(stat.st_mode) -> {
                    if (name in skipping) continue
                    out.append(','); treeEntry(out, inside, stat, null, false)
                    if (!deep || name in pruning) continue
                    collectTree(full, inside, site, skipping, pruning, deep, out)
                }
                else -> { out.append(','); treeEntry(out, inside, stat, null, false) }
            }
        }
    }

    private fun names(folder: String): List<String> {
        val listed = File(folder).list()
        if (listed == null) {
            val stat = try { Os.stat(folder) } catch (error: ErrnoException) { throw errno(error.errno) }
            throw FSError(if (OsConstants.S_ISDIR(stat.st_mode)) "EACCES" else "ENOTDIR")
        }
        return listed.sorted()
    }

    /// The folder's entries by name with readdir's type (the entry itself, links not followed).
    private fun entries(folder: String): List<Pair<String, String>> = names(folder).map { name ->
        val mode = try { Os.lstat("$folder/$name").st_mode } catch (error: ErrnoException) { 0 }
        name to when {
            OsConstants.S_ISREG(mode) -> "file"
            OsConstants.S_ISDIR(mode) -> "directory"
            OsConstants.S_ISLNK(mode) -> "symlink"
            else -> "other"
        }
    }

    /// A 4-byte big-endian header length, the header (each file's runtime path and size), then the files' bytes.
    /// Two passes: the files and their sizes, then one buffer of exactly the answer's size that each file is read into.
    private fun pack(folder: String, path: String, recursive: Boolean): ByteArray {
        val files = ArrayList<Pair<String, String>>() // disk path, runtime path
        val sizes = ArrayList<Int>()
        var total = 0L
        val folders = ArrayDeque<Pair<String, String>>()
        folders.addLast(folder to path)
        while (folders.isNotEmpty()) {
            val (next, nextPath) = folders.removeLast()
            for (name in names(next)) {
                val full = "$next/$name"
                val stat = try { Os.lstat(full) } catch (error: ErrnoException) { throw errno(error.errno) }
                if (OsConstants.S_ISDIR(stat.st_mode) && recursive) folders.addLast(full to child(nextPath, name))
                else if (OsConstants.S_ISREG(stat.st_mode) && stat.st_size <= PACK_FILE_LIMIT) {
                    total += stat.st_size
                    if (total > PACK_LIMIT) throw FSError("EFBIG")
                    files += full to child(nextPath, name)
                    sizes += stat.st_size.toInt()
                }
            }
        }
        val header = StringBuilder(files.size * 64).append('[')
        for (index in files.indices) {
            if (index > 0) header.append(',')
            header.append("{\"path\":"); appendQuoted(header, files[index].second)
            header.append(",\"size\":").append(sizes[index]).append('}')
        }
        val head = header.append(']').toString().toByteArray()
        val out = ByteArray(4 + head.size + total.toInt())
        int32(head.size).copyInto(out)
        head.copyInto(out, 4)
        var offset = 4 + head.size
        for (index in files.indices) {
            java.io.FileInputStream(files[index].first).use { input ->
                var remaining = sizes[index]
                while (remaining > 0) {
                    val count = input.read(out, offset, remaining)
                    if (count < 0) throw FSError("EIO") // the file shrank since its stat
                    offset += count; remaining -= count
                }
            }
        }
        return out
    }

    private fun runtimePath(url: String, site: String) = if (url == site) "/" else url.substring(site.length)

    /// The file `path` names below the site; `follow` false keeps a final symlink itself.
    private fun locate(path: String, site: String, follow: Boolean): String {
        if (!path.startsWith("/") || path.contains('\u0000')) throw FSError("EINVAL")
        val raw = standardize(site + path)
        if (!within(site, raw)) throw FSError("EACCES")
        val url = if (follow || raw == site) real(raw) else {
            val slash = raw.lastIndexOf('/')
            real(raw.substring(0, slash).ifEmpty { "/" }).let { if (it == "/") raw.substring(slash) else it + raw.substring(slash) }
        }
        if (!within(site, url)) throw FSError("EACCES")
        return url
    }

    /// realpath(3): the file must exist, links resolved.
    fun real(path: String): String {
        try { Os.stat(path) } catch (error: ErrnoException) { throw errno(error.errno) }
        return standardize(File(path).canonicalPath)
    }

    /// `.` and `..` resolved by name, no trailing slash.
    private fun standardize(path: String): String {
        val parts = ArrayList<String>()
        for (part in path.split('/')) when (part) {
            "", "." -> {}
            ".." -> if (parts.isNotEmpty()) parts.removeAt(parts.size - 1)
            else -> parts += part
        }
        return "/" + parts.joinToString("/")
    }

    private fun within(root: String, url: String) = url == root || url.startsWith(if (root == "/") "/" else "$root/")

    private fun info(url: String, follow: Boolean): StructStat = try {
        if (follow) Os.stat(url) else Os.lstat(url)
    } catch (error: ErrnoException) { throw errno(error.errno) }

    fun quote(text: String): String = StringBuilder(text.length + 2).also { appendQuoted(it, text) }.toString()

    private fun appendQuoted(out: StringBuilder, text: String) {
        out.append('"')
        for (char in text) when {
            char == '"' -> out.append("\\\"")
            char == '\\' -> out.append("\\\\")
            char == '\n' -> out.append("\\n")
            char == '\r' -> out.append("\\r")
            char == '\t' -> out.append("\\t")
            char < ' ' -> out.append(String.format("\\u%04x", char.code))
            else -> out.append(char)
        }
        out.append('"')
    }
}
