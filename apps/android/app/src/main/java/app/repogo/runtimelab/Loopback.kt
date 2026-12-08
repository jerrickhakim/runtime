package app.repogo.runtimelab

import android.util.Base64
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.Executors

/// An answer: a body, a file after it, or a stream read a chunk at a time (`next` gives null at its end).
class Reply(
    val status: Int = 200,
    val headers: Map<String, String> = emptyMap(),
    val body: ByteArray = ByteArray(0),
    val file: java.io.File? = null,
    val stream: Stream? = null,
)

interface Stream {
    fun next(): ByteArray?
    fun cancel()
}

class Request(val method: String, val target: String, val headers: Map<String, String>, val body: ByteArray)

/// apps/lab/Sources/Loopback.swift on Android: one listener on 127.0.0.1, a thread per connection. Plain answers keep
/// the connection alive, so a run of the worker's synchronous NodeFS calls pays for one connection; a streamed answer
/// is chunked and closes it. A WebSocket (Next's hot reload) is accepted and held open: pings answered, nothing
/// passed on to Next, as the iPhone Lab does.
class Loopback(private val handler: (Request) -> Reply) {
    /// Per request: its target, the handler's time and the time to write the answer (nanoseconds), and the bytes sent.
    var served: ((String, Long, Long, Long) -> Unit)? = null

    private lateinit var server: ServerSocket
    private val pool = Executors.newCachedThreadPool()

    fun start(): Int {
        server = ServerSocket(0, 256, InetAddress.getByName("127.0.0.1"))
        Thread({
            while (!server.isClosed) {
                val socket = try { server.accept() } catch (error: IOException) { break }
                pool.execute { serve(socket) }
            }
        }, "loopback-accept").start()
        return server.localPort
    }

    private fun serve(socket: Socket) {
        socket.tcpNoDelay = true
        try {
            val input = BufferedInputStream(socket.getInputStream(), 1 shl 16)
            // Buffered: an answer's head and body leave in one write rather than one each.
            val output = java.io.BufferedOutputStream(socket.getOutputStream(), 1 shl 16)
            while (true) {
                val head = readHead(input) ?: break
                val lines = head.split("\r\n")
                val first = lines[0].split(' ')
                if (first.size < 2) break
                val headers = HashMap<String, String>()
                for (line in lines.drop(1)) {
                    val colon = line.indexOf(':')
                    if (colon > 0) headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
                }
                if (headers["upgrade"]?.lowercase() == "websocket") { hold(input, output, headers); return }
                if (headers["transfer-encoding"] != null) break
                val length = headers["content-length"]?.toIntOrNull() ?: 0
                if (length < 0 || length > (64 shl 20)) break
                val body = readExactly(input, length) ?: break
                val method = first[0]
                val begin = System.nanoTime()
                val reply = try { handler(Request(method, first[1], headers, body)) }
                    catch (error: Throwable) { Reply(500, mapOf("Content-Type" to "text/plain"), (error.message ?: "error").toByteArray()) }
                val keep = reply.stream == null && headers["connection"]?.lowercase() != "close"
                val handled = System.nanoTime()
                write(output, method, reply, keep)
                served?.invoke(first[1], handled - begin, System.nanoTime() - handled, reply.body.size + (reply.file?.length() ?: 0L))
                if (!keep) break
            }
        } catch (error: IOException) {
        } finally {
            try { socket.close() } catch (error: IOException) {}
        }
    }

    private fun write(output: OutputStream, method: String, reply: Reply, keep: Boolean) {
        val noBody = method == "HEAD" || reply.status in listOf(204, 205, 304)
        val headers = LinkedHashMap<String, String>()
        for ((name, value) in reply.headers) if (name.lowercase() !in setOf("content-length", "connection", "transfer-encoding")) headers[name] = value
        val stream = reply.stream
        val fileLength = reply.file?.length() ?: 0L
        if (stream != null && !noBody) headers["Transfer-Encoding"] = "chunked"
        else headers["Content-Length"] = (reply.body.size + fileLength).toString()
        headers["Connection"] = if (keep) "keep-alive" else "close"
        headers["Cache-Control"] = "no-store"
        val head = StringBuilder("HTTP/1.1 ${reply.status} Response\r\n")
        for ((name, value) in headers) head.append(name).append(": ").append(value).append("\r\n")
        head.append("\r\n")
        if (stream != null) {
            try {
                output.write(head.toString().toByteArray()); output.flush()
                if (!noBody) {
                    while (true) {
                        val chunk = stream.next() ?: break
                        if (chunk.isEmpty()) continue
                        output.write(Integer.toHexString(chunk.size).toByteArray()); output.write(CRLF)
                        output.write(chunk); output.write(CRLF); output.flush()
                    }
                    output.write("0\r\n\r\n".toByteArray()); output.flush()
                }
            } finally { stream.cancel() }
            return
        }
        output.write(head.toString().toByteArray())
        if (!noBody) output.write(reply.body)
        if (!noBody && reply.file != null) reply.file.inputStream().use { it.copyTo(output, 1 shl 16) }
        output.flush()
    }

    /// The accept, then frames read until a close: a ping (9) is answered with a pong (10).
    private fun hold(input: InputStream, output: OutputStream, headers: Map<String, String>) {
        val key = headers["sec-websocket-key"] ?: return
        val accept = Base64.encodeToString(MessageDigest.getInstance("SHA-1")
            .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray()), Base64.NO_WRAP)
        output.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n".toByteArray())
        output.flush()
        while (true) {
            val b0 = input.read(); val b1 = input.read()
            if (b0 < 0 || b1 < 0) return
            val opcode = b0 and 15
            var length = (b1 and 127).toLong()
            if (length == 126L) length = ((input.read() shl 8) or input.read()).toLong()
            else if (length == 127L) { length = 0; repeat(8) { length = (length shl 8) or input.read().toLong() } }
            val mask = if (b1 and 128 != 0) readExactly(input, 4) ?: return else null
            val payload = readExactly(input, length.toInt()) ?: return
            if (mask != null) for (index in payload.indices) payload[index] = (payload[index].toInt() xor mask[index % 4].toInt()).toByte()
            if (opcode == 9) output.write(frame(10, payload))
            if (opcode == 8) { output.write(frame(8, payload.copyOf(minOf(2, payload.size)))); output.flush(); return }
            output.flush()
        }
    }

    private fun frame(opcode: Int, payload: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(payload.size + 4)
        out.write(0x80 or opcode)
        if (payload.size < 126) out.write(payload.size) else { out.write(126); out.write(payload.size shr 8); out.write(payload.size and 255) }
        out.write(payload)
        return out.toByteArray()
    }

    private fun readHead(input: InputStream): String? {
        val out = ByteArrayOutputStream(1024)
        var matched = 0
        while (true) {
            val byte = input.read()
            if (byte < 0) return null
            out.write(byte)
            matched = when {
                byte == '\r'.code && (matched == 0 || matched == 2) -> matched + 1
                byte == '\n'.code && (matched == 1 || matched == 3) -> matched + 1
                byte == '\r'.code -> 1
                else -> 0
            }
            if (matched == 4) return out.toString(Charsets.ISO_8859_1.name()).dropLast(4)
            if (out.size() > 1 shl 20) return null
        }
    }

    private fun readExactly(input: InputStream, count: Int): ByteArray? {
        val bytes = ByteArray(count)
        var read = 0
        while (read < count) {
            val got = input.read(bytes, read, count - read)
            if (got < 0) return null
            read += got
        }
        return bytes
    }

    companion object { private val CRLF = "\r\n".toByteArray() }
}
