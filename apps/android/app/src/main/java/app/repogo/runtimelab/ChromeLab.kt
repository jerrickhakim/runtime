package app.repogo.runtimelab

import android.content.Intent
import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/// The run in Chrome (`--es engine chrome`): Android's WebView isn't cross-origin isolated, so the runtime there has no
/// SharedArrayBuffer and no OPFS store; Chrome's tab is isolated. The app keeps serving (a foreground service keeps it
/// from being frozen behind Chrome) and opens its shell page (assets/shell.js) in Chrome, which runs the runtime and the
/// checks and posts the report. Three ports, so none waits on another's 6 connections: the site, the runtime (its
/// files, NodeFS, outbound fetches, the shell) and the control channel the app's requests for the site travel on.
class ChromeLab(private val lab: LabActivity, private val command: List<String>, private val restart: Boolean) {
    private val commands = java.util.concurrent.LinkedBlockingDeque<JSONObject>()
    /// The page whose polls get the commands: the newest. A page left behind (the restart's reload) may still have a
    /// poll waiting here, which would otherwise take a command meant for its successor.
    @Volatile private var page = ""
    private val answers = ConcurrentHashMap<Int, CompletableFuture<JSONObject>>()
    private val bodies = ConcurrentHashMap<Int, LinkedBlockingQueue<ByteArray>>()
    private val nextID = AtomicInteger()
    private val report = CompletableFuture<JSONObject>()
    /// Each page's phases: the first page's cold and warm, then the restart page's.
    private val phases = JSONArray()
    private lateinit var site: String
    private lateinit var runtime: String
    private lateinit var control: String

