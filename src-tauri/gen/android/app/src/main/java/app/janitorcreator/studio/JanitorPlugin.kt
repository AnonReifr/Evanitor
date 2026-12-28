package app.janitorcreator.studio

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class ListenArgs {
    lateinit var events: Channel
}

private const val HOME = "https://janitorai.com/"
/** Sans thème choisi : le fond de Paris 3.0. */
private val INK = Color.rgb(11, 12, 22)
private const val LOOK = "look"

/** Dit à l'app que la page répond, puis quand Janitor a répondu à l'enregistrement d'une fiche : son adresse et son code, rien d'autre. */
private const val OBSERVE = """(() => {
    if (window.top !== window) return
    const post = jcsPhone.postMessage.bind(jcsPhone)
    post(JSON.stringify({ ready: location.href }))
    new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
            if (/^https:\/\/janitorai\.com\/hampter\/characters(\/|$)/.test(e.name)) post(JSON.stringify({ answered: e.name, status: e.responseStatus ?? 0 }))
        }
    }).observe({ type: 'resource', buffered: true })
})()"""

/**
 * Ce que seul Android sait faire : la page Janitor au-dessus de l'interface, le coffre des clés, les Téléchargements.
 * La page Janitor ne peut appeler aucune commande de l'app : elle ne sait que rendre la réponse d'une question posée.
 */
@TauriPlugin
class JanitorPlugin(private val activity: Activity) : Plugin(activity) {
    private lateinit var app: WebView
    private lateinit var root: ViewGroup
    private var events: Channel? = null
    /** La couleur du thème : elle se voit derrière les barres du système, et avant la première image. */
    private var ink = INK

    /** La page Janitor et sa barre du haut. */
    private var panel: LinearLayout? = null
    private var page: WebView? = null
    private var shown = false
    /** La page part à ma demande : son formulaire ne pose pas de question. */
    @Volatile private var leaving = false
    private var startScript: ScriptHandler? = null
    private val questions = HashMap<String, Invoke>()

    /** La page Janitor posée dans un écran de l'app. */
    private var play: WebView? = null

    private fun dp(value: Double): Int = Math.round(value * activity.resources.displayMetrics.density).toInt()

