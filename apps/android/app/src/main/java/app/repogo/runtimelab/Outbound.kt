package app.repogo.runtimelab

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/// Sources/WebRuntime/NodeOutbound.swift on Android: the runtime's server-side requests to other sites, made here,
/// free of CORS. The request (method, address, headers, redirect mode) is base64 JSON in `x-repogo-fetch`, its body
/// the body. The answer is 200 with the site's status, address and headers in `x-repogo-fetch` and its body as the
/// body, or 502 without that header when the request couldn't be made.
object Outbound {
    private val requestManaged = setOf("host", "content-length", "connection", "accept-encoding", "transfer-encoding")
    private val responseDecoded = setOf("content-encoding", "content-length", "transfer-encoding", "connection")

    fun respond(request: Request): Reply {
        val described = try {
            JSONObject(String(Base64.decode(request.headers["x-repogo-fetch"] ?: "", Base64.DEFAULT)))
        } catch (error: Throwable) { return failure(400, "The request to make was unreadable") }
        val address = described.optString("url")
        if (!address.startsWith("http://") && !address.startsWith("https://")) return failure(400, "The request to make was unreadable")
        val method = described.optString("method", "GET").uppercase()
        val follow = described.optString("redirect", "follow") == "follow"
        return try {
            var url = URL(address)
            var redirected = false
            var hops = 0
            while (true) {
                val connection = url.openConnection() as HttpURLConnection
                connection.instanceFollowRedirects = false
                connection.requestMethod = method
                connection.connectTimeout = 30000
                connection.readTimeout = 120000
                val headers = described.optJSONArray("headers") ?: JSONArray()
                for (index in 0 until headers.length()) {
                    val pair = headers.optJSONArray(index) ?: continue
                    if (pair.length() == 2 && pair.getString(0).lowercase() !in requestManaged) connection.addRequestProperty(pair.getString(0), pair.getString(1))
                }
                if (method !in setOf("GET", "HEAD") && request.body.isNotEmpty()) {
                    connection.doOutput = true
                    connection.outputStream.use { it.write(request.body) }
                }
                val status = connection.responseCode
                val location = connection.getHeaderField("Location")
                if (follow && status in 300..399 && location != null && hops < 20) {
                    url = URL(url, location); redirected = true; hops++
                    connection.disconnect()
                    continue
                }
                val stream = if (status >= 400) connection.errorStream else try { connection.inputStream } catch (error: Throwable) { null }
                val body = ByteArrayOutputStream()
                stream?.use { it.copyTo(body) }
                val answerHeaders = JSONArray()
                for ((name, values) in connection.headerFields) {
                    if (name == null || name.lowercase() in responseDecoded) continue
                    for (value in values) answerHeaders.put(JSONArray().put(name).put(value))
                }
                val answer = JSONObject().put("status", status).put("statusText", connection.responseMessage ?: "")
                    .put("url", url.toString()).put("redirected", redirected).put("headers", answerHeaders)
                return Reply(200, mapOf("x-repogo-fetch" to Base64.encodeToString(answer.toString().toByteArray(), Base64.NO_WRAP),
                    "Content-Type" to "application/octet-stream"), body.toByteArray())
            }
            @Suppress("UNREACHABLE_CODE") failure(502, "unreachable")
        } catch (error: Throwable) { failure(502, error.message ?: "fetch failed") }
    }

    private fun failure(status: Int, message: String) = Reply(status, mapOf("Content-Type" to "text/plain; charset=utf-8"), message.toByteArray())
}