    /// Runs the case in Chrome; the shell's report (its phases and error).
    fun run(): JSONObject {
        site = "http://127.0.0.1:${Loopback { serveSite(it) }.start()}"
        control = "http://127.0.0.1:${Loopback { serveControl(it) }.start()}"
        runtime = "http://127.0.0.1:${Loopback { serveRuntime(it) }.apply { served = lab.recordServed }.start()}"
        lab.startForegroundService(Intent(lab, LabService::class.java))
        val chrome = try { lab.packageManager.getPackageInfo(CHROME, 0).versionName } catch (error: Throwable) { null }
        lab.event(JSONObject().put("kind", "engine").put("engine", "chrome").put("chrome", chrome ?: JSONObject.NULL))
        lab.chromeVersion = chrome
        lab.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$runtime/__lab/shell.html"))
            .setPackage(CHROME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return report.get(590, TimeUnit.SECONDS)
    }

    private fun serveRuntime(request: Request): Reply {
        val path = NodeFS.split(request.target).first
        if (path == "/__lab/shell.html") {
            val config = JSONObject().put("control", control).put("site", site).put("route", lab.config!!.getString("route"))
                .put("checks", lab.config!!.optJSONArray("checks") ?: JSONArray()).put("directory", lab.config!!.getString("directory"))
                .put("restart", restart).put("command", JSONArray(command)).put("env", JSONObject().put("REPOGO_FS_RELAY", "0")).put("fetchToken", lab.fetchToken)
            val page = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
                |<title>Runtime Lab</title>
                |<style>html,body{margin:0;height:100%;background:#fff}iframe{border:0;width:100%;height:100%;display:block}
                |#status{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;
                |font:16px system-ui,sans-serif;color:#555;background:#fff;white-space:pre-line;z-index:2}</style>
                |<div id="status">Runtime Lab</div><iframe id="site" credentialless></iframe>
                |<script>window.LAB = $config</script>
                |<script src="/__lab/shell.js"></script>
                |<script type="module" src="/__repogo/node/runtime/host.js"></script>""".trimMargin()
            return Reply(200, isolated("text/html; charset=utf-8"), page.toByteArray())
        }
        if (path == "/__lab/shell.js") return Reply(200, isolated("text/javascript; charset=utf-8"), lab.assets.open("shell.js").readBytes())
        return lab.serve(request, site = false)
    }

    private fun isolated(type: String) = mapOf("Content-Type" to type, "Cross-Origin-Opener-Policy" to "same-origin",
        "Cross-Origin-Embedder-Policy" to "require-corp")

    // ----- The control channel: CORS-open to the shell's origin, simple requests only (no preflight).

    private fun serveControl(request: Request): Reply {
        val (path, query) = NodeFS.split(request.target)
        val cors = mapOf("Access-Control-Allow-Origin" to "*", "Cross-Origin-Resource-Policy" to "cross-origin",
            "Content-Type" to "application/json")
        if (request.method == "OPTIONS") return Reply(204, cors + mapOf("Access-Control-Allow-Methods" to "GET, POST",
            "Access-Control-Allow-Headers" to "*"))
        when (path) {
            "/__lab/poll" -> {
                val mine = query["page"] ?: ""
                page = mine
                val batch = JSONArray()
                val deadline = System.currentTimeMillis() + 20_000
                while (page == mine && System.currentTimeMillis() < deadline) {
                    val first = commands.poll(250, TimeUnit.MILLISECONDS) ?: continue
                    if (page != mine) { commands.putFirst(first); break }
                    batch.put(first)
                    while (true) batch.put(commands.poll() ?: break)
                    break
                }
                return Reply(200, cors, batch.toString().toByteArray())
            }
            "/__lab/answer" -> {
                val answer = JSONObject(String(request.body))
                answers.remove(answer.getInt("id"))?.complete(answer)
            }
            "/__lab/chunk" -> {
                val queue = bodies[query["id"]?.toIntOrNull() ?: -1] ?: return Reply(200, cors, "{}".toByteArray())
                if (request.body.isNotEmpty()) queue.put(request.body)
                if (query["done"] == "1") queue.put(END)
            }
            "/__lab/event" -> {
                val batch = JSONArray(String(request.body))
                for (index in 0 until batch.length()) lab.event(batch.getJSONObject(index), shell = true)
            }
            "/__lab/report" -> {
                val part = JSONObject(String(request.body))
                val got = part.optJSONArray("phases") ?: JSONArray()
                for (index in 0 until got.length()) phases.put(got.getJSONObject(index))
                if (part.optBoolean("final", true)) report.complete(part.put("phases", phases))
            }
            else -> return Reply(404, cors)
        }
        return Reply(200, cors, "{}".toByteArray())
    }

    // ----- The site's requests, answered by the runtime in Chrome's page.

    private fun serveSite(request: Request): Reply {
        val path = NodeFS.split(request.target).first
        val id = nextID.incrementAndGet()
        val headers = JSONObject()
        // No gzip: the app adds the agent to the HTML, and the body crosses the loopback as bytes anyway.
        for ((name, value) in request.headers) if (name != "accept-encoding") headers.put(name, value)
        val answer = CompletableFuture<JSONObject>()
        answers[id] = answer
        val queue = LinkedBlockingQueue<ByteArray>()
        bodies[id] = queue
        commands.put(JSONObject().put("type", "open").put("id", id).put("request", JSONObject().put("method", request.method)
            .put("url", request.target).put("headers", headers).put("body", Base64.encodeToString(request.body, Base64.NO_WRAP))))
        val opened = try { answer.get(180, TimeUnit.SECONDS) } catch (error: Throwable) { null }
        if (opened == null || opened.has("error")) {
            bodies.remove(id); answers.remove(id)
            val message = opened?.optString("error") ?: "The runtime didn't answer"
            lab.event(JSONObject().put("kind", "http").put("path", path).put("status", 500).put("errorBody", message))
            return Reply(500, mapOf("Content-Type" to "text/plain"), message.toByteArray())
        }
        val status = opened.getInt("status")
        lab.event(JSONObject().put("kind", "http").put("path", path).put("status", status))
        val replyHeaders = LinkedHashMap<String, String>()
        val list = opened.optJSONArray("headers") ?: JSONArray()
        for (index in 0 until list.length()) {
            val pair = list.optJSONArray(index) ?: continue
            if (pair.length() == 2 && !replyHeaders.containsKey(pair.getString(0))) replyHeaders[pair.getString(0)] = pair.getString(1)
        }
        val html = replyHeaders.entries.any { it.key.lowercase() == "content-type" && it.value.contains("text/html") }
        val stream = opened.getInt("stream")
        return Reply(status, replyHeaders, stream = object : Stream {
            @Volatile var done = false
            var injected = !html
            override fun next(): ByteArray? {
                if (done) return null
                if (!injected) {
                    injected = true
                    return inject(queue)
                }
                return take(queue)
            }
            private fun take(queue: LinkedBlockingQueue<ByteArray>): ByteArray? {
                val chunk = queue.poll(180, TimeUnit.SECONDS) ?: throw java.io.IOException("The runtime stopped sending")
                if (chunk === END) { done = true; bodies.remove(id); return null }
                return chunk
            }
            /// The page's first bytes with the agent at the end of its `<head>`, where React's hydration passes over a tag it
            /// didn't render (first in the head, it took the place of the page's own first script). At the start of the
            /// page when no `</head>` comes in the first 512 KB.
            private fun inject(queue: LinkedBlockingQueue<ByteArray>): ByteArray? {
                val head = ByteArrayOutputStream()
                while (true) {
                    val chunk = take(queue) ?: break
                    head.write(chunk)
                    if (head.toString(Charsets.ISO_8859_1.name()).contains("</head>", ignoreCase = true) || head.size() > (512 shl 10)) break
                }
                val bytes = head.toByteArray()
                if (bytes.isEmpty() && done) return null
                val at = String(bytes, Charsets.ISO_8859_1).indexOf("</head>", ignoreCase = true).coerceAtLeast(0)
                val agent = "<script>${lab.agent}</script>".toByteArray()
                return bytes.copyOfRange(0, at) + agent + bytes.copyOfRange(at, bytes.size)
            }
            override fun cancel() {
                if (done) return
                done = true
                bodies.remove(id)
                commands.put(JSONObject().put("type", "cancel").put("id", id).put("stream", stream))
            }
        })
    }

    companion object {
        const val CHROME = "com.android.chrome"
        private val END = ByteArray(0)
    }
}