    override fun load(webView: WebView) {
        app = webView
        ink = activity.getPreferences(Activity.MODE_PRIVATE).getInt(LOOK, INK)
        activity.runOnUiThread {
            root = activity.findViewById(android.R.id.content)
            root.setBackgroundColor(ink)
            // Encoche, barres du système et clavier : l'app s'arrête où ils commencent.
            ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
                WindowInsetsCompat.CONSUMED
            }
            ViewCompat.requestApplyInsets(root)
            (activity as AppCompatActivity).onBackPressedDispatcher.addCallback(activity, object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() = back()
            })
        }
    }

    /** Retour : la page Janitor d'abord, puis ce que l'interface a d'ouvert, puis l'app se met de côté. */
    private fun back() {
        val view = page
        if (shown && view != null) {
            if (view.canGoBack() && panel?.layoutParams?.height == ViewGroup.LayoutParams.MATCH_PARENT) view.goBack() else closed()
            return
        }
        play?.takeIf { it.parent != null && it.canGoBack() }?.let { return it.goBack() }
        app.evaluateJavascript("window.__jcsBack ? window.__jcsBack() : false") { if (it != "true") activity.moveTaskToBack(true) }
    }

    private fun tell(type: String, vararg values: Pair<String, Any?>) {
        val event = JSObject()
        event.put("type", type)
        for ((key, value) in values) if (value != null) event.put(key, value)
        events?.send(event)
    }

    /** Une erreur devient une réponse, jamais un arrêt de l'app. */
    private fun onUi(invoke: Invoke, work: () -> Unit) = activity.runOnUiThread {
        try {
            work()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The phone refused.")
        }
    }

    @Command
    fun listen(invoke: Invoke) {
        events = invoke.parseArgs(ListenArgs::class.java).events
        invoke.resolve()
    }

    /** Le thème change : les barres du système suivent tout de suite, et au prochain démarrage. */
    @Command
    fun look(invoke: Invoke) = onUi(invoke) {
        ink = Color.parseColor(invoke.getArgs().getString("bg"))
        activity.getPreferences(Activity.MODE_PRIVATE).edit().putInt(LOOK, ink).apply()
        root.setBackgroundColor(ink)
        invoke.resolve()
    }

    // ───────────── Vues web ─────────────
    @SuppressLint("SetJavaScriptEnabled")
    private fun webView(): WebView {
        val view = WebView(activity)
        view.setBackgroundColor(ink)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            allowFileAccess = false
            allowContentAccess = false
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        return view
    }

    private fun allowed(url: Uri): Boolean = url.scheme in setOf("https", "about", "blob", "data")
    private fun isJanitor(url: Uri): Boolean = url.scheme == "https" && (url.host == "janitorai.com" || url.host?.endsWith(".janitorai.com") == true)

    /** Aucune permission matérielle pour le site, aucun lien hors du web. */
    private open inner class Guard : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = !allowed(request.url)
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === page) {
                close()
                tell("gone")
            } else if (view === play) {
                closePlay()
            }
            return true
        }
    }

    private open inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()
        override fun onJsBeforeUnload(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
            if (leaving && view === page) {
                result.confirm()
                return true
            }
            return super.onJsBeforeUnload(view, url, message, result)
        }

        override fun onShowFileChooser(view: WebView, answer: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            (activity as WryActivity).launchActivityForResult(params.createIntent()) { found ->
                answer.onReceiveValue(found?.let { FileChooserParams.parseResult(it.resultCode, it.data) })
            }
            return true
        }

        /** Connexion tierce : petite fenêtre, même session, sans aucun droit sur l'app. Un lien vers Janitor reste dans la page. */
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, message: Message): Boolean {
            if (!isUserGesture) return false
            val window = Dialog(activity, android.R.style.Theme_Material_NoActionBar)
            val popup = webView()
            var first = true
            popup.webViewClient = object : Guard() {
                override fun onPageStarted(opened: WebView, url: String, icon: Bitmap?) {
                    if (first && isJanitor(Uri.parse(url))) {
                        opened.stopLoading()
                        view.loadUrl(url)
                        window.dismiss()
                    }
                    first = false
                }
            }
            popup.webChromeClient = object : Chrome() {
                override fun onCloseWindow(closing: WebView) = window.dismiss()
            }
            window.setContentView(popup)
            window.setOnDismissListener { popup.destroy() }
            (message.obj as WebView.WebViewTransport).webView = popup
            message.sendToTarget()
            window.show()
            return true
        }
    }

    /** Réponse de la page elle-même : 0 tant que rien n'a mal tourné. */
    private var status = 0

    private inner class JanitorClient : Guard() {

        /** Appelé hors du fil de l'interface. L'app regarde passer les requêtes, elle n'en change aucune. */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (isJanitor(url) && url.path?.startsWith("/hampter") == true) {
                val header = { name: String -> request.requestHeaders.entries.firstOrNull { it.key.equals(name, true) }?.value }
                tell("request", "url" to url.toString(), "method" to request.method, "authorization" to header("authorization"), "version" to header("x-app-version"))
            }
            return null
        }

        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) {
            status = 0
            // Les questions posées à l'ancienne page n'auront plus de réponse.
            answerAll()
            tell("started", "url" to url)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) {
                status = response.statusCode
                tell("committed", "url" to request.url.toString(), "status" to status)
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) {
                status = -1
                tell("failed")
            }
        }

        override fun onPageFinished(view: WebView, url: String) {
            tell("finished", "url" to url)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = tell("url", "url" to url)
    }

    private fun answerAll() {
        val waiting = questions.values.toList()
        questions.clear()
        waiting.forEach { it.resolve(JSObject().apply { put("ok", false) }) }
    }

    /** Une réponse de la page. Seule une question que l'app vient de poser est écoutée. */
    private fun heard(text: String) {
        val message = try { JSONObject(text) } catch (_: Exception) { return }
        if (message.has("ready")) {
            val url = message.optString("ready")
            tell("ready", "url" to url)
            // Janitor a répondu normalement : inutile d'attendre la fin du chargement pour le dire.
            if (status == 0) tell("committed", "url" to url, "status" to 200)
            return
        }
        if (message.has("answered")) return tell("answered", "url" to message.optString("answered"), "status" to message.optInt("status"))
        questions.remove(message.optString("id"))?.resolve(JSObject().apply {
            put("ok", message.optBoolean("ok"))
            put("text", message.optString("text"))
        })
    }

    @Command
    fun open(invoke: Invoke) = onUi(invoke) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            return@onUi invoke.reject("Update “Android System WebView” in the Play Store, then open the app again.")
        }
        if (page == null) {
            val view = webView()
            val ours = setOf("https://janitorai.com")
            WebViewCompat.addWebMessageListener(view, "jcsPhone", ours) { _, message, _, main, _ -> if (main) message.data?.let(::heard) }
            WebViewCompat.addDocumentStartJavaScript(view, OBSERVE, ours)
            view.webViewClient = JanitorClient()
            view.webChromeClient = Chrome()
            // Cachée, la page ne sert qu'aux requêtes : ses images attendent que je la regarde.
            view.settings.loadsImagesAutomatically = false
            page = view
            panel = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(ink)
                visibility = View.INVISIBLE
                addView(bar(), LinearLayout.LayoutParams.MATCH_PARENT, dp(56.0))
                addView(view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            }
            // Derrière l'interface tant que je n'ai pas besoin de la voir.
            root.addView(panel, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        invoke.resolve()
    }

    private fun bar(): View = LinearLayout(activity).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(16.0), 0, dp(8.0), 0)
        addView(TextView(activity).apply {
            text = "Janitor AI"
            textSize = 16f
            setTextColor(Color.WHITE)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addView(Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
            text = "Back to the app"
            isAllCaps = false
            setTextColor(Color.rgb(255, 138, 122))
            setOnClickListener { closed() }
        }, ViewGroup.LayoutParams.WRAP_CONTENT, dp(48.0))
    }

    private fun conceal() {
        shown = false
        page?.settings?.loadsImagesAutomatically = false
        panel?.visibility = View.INVISIBLE
        app.bringToFront()
        play?.takeIf { it.parent != null }?.bringToFront()
        app.requestFocus()
    }

    /** Je l'ai fermée moi-même. */
    private fun closed() {
        conceal()
        tell("hidden")
    }

    private fun close() {
        answerAll()
        startScript = null
        page?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            it.destroy()
        }
        panel?.let(root::removeView)
        page = null
        panel = null
        shown = false
    }

    @Command
    fun navigate(invoke: Invoke) = onUi(invoke) {
        val args = invoke.getArgs()
        leaving = args.optBoolean("leaving")
        page?.loadUrl(args.getString("url"))
        invoke.resolve()
    }

    @Command
    fun reload(invoke: Invoke) = onUi(invoke) {
        page?.reload()
        invoke.resolve()
    }

    /** Script lancé avant la page, le temps de l'ouvrir. Vide : il est retiré. */
    @Command
    fun startScript(invoke: Invoke) = onUi(invoke) {
        val view = page ?: return@onUi invoke.reject("No Janitor page.")
        val source = invoke.getArgs().getString("source")
        startScript?.remove()
        startScript = if (source.isEmpty()) null else WebViewCompat.addDocumentStartJavaScript(view, source, setOf("https://janitorai.com"))
        // Un formulaire ne se remplit bien que dans une page affichée : elle l'est, cachée derrière l'interface.
        if (source.isEmpty()) leaving = false else if (!shown) panel?.visibility = View.VISIBLE
        invoke.resolve()
    }

    @Command
    fun run(invoke: Invoke) = onUi(invoke) {
        val view = page ?: return@onUi invoke.reject("No Janitor page.")
        val id = UUID.randomUUID().toString()
        questions[id] = invoke
        val body = invoke.getArgs().getString("body")
        view.evaluateJavascript(
            "typeof jcsPhone === 'undefined' ? 'dead' : ((async () => { let ok = true, text = ''; try { text = String(await (async () => { $body\n })()) } catch { ok = false } jcsPhone.postMessage(JSON.stringify({ id: '$id', ok, text })) })(), 'sent')"
        ) { state ->
            // Une page d'erreur ne répondra jamais : autant le dire tout de suite.
            if (state != "\"sent\"") questions.remove(id)?.resolve(JSObject().apply { put("ok", false) })
        }
    }

    /** En grand, ou seulement en bas de l'écran pour le bouton Create / Update. */
    @Command
    fun show(invoke: Invoke) = onUi(invoke) {
        val box = panel ?: return@onUi invoke.reject("No Janitor page.")
        val height = if (invoke.getArgs().optBoolean("small")) minOf(dp(380.0), root.height * 2 / 3) else ViewGroup.LayoutParams.MATCH_PARENT
        box.layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height, Gravity.BOTTOM)
        box.visibility = View.VISIBLE
        box.bringToFront()
        shown = true
        page?.settings?.loadsImagesAutomatically = true
        page?.requestFocus()
        invoke.resolve()
    }

    @Command
    fun hide(invoke: Invoke) = onUi(invoke) {
        conceal()
        invoke.resolve()
    }

    @Command
    fun cookies(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("cookies", CookieManager.getInstance().getCookie(HOME) ?: "") })
    }

    /** Retire ces cookies, qu'ils soient propres à janitorai.com ou partagés avec ses sous-domaines. */
    @Command
    fun dropCookies(invoke: Invoke) = onUi(invoke) {
        val names = invoke.getArgs().getJSONArray("names")
        val manager = CookieManager.getInstance()
        for (i in 0 until names.length()) {
            val gone = "${names.getString(i)}=; Max-Age=0; Path=/; Secure"
            manager.setCookie(HOME, gone)
            manager.setCookie(HOME, "$gone; Domain=janitorai.com")
        }
        manager.flush()
        invoke.resolve()
    }

    /** Déconnexion : la page, ses cookies et son stockage disparaissent. */
    @Command
    fun destroy(invoke: Invoke) = onUi(invoke) {
        close()
        closePlay()
        WebStorage.getInstance().deleteOrigin("https://janitorai.com")
        CookieManager.getInstance().removeAllCookies {
            CookieManager.getInstance().flush()
            invoke.resolve()
        }
    }

    // ───────────── Page Janitor dans un écran de l'app ─────────────
    private fun playState(): JSObject = JSObject().apply {
        val view = play
        put("url", view?.url ?: "")
        put("title", view?.title ?: "")
        put("loading", view != null && view.progress < 100)
        put("canGoBack", view?.canGoBack() == true)
        put("canGoForward", view?.canGoForward() == true)
    }

    private fun closePlay() {
        play?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            it.destroy()
        }
        play = null
    }

    private fun place(view: WebView, bounds: JSONObject) {
        view.layoutParams = FrameLayout.LayoutParams(maxOf(1, dp(bounds.optDouble("width", 1.0))), maxOf(1, dp(bounds.optDouble("height", 1.0)))).apply {
            leftMargin = dp(bounds.optDouble("x", 0.0))
            topMargin = dp(bounds.optDouble("y", 0.0))
        }
    }

    @Command
    fun playShow(invoke: Invoke) = onUi(invoke) {
        val args = invoke.getArgs()
        val view = play ?: webView().also { made ->
            val moved = { tell("play", "state" to playState()) }
            made.webViewClient = object : Guard() {
                override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) = moved()
                override fun onPageFinished(view: WebView, url: String) = moved()
                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = moved()
            }
            made.webChromeClient = object : Chrome() {
                override fun onReceivedTitle(view: WebView, title: String?) = moved()
            }
            play = made
        }
        place(view, args.getJSONObject("bounds"))
        if (view.parent == null) root.addView(view)
        if (!shown) view.bringToFront()
        val url = args.getString("url")
        if (url.isNotEmpty()) view.loadUrl(url) else if (view.url == null) view.loadUrl(args.getString("home"))
        invoke.resolve(playState())
    }

    @Command
    fun playPlace(invoke: Invoke) = onUi(invoke) {
        play?.takeIf { it.parent != null }?.let { place(it, invoke.getArgs().getJSONObject("bounds")) }
        invoke.resolve()
    }

    @Command
    fun playHide(invoke: Invoke) = onUi(invoke) {
        play?.let { (it.parent as? ViewGroup)?.removeView(it) }
        invoke.resolve()
    }

    @Command
    fun playClose(invoke: Invoke) = onUi(invoke) {
        closePlay()
        invoke.resolve()
    }

    @Command
    fun playState(invoke: Invoke) = onUi(invoke) { invoke.resolve(playState()) }

    @Command
    fun playNavigate(invoke: Invoke) = onUi(invoke) {
        val args = invoke.getArgs()
        play?.let {
            when (args.getString("action")) {
                "back" -> it.goBack()
                "forward" -> it.goForward()
                "reload" -> it.reload()
                "home" -> it.loadUrl(args.getString("home"))
            }
        }
        invoke.resolve(playState())
    }

    // ───────────── Coffre ─────────────
    private val vault by lazy { activity.getSharedPreferences("vault", Context.MODE_PRIVATE) }

    /** La clé naît dans le coffre matériel du téléphone et n'en sort jamais. */
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("jcs-vault", null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder("jcs-vault", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
    }

    private fun answer(invoke: Invoke, work: () -> JSObject?) = Thread {
        try {
            invoke.resolve(work())
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The phone refused.")
        }
    }.start()

    @Command
    fun vaultReady(invoke: Invoke) = answer(invoke) {
        key()
        JSObject().apply { put("ok", true) }
    }

    @Command
    fun vaultWrite(invoke: Invoke) = answer(invoke) {
        val args = invoke.getArgs()
        val name = args.getString("name")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, key())
            updateAAD(name.toByteArray())
        }
        val sealed = cipher.iv + cipher.doFinal(args.getString("value").toByteArray())
        check(vault.edit().putString(name, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()) { "The phone couldn’t save it." }
        null
    }

    @Command
    fun vaultRead(invoke: Invoke) = answer(invoke) {
        val name = invoke.getArgs().getString("name")
        val out = JSObject()
        vault.getString(name, null)?.let {
            val sealed = Base64.decode(it, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, 12))
                updateAAD(name.toByteArray())
            }
            out.put("value", String(cipher.doFinal(sealed, 12, sealed.size - 12)))
        }
        out
    }

    @Command
    fun vaultErase(invoke: Invoke) = answer(invoke) {
        vault.edit().remove(invoke.getArgs().getString("name")).commit()
        null
    }

    // ───────────── Fichiers ─────────────
    /** Copie un fichier choisi dans le cache de l'app, sous son vrai nom. */
    @Command
    fun copyPicked(invoke: Invoke) = answer(invoke) {
        val args = invoke.getArgs()
        val uri = Uri.parse(args.getString("uri"))
        val files = activity.contentResolver
        val name = files.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: uri.lastPathSegment ?: "file"
        val target = File(args.getString("dir"), name.replace(Regex("[/\\\\\\x00-\\x1f]"), "_").trimStart('.').ifEmpty { "file" })
        checkNotNull(files.openInputStream(uri)) { "This file can’t be read." }.use { from -> target.outputStream().use { from.copyTo(it) } }
        JSObject().apply { put("path", target.path) }
    }

    /** Rouvre l'app à neuf : Android ne relance pas un programme qui se ferme. */
    @Command
    fun restart(invoke: Invoke) = onUi(invoke) {
        val launch = activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.component
        activity.startActivity(Intent.makeRestartActivityTask(launch))
        Runtime.getRuntime().exit(0)
    }

    @Command
    fun saveDownload(invoke: Invoke) = answer(invoke) {
        val args = invoke.getArgs()
        val folder = "${Environment.DIRECTORY_DOWNLOADS}/Evanitor"
        val files = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, args.getString("name"))
            put(MediaStore.Downloads.MIME_TYPE, args.getString("mime"))
            put(MediaStore.Downloads.RELATIVE_PATH, folder)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = checkNotNull(files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)) { "The phone refused the file." }
        try {
            checkNotNull(files.openOutputStream(uri)).use { to -> File(args.getString("path")).inputStream().use { it.copyTo(to) } }
        } catch (e: Exception) {
            files.delete(uri, null, null)
            throw e
        }
        files.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        JSObject().apply { put("shown", "$folder/${args.getString("name")}") }
    }

    // ───────────── Mises à jour, téléchargées depuis GitHub (update/android.rs) ─────────────
    private fun signers(path: String?): Pair<Long, Set<String>> {
        val packages = activity.packageManager
        @Suppress("DEPRECATION")
        val flags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        val info = checkNotNull(if (path == null) packages.getPackageInfo(activity.packageName, flags) else packages.getPackageArchiveInfo(path, flags)) { "This file isn’t an app." }
        check(info.packageName == activity.packageName) { "This isn’t an update of this app." }
        @Suppress("DEPRECATION")
        val found = info.signingInfo?.apkContentsSigners?.takeIf { it.isNotEmpty() } ?: info.signatures ?: emptyArray()
        return info.longVersionCode to found.map { it.toCharsString() }.toSet()
    }

    private var update: File? = null

    /** N'accepte que cette app, signée par la même clé, en plus récent. */
    @Command
    fun checkUpdate(invoke: Invoke) = answer(invoke) {
        val file = File(invoke.getArgs().getString("path"))
        val (version, mine) = signers(null)
        val (next, theirs) = signers(file.path)
        check(mine.isNotEmpty() && mine == theirs) { "This update isn’t signed with the same key as the app on the phone." }
        check(next > version) { "The phone already has this version." }
        update = file
        null
    }

    /** Ouvre l'installateur d'Android. La première fois, il demande d'autoriser l'app à en installer. */
    @Command
    fun commitUpdate(invoke: Invoke) = answer(invoke) {
        val file = checkNotNull(update) { "No update to install." }
        update = null
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(activity.packageName)
            setSize(file.length())
        }
        val action = "${activity.packageName}.UPDATE"
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, news: Intent) {
                when (val status = news.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                    PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                        @Suppress("DEPRECATION")
                        val ask = news.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                        activity.startActivity(ask)
                    }
                    else -> {
                        context.unregisterReceiver(this)
                        file.delete()
                        if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                            Toast.makeText(context, news.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Android refused the update.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        ContextCompat.registerReceiver(activity.applicationContext, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("app.apk", 0, file.length()).use { to ->
                file.inputStream().use { it.copyTo(to) }
                session.fsync(to)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            session.commit(PendingIntent.getBroadcast(activity, id, Intent(action).setPackage(activity.packageName), flags).intentSender)
        }
        null
    }
}
