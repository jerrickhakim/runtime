package app.repogo.runtimelab

import android.system.Os
import org.json.JSONArray
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.util.zip.GZIPInputStream

/// apps/lab/Sources/LabPackage.swift on Android: unpacks lab.mjs's case pack (gzip: a 4-byte header length, the JSON
/// entries, then each file's bytes in order) into a fresh folder. Links stay links, inside the project only.
object LabPackage {
    fun unpack(file: File, root: File) {
        DataInputStream(BufferedInputStream(GZIPInputStream(FileInputStream(file), 1 shl 16), 1 shl 20)).use { input ->
            val size = input.readInt()
            if (size <= 0 || size > (64 shl 20)) throw IOException("Corrupt pack")
            val header = ByteArray(size)
            input.readFully(header)
            val entries = JSONArray(String(header))
            root.mkdirs()
            val project = File(root, "project").absoluteFile.normalize().path + "/"
            val buffer = ByteArray(1 shl 20)
            for (index in 0 until entries.length()) {
                val entry = entries.getJSONObject(index)
                val path = entry.getString("path")
                val parts = path.split('/')
                if (path.startsWith("/") || ".." in parts || "" in parts ||
                    parts[0] !in setOf("project", "runtime", "case.json", "files.json")) throw IOException("Corrupt pack: $path")
                val target = File(root, path)
                target.parentFile?.mkdirs()
                if (entry.has("link") && !entry.isNull("link")) {
                    val link = entry.getString("link")
                    val resolved = File(target.parentFile, link).normalize().path
                    if (link.startsWith("/") || parts[0] != "project" || !resolved.startsWith(project)) throw IOException("Link leaves the project: $path")
                    Os.symlink(link, target.path)
                    continue
                }
                var remaining = entry.getLong("size")
                target.outputStream().use { output ->
                    while (remaining > 0) {
                        val count = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
                        if (count < 0) throw IOException("Pack ended early")
                        output.write(buffer, 0, count)
                        remaining -= count
                    }
                }
            }
        }
    }
}
