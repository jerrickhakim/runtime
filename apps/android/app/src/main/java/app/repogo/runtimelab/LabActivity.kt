package app.repogo.runtimelab

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/// apps/lab/Sources/Lab.swift on Android. A run: unpack the case lab.mjs staged (pushed by scripts/android.mjs),
/// serve it on a loopback port, start its server in the runtime's page (host.html, in the `control` WebView, as
/// RepoGo's hidden host), then load the route in `browser` cold and again warm, run the checks, and write
/// results/report.json. Each launch gets a fresh WebView profile (a data-directory suffix per run), so a run starts cold.
class LabActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var surface: FrameLayout
    private lateinit var status: TextView
    private lateinit var control: WebView
    private lateinit var browser: WebView
    private lateinit var root: File
    private lateinit var runtime: File
    private var output: File? = null
    internal var config: JSONObject? = null
    internal var chromeVersion: String? = null
    private var engine = "webview"
    internal val agent by lazy { assets.open("agent.js").readBytes().toString(Charsets.UTF_8) }
    /// The site's origin, which `browser` loads, and the runtime's, which `control` loads and its workers call NodeFS on.
    /// Two ports, as Chrome keeps at most 6 connections per host and port: a page whose 6 requests wait on the runtime
    /// would otherwise leave the runtime's worker no connection for the synchronous NodeFS reads that answer them.
    private var origin = ""
    private var runtimeOrigin = ""
    internal val fetchToken = UUID.randomUUID().toString()
    private val events = ArrayList<JSONObject>()
    private val phases = JSONArray()
    @Volatile private var ended = false
    private val started = System.currentTimeMillis()
    private var progressAt = 0L
    private val calls = ConcurrentHashMap<Int, CompletableFuture<String>>()
    private val nextCall = AtomicInteger()
    private var runID = "none"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        runID = intent.getStringExtra("case") ?: newestCase() ?: "none"
        engine = if (intent.getStringExtra("engine") == "chrome") "chrome" else "webview"
        // A profile of its own per run: what an earlier run kept (OPFS, caches) doesn't make this one warm.
        WebView.setDataDirectorySuffix("lab-" + runID.replace(Regex("[^A-Za-z0-9_-]"), "-"))
        WebView.setWebContentsDebuggingEnabled(true)
        surface = FrameLayout(this)
        surface.setBackgroundColor(Color.WHITE)
        status = TextView(this).apply {
            gravity = Gravity.CENTER; setPadding(48, 48, 48, 48); textSize = 16f; setTextColor(Color.DKGRAY)
            setBackgroundColor(Color.WHITE)
        }
        surface.addView(status, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(surface)
        showStatus("Runtime Lab")
        Thread({ run() }, "lab-run").start()
        Thread({
            Thread.sleep(600_000)
            if (!ended) finish("Run exceeded 600 seconds")
        }, "lab-deadline").apply { isDaemon = true }.start()
    }

    /// Where the desktop leaves packs and collects results: the app's external files folder, which adb can write and
    /// read without the app being debuggable.
    private val exchange: File by lazy { getExternalFilesDir(null)!! }

    private fun newestCase(): String? = ((filesDir.listFiles() ?: emptyArray()) + (exchange.listFiles() ?: emptyArray())).filter {
        it.name.endsWith(".labpack.gz") || File(it, "case.json").exists()
    }?.maxByOrNull { it.lastModified() }?.name?.removeSuffix(".labpack.gz")

    private fun run() {
        try {
            event(JSONObject().put("kind", "thermal").put("status", thermal()))
            if (!Regex("^[A-Za-z0-9_-]+$").matches(runID)) throw Failure("No staged case on this device. Stage one with lab.mjs stage, then run it with scripts/android.mjs run.")
            freeEarlier()
            val folder = File(filesDir, runID)
            val pack = File(exchange, "$runID.labpack.gz")
            if (pack.exists()) {
                if (folder.exists()) throw Failure("Run folder already exists")
                showStatus("Unpacking $runID\nA project with its node_modules takes a minute.")
                val begin = System.currentTimeMillis()
                LabPackage.unpack(pack, folder)
                pack.delete()
                event(JSONObject().put("kind", "unpacked").put("ms", System.currentTimeMillis() - begin))
            }
            val config = JSONObject(File(folder, "case.json").readText())
            this.config = config
            root = File(folder, "project")
            runtime = File(folder, "runtime")
            output = File(exchange, "$runID/results").apply { mkdirs() }
            val kind = config.getString("kind")
            if (kind !in setOf("next", "node", "static")) throw Failure("Unsupported case kind on Android: $kind")
            if (engine == "chrome") {
                if (!runsInRuntime) throw Failure("The chrome engine runs Next and dev-script cases only")
                val command = if (kind == "next") listOf("next", "dev") else listOf(packageManager(), "run", "dev")
                showStatus("Running in Chrome")
                val report = ChromeLab(this, command, intent.getBooleanExtra("restart", true)).run()
                val shellPhases = report.optJSONArray("phases") ?: JSONArray()
                for (index in 0 until shellPhases.length()) {
                    val phase = shellPhases.getJSONObject(index)
                    phase.put("thermal", thermal())
                    phases.put(phase)
                }
                bringBack()
                finish(if (report.isNull("error")) null else report.optString("error"))
                return
            }
            origin = "http://127.0.0.1:${Loopback { serve(it) }.start()}"
            runtimeOrigin = "http://127.0.0.1:${Loopback { serve(it) }.apply { served = recordServed }.start()}"
            onMain { makeViews() }
            val cold = System.currentTimeMillis()
            if (runsInRuntime) {
                val command = if (kind == "next") listOf("next", "dev") else listOf(packageManager(), "run", "dev")
                showStatus("Starting ${command.joinToString(" ")}")
                load(control, "/__repogo/node/runtime/host.html")
                event(JSONObject().put("kind", "browser-capabilities").put("value",
                    js(control, "return {readableStreamAsyncIterator: typeof ReadableStream.prototype[Symbol.asyncIterator], userAgent: navigator.userAgent, crossOriginIsolated: self.crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory ?? null}")))
                startServer(command)
            }
            measure("cold", cold, true)
            measure("warm", System.currentTimeMillis(), true)
            val edits = config.optJSONArray("edits") ?: JSONArray()
            if (edits.length() > 0 && runsInRuntime) {
                val begin = System.currentTimeMillis()
                for (index in 0 until edits.length()) {
                    val edit = edits.getJSONObject(index)
                    val file = contained(root, edit.getString("path"))
                    val source = file.readText()
                    if (!source.contains(edit.getString("before"))) throw Failure("Edit marker missing: ${edit.getString("path")}")
                    file.writeText(source.replace(edit.getString("before"), edit.getString("after")))
                }
                js(control, "return await window.repogoChanged()")
                measure("edit", begin, true)
            }
            finish(null)
        } catch (error: Throwable) {
            Log.e(TAG, "run failed", error)
            finish(error.message ?: error.toString())
        }
    }

    private val runsInRuntime get() = config?.optString("kind") in setOf("next", "node")
    private val appRoot get() = File(root, config!!.getString("directory").removePrefix("/"))

    private fun packageManager(): String {
        for (folder in listOf(appRoot, root)) for ((file, manager) in listOf("bun.lock" to "bun", "bun.lockb" to "bun", "pnpm-lock.yaml" to "pnpm", "yarn.lock" to "yarn")) {
            if (File(folder, file).exists()) return manager
        }
        return "npm"
    }

    private fun startServer(command: List<String>) {
        // No relay to the app for NodeFS here (host.js's `nodeFS` handler is WebKit's): the worker asks by XHR.
        val env = JSONObject().put("REPOGO_FS_RELAY", "0")
        event(JSONObject().put("kind", "command").put("command", command.joinToString(" ")))
        val begin = System.currentTimeMillis()
        val answer = js(control, "return await window.repogoSpawn(args.name, args.args, args.env, args.directory, args.fetchToken)",
            JSONObject().put("name", command[0]).put("args", JSONArray(command.drop(1))).put("env", env)
                .put("directory", config!!.getString("directory")).put("fetchToken", fetchToken), 420_000)
        event(JSONObject().put("kind", "spawned").put("ms", System.currentTimeMillis() - begin).put("answer", answer ?: JSONObject.NULL))
    }

    private fun measure(phase: String, begin: Long, navigate: Boolean) {
        val eventStart = synchronized(events) { events.size }
        event(JSONObject().put("kind", "phase-start").put("phase", phase))
        val route = config!!.getString("route")
        if (navigate) {
            showStatus("Loading $route ($phase)")
            load(browser, route)
            onMain { status.visibility = android.view.View.GONE }
        }
        val routeStatus = synchronized(events) {
            events.drop(eventStart).lastOrNull { it.optString("kind") == "http" && it.optString("path") == route }?.optInt("status")
        }
        val loaded = System.currentTimeMillis() - begin
        val checks = config!!.optJSONArray("checks") ?: JSONArray()
        var checkError: String? = null
        try {
            if (routeStatus != null && routeStatus >= 400) throw Failure("HTTP $routeStatus")
            for (index in 0 until checks.length()) {
                val check = checks.getJSONObject(index)
                val args = JSONObject().put("selector", check.optString(if (check.has("click")) "click" else "selector"))
                    .put("text", if (check.has("text")) check.getString("text") else JSONObject.NULL)
                if (check.has("click")) {
                    wait(browser, "!!d.querySelector(args.selector)", args)
                    evaluate(browser, "d.querySelector(args.selector).click(); true", args)
                } else wait(browser, "!!d.querySelector(args.selector) && (args.text === null || d.querySelector(args.selector).textContent.includes(args.text))", args)
            }
        } catch (error: Throwable) { checkError = error.message ?: error.toString() }
        val checked = System.currentTimeMillis() - begin
        val metrics = try {
            val raw = evaluate(browser, """JSON.stringify((() => { const navigation = performance.getEntriesByType('navigation')[0];
                return { navigation: navigation ? navigation.toJSON() : null,
                  paints: performance.getEntriesByType('paint').map(x => ({name:x.name,startTime:x.startTime})),
                  resources: performance.getEntriesByType('resource').length } })())""")
            JSONObject(JSONTokener(raw).nextValue() as String)
        } catch (error: Throwable) { JSONObject.NULL }
        screenshot(phase)
        val errors = synchronized(events) { events.drop(eventStart).filter { it.optString("kind") == "error" } }
        val phaseStatus = when {
            checkError != null || errors.isNotEmpty() -> "failed"
            checks.length() == 0 -> "unverified"
            else -> "passed"
        }
        phases.put(JSONObject().put("phase", phase).put("loadMS", loaded).put("checksMS", checked).put("checks", checks.length())
            .put("status", phaseStatus).put("error", checkError ?: JSONObject.NULL).put("errors", errors.size)
            .put("thermal", thermal()).put("metrics", metrics))
        if (checkError != null) throw Failure("$phase: $checkError")
    }

    // ----- WebViews

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun makeView(name: String): WebView = WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = false
        addJavascriptInterface(Bridge(name), "LabBridge")
        webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                val level = message.messageLevel()
                val text = message.message()
                // As the iPhone Lab counts them: an uncaught error or console.error in either page is an `error`.
                val kind = if (level == ConsoleMessage.MessageLevel.ERROR) (if (leaving(name)) "left-page-error" else "error")
                    else "console"
                event(JSONObject().put("kind", kind).put("view", name).put("level", level.name)
                    .put("text", text.take(8000)).put("source", "${message.sourceId()}:${message.lineNumber()}"))
                return true
            }
        }
        webViewClient = object : WebViewClient() {
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                event(JSONObject().put("kind", "render-process-gone").put("view", name).put("crashed", detail.didCrash()))
                finish("Web content process terminated (${if (detail.didCrash()) "crashed" else "killed for memory"})")
                surface.removeView(view)
                view.destroy()
                return true
            }
        }
    }

    private val leavingViews = ConcurrentHashMap<String, Boolean>()
    private fun leaving(name: String) = leavingViews[name] == true

    private fun makeViews() {
        control = makeView("control")
        browser = makeView("browser")
        surface.addView(control, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        surface.addView(browser, 1, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        status.bringToFront()
    }

    inner class Bridge(private val view: String) {
        @JavascriptInterface fun resolve(id: Int, json: String) { calls.remove(id)?.complete(json) }
        @JavascriptInterface fun log(text: String) { event(JSONObject().put("kind", "runtime").put("text", text.take(8000))) }
        @JavascriptInterface fun emit(kind: String, json: String) {
            event(JSONObject().put("kind", "runtime-$kind").put("view", view).put("detail", try { JSONTokener(json).nextValue() } catch (error: Throwable) { json }))
        }
    }

    private fun load(view: WebView, path: String) {
        val name = if (view === control) "control" else "browser"
        leavingViews[name] = true
        // A marker in the document being left, so it can't pass for the new one (the warm load is the same route).
        onMainAsync { view.evaluateJavascript("window.__labLeaving = true", null) }
        val base = if (view === control) runtimeOrigin else origin
        onMain { view.loadUrl(base + path) }
        val deadline = System.currentTimeMillis() + 180_000
        while (System.currentTimeMillis() < deadline) {
            val ready = try { evaluate(view, "!window.__labLeaving && location.origin === '$base' && document.readyState === 'complete' && location.pathname === ${NodeFS.quote(path.substringBefore('?'))}") } catch (error: Throwable) { "false" }
            if (ready == "true") {
                leavingViews[name] = false
                event(JSONObject().put("kind", "navigation").put("view", name).put("path", path))
                return
            }
            Thread.sleep(100)
        }
        throw Failure("Navigation timed out: $path")
    }

    /// An expression's value in the page, as evaluateJavascript gives it (JSON text); waits on the main thread's answer.
    private fun evaluate(view: WebView, expression: String, args: JSONObject = JSONObject()): String {
        val future = CompletableFuture<String>()
        val script = "(function(args){ $DOCUMENT return ($expression) })($args)"
        onMainAsync { view.evaluateJavascript(script) { future.complete(it) } }
        return future.get(30, TimeUnit.SECONDS)
    }

    private fun wait(view: WebView, expression: String, args: JSONObject) {
        val deadline = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < deadline) {
            if (try { evaluate(view, "!!($expression)", args) } catch (error: Throwable) { "false" } == "true") return
            Thread.sleep(50)
        }
        throw Failure("Browser assertion timed out")
    }

    /// An async function body run in the page (`args` its arguments), its value back through LabBridge.resolve.
    private fun js(view: WebView, body: String, args: JSONObject = JSONObject(), timeout: Long = 180_000): Any? {
        val id = nextCall.incrementAndGet()
        val future = CompletableFuture<String>()
        calls[id] = future
        val script = "(async (args) => { let answer; try { const value = await (async () => { $body })(); " +
            "answer = JSON.stringify({ok: true, value: value === undefined ? null : value}) } catch (error) { " +
            "answer = JSON.stringify({ok: false, error: String(error && error.message || error)}) } LabBridge.resolve($id, answer) })($args)"
        onMainAsync { view.evaluateJavascript(script, null) }
        val text = try { future.get(timeout, TimeUnit.MILLISECONDS) } catch (error: Throwable) { calls.remove(id); throw Failure("Script timed out") }
        val answer = JSONObject(text)
        if (!answer.getBoolean("ok")) throw Failure(answer.optString("error"))
        return answer.opt("value")
    }

    // ----- Serving

    /// The run is over: the app no longer needs to stay in the foreground. Chrome stays in front, showing the site.
    private fun bringBack() {
        stopService(android.content.Intent(this, LabService::class.java))
    }

    /// The server's own time for NodeFS's routes, per op: count, handler ms, write ms, bytes, slowest handler ms.
    private val serverStats = ConcurrentHashMap<String, LongArray>()
    internal val recordServed: (String, Long, Long, Long) -> Unit = { target, handle, write, bytes ->
        if (target.startsWith(NodeFS.PREFIX)) {
            val op = target.substring(NodeFS.PREFIX.length).substringBefore('?')
            val row = serverStats.getOrPut(op) { LongArray(5) }
            synchronized(row) { row[0]++; row[1] += handle; row[2] += write; row[3] += bytes; if (handle > row[4]) row[4] = handle }
        }
    }

    internal fun serve(request: Request, site: Boolean = true): Reply {
        val path = NodeFS.split(request.target).first
        if (path == "/__repogo/node/fetch") {
            if (request.headers["x-repogo-fetch-token"] != fetchToken) return Reply(403)
            return Outbound.respond(request)
        }
        NodeFS.handle(request.method, request.target, request.body, root)?.let {
            return Reply(it.status, mapOf("Content-Type" to it.contentType), it.body, it.file)
        }
        if (path.startsWith("/__repogo/node/runtime/")) {
            val name = path.removePrefix("/__repogo/node/runtime/")
            // The runtime's page with its events (host.js's `emit`) sent to the app, as WebKit's message handlers take them.
            if (name == "host.html") {
                val page = File(runtime, "node/host.html").readText()
                return Reply(200, isolated("text/html; charset=utf-8"), (HOST_EVENTS + page).toByteArray())
            }
            return file(File(runtime, "node"), name, true)
        }
        if (!site) return Reply(404)
        if (config?.optString("kind") == "static") return file(appRoot, if (path == "/") "index.html" else path.removePrefix("/"), true)
        return site(request, path)
    }

    private fun isolated(type: String) = mapOf("Content-Type" to type, "Cross-Origin-Opener-Policy" to "same-origin",
        "Cross-Origin-Embedder-Policy" to "require-corp")

    private fun file(base: File, path: String, isolated: Boolean): Reply {
        val file = try { contained(base, path) } catch (error: Throwable) { return Reply(404) }
        if (!file.isFile) return Reply(404)
        val type = TYPES[file.extension] ?: "application/octet-stream"
        return Reply(200, if (isolated) isolated(type) else mapOf("Content-Type" to type), ByteArray(0), file)
    }

    /// The site's own request, answered by its server in the runtime's page: host.js's stream, read a chunk at a time.
    private fun site(request: Request, path: String): Reply {
        val headers = JSONObject()
        for ((name, value) in request.headers) headers.put(name, value)
        val answer = try {
            js(control, "return await window.repogoStreamOpen(args.request)", JSONObject().put("request", JSONObject()
                .put("method", request.method).put("url", request.target).put("headers", headers)
                .put("body", Base64.encodeToString(request.body, Base64.NO_WRAP)))) as JSONObject
        } catch (error: Throwable) {
            event(JSONObject().put("kind", "http").put("path", path).put("status", 500).put("errorBody", error.message))
            return Reply(500, mapOf("Content-Type" to "text/plain"), (error.message ?: "error").toByteArray())
        }
        val status = answer.getInt("status")
        event(JSONObject().put("kind", "http").put("path", path).put("status", status))
        val replyHeaders = LinkedHashMap<String, String>()
        val list = answer.optJSONArray("headers") ?: JSONArray()
        for (index in 0 until list.length()) {
            val pair = list.optJSONArray(index) ?: continue
            if (pair.length() == 2 && !replyHeaders.containsKey(pair.getString(0))) replyHeaders[pair.getString(0)] = pair.getString(1)
        }
        val stream = answer.getInt("stream")
        return Reply(status, replyHeaders, stream = object : Stream {
            @Volatile var done = false
            override fun next(): ByteArray? {
                if (done) return null
                val chunk = js(control, "return await window.repogoStreamRead(args.stream)", JSONObject().put("stream", stream)) as JSONObject
                if (chunk.optBoolean("done")) { done = true; return null }
                return Base64.decode(chunk.optString("body"), Base64.DEFAULT)
            }
            override fun cancel() {
                if (done) return
                done = true
                onMainAsync { control.evaluateJavascript("window.repogoStreamCancel($stream).catch(() => {})", null) }
            }
        })
    }

    private fun contained(base: File, path: String): File {
        val file = File(base, path).canonicalFile
        if (!file.path.startsWith(base.canonicalPath + "/")) throw Failure("Path leaves test folder")
        return file
    }

    // ----- Records

    /// An event for the report; `shell`: from Chrome's page, its own clock kept as `shellMS`.
    internal fun event(value: JSONObject, shell: Boolean = false) {
        if (shell) value.put("shellMS", value.optLong("elapsedMS"))
        value.put("elapsedMS", System.currentTimeMillis() - started)
        val text = value.optString("text")
        if (value.optString("kind") == "runtime" && text.isNotEmpty()) Log.i(TAG, text.take(1000))
        synchronized(events) { if (events.size < 10000) events.add(value) }
        val output = output ?: return
        val now = System.currentTimeMillis()
        if (now - progressAt >= 5000) {
            progressAt = now
            val recent = synchronized(events) { JSONArray(events.takeLast(100)) }
            try { File(output, "progress.json").writeText(JSONObject().put("events", recent).put("phases", phases).toString()) } catch (error: Throwable) {}
        }
    }

    internal fun thermal(): Int = (getSystemService(POWER_SERVICE) as PowerManager).currentThermalStatus

    private fun screenshot(phase: String) {
        val output = output ?: return
        try {
            onMain {
                if (browser.width > 0 && browser.height > 0) {
                    val bitmap = Bitmap.createBitmap(browser.width, browser.height, Bitmap.Config.ARGB_8888)
                    browser.draw(Canvas(bitmap))
                    File(output, "$phase.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 90, it) }
                }
            }
        } catch (error: Throwable) {}
    }

    @Synchronized private fun finish(error: String?) {
        if (ended) return
        ended = true
        val config = config
        val checks = config?.optJSONArray("checks")?.length() ?: 0
        val report = JSONObject().put("schemaVersion", 1).put("id", config?.optString("id") ?: "unknown").put("run", runID)
            .put("status", if (error == null) (if (checks == 0) "unverified" else if ((0 until phases.length()).all { phases.getJSONObject(it).optString("status") == "passed" }) "passed" else "failed") else "failed")
            .put("error", error ?: JSONObject.NULL).put("phases", phases)
            .put("events", synchronized(events) { JSONArray(events) })
            .put("runtimeHash", config?.optString("runtimeHash") ?: "").put("projectHash", config?.optString("projectHash") ?: "")
            .put("workloadHash", config?.optString("workloadHash") ?: "")
            .put("platform", "android").put("engine", engine).put("chrome", chromeVersion ?: JSONObject.NULL).put("device", "${Build.MANUFACTURER} ${Build.MODEL}").put("product", Build.PRODUCT)
            .put("os", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT)
            .put("webView", WebView.getCurrentWebViewPackage()?.let { "${it.packageName} ${it.versionName}" } ?: JSONObject.NULL)
            .put("cores", Runtime.getRuntime().availableProcessors())
            .put("serverStats", JSONObject().also { stats -> for ((op, row) in serverStats) stats.put(op, JSONObject()
                .put("count", row[0]).put("handleMS", row[1] / 1e6).put("writeMS", row[2] / 1e6).put("bytes", row[3]).put("maxHandleMS", row[4] / 1e6)) })
            .put("startedAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(started)))
        output?.let { File(it, "report.json").writeText(report.toString(2)) }
        Log.i(TAG, "Runtime Lab: ${error ?: "finished"} (${report.getString("status")})")
        if (error != null) showStatus("Runtime Lab\n\n$error", Color.RED)
    }

    private fun freeEarlier() {
        for (folder in filesDir.listFiles() ?: emptyArray()) {
            if (folder.name == runID || !File(folder, "case.json").exists()) continue
            for (part in listOf("project", "runtime", "files.json")) File(folder, part).deleteRecursively()
        }
        // Earlier runs' WebView profiles.
        for (folder in dataDir.listFiles() ?: emptyArray()) {
            if (folder.name.startsWith("app_webview_lab-") && folder.name != "app_webview_lab-$runID") folder.deleteRecursively()
        }
    }

    private fun showStatus(text: String, color: Int = Color.DKGRAY) = onMainAsync {
        status.text = text; status.setTextColor(color); status.visibility = android.view.View.VISIBLE; status.bringToFront()
    }

    private fun onMainAsync(block: () -> Unit) { main.post(block) }

    private fun onMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val future = CompletableFuture<Unit>()
        main.post { try { block(); future.complete(Unit) } catch (error: Throwable) { future.completeExceptionally(error) } }
        future.get(60, TimeUnit.SECONDS)
    }

    class Failure(message: String) : Exception(message)

    companion object {
        const val TAG = "RuntimeLab"
        private const val DOCUMENT = "let d = document; try { d = document.querySelector('iframe')?.contentDocument || document } catch (e) {}\n"
        private val TYPES = mapOf("html" to "text/html; charset=utf-8", "js" to "text/javascript; charset=utf-8", "mjs" to "text/javascript; charset=utf-8",
            "json" to "application/json", "wasm" to "application/wasm", "css" to "text/css", "svg" to "image/svg+xml", "png" to "image/png")
        private const val HOST_EVENTS = "<script>window.repogoOn = { log: (text) => LabBridge.log(String(text)), " +
            "exit: (code) => LabBridge.emit('exit', JSON.stringify(code ?? null)), spawn: (detail) => LabBridge.emit('spawn', JSON.stringify(detail ?? null)), " +
            "ready: () => LabBridge.emit('ready', 'null'), change: () => {}, socket: () => {} }</script>\n"
    }
}
