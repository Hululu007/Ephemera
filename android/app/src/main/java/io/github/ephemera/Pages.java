package io.github.ephemera;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.net.http.SslError;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** 嗅探用的隐藏网页：每个请求都先问主程序放不放行 */
final class Pages {
    private static final Map<Integer, WebView> pages = new HashMap<>(); // 只在界面线程上动
    private static final AtomicInteger rid = new AtomicInteger();

    static <T> T onUi(Callable<T> job) throws Exception {
        CompletableFuture<T> f = new CompletableFuture<>();
        Core.ui.post(() -> {
            try {
                f.complete(job.call());
            } catch (Throwable e) {
                f.completeExceptionally(e);
            }
        });
        try {
            return f.get(15, TimeUnit.SECONDS);
        } catch (ExecutionException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : new Exception(e.getCause());
        }
    }

    private static void event(int id, String name, String error) {
        try {
            JSONObject o = new JSONObject().put("id", id).put("name", name);
            if (error != null) o.put("error", error);
            Core.notify("page.event", o);
        } catch (Exception ignored) {
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    static void open(JSONObject p) throws Exception {
        final int id = p.getInt("id");
        final String url = p.getString("url");
        final String ua = p.optString("ua");
        final Map<String, String> headers = new HashMap<>();
        JSONObject h = p.optJSONObject("headers");
        if (h != null) for (java.util.Iterator<String> it = h.keys(); it.hasNext(); ) {
            String k = it.next();
            headers.put(k, h.getString(k));
        }
        onUi(() -> {
            MainActivity a = Core.activity;
            WebView w = new WebView(a != null ? a : Core.app);
            WebSettings s = w.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setSupportMultipleWindows(true); // 弹出的新窗口走 onCreateWindow，一律不开
            s.setJavaScriptCanOpenWindowsAutomatically(false);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            if (!ua.isEmpty()) s.setUserAgentString(ua);
            CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) WebViewCompat.setAudioMuted(w, true);
            w.setWebViewClient(new Client(id, url, ua));
            w.setWebChromeClient(new Quiet());
            w.setFocusable(false);
            w.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            // 放在界面底下：有大小、算「看得见」，网页里的播放器才会照常加载
            if (a != null) a.root().addView(w, 0, new FrameLayout.LayoutParams(1024, 640));
            pages.put(id, w);
            w.loadUrl(url, headers);
            return null;
        });
    }

    static Object eval(int id, String code) throws Exception {
        CompletableFuture<Object> f = new CompletableFuture<>();
        Core.ui.post(() -> {
            WebView w = pages.get(id);
            if (w == null) f.complete(null);
            else w.evaluateJavascript(code, f::complete);
        });
        return f.get(15, TimeUnit.SECONDS);
    }

    static void close(int id) {
        Core.ui.post(() -> {
            WebView w = pages.remove(id);
            if (w == null) return;
            w.stopLoading();
            w.loadUrl("about:blank");
            if (w.getParent() instanceof ViewGroup) ((ViewGroup) w.getParent()).removeView(w);
            w.destroy();
        });
    }

    /** 界面重建时：隐藏网页跟着旧界面一起没了 */
    static void closeAll() {
        for (Integer id : new java.util.ArrayList<>(pages.keySet())) {
            event(id, "gone", null);
            close(id);
        }
    }

    private static final class Client extends WebViewClient {
        private final int id;
        private final String home;
        private final String ua;
        private boolean ready;

        Client(int id, String home, String ua) {
            this.id = id;
            this.home = home;
            this.ua = ua;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
            String u = r.getUrl().toString();
            if (!u.startsWith("http")) return null;
            try {
                JSONObject h = new JSONObject();
                for (Map.Entry<String, String> e : r.getRequestHeaders().entrySet()) h.put(e.getKey(), e.getValue());
                JSONObject q = new JSONObject().put("id", id).put("rid", rid.incrementAndGet()).put("url", u).put("main", r.isForMainFrame()).put("headers", h).put("ua", ua);
                String cookie = CookieManager.getInstance().getCookie(u);
                if (cookie != null) q.put("cookie", cookie);
                Object v = Core.ask("page.request", q, 6000);
                if (v instanceof JSONObject && ((JSONObject) v).optBoolean("cancel")) return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
            } catch (Exception ignored) {
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
            return !r.getUrl().toString().startsWith("http"); // 不跟着网页跳到别的应用里去
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            ready = false;
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            if (ready || url.equals("about:blank")) return;
            ready = true;
            event(id, "dom-ready", null);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (url.equals("about:blank")) return;
            if (!ready) {
                ready = true;
                event(id, "dom-ready", null);
            }
            event(id, "loaded", null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            int c = e.getErrorCode();
            event(id, "failed", c == ERROR_HOST_LOOKUP ? "ERR_NAME_NOT_RESOLVED" : c == ERROR_CONNECT ? "ERR_CONNECTION_REFUSED" : String.valueOf(e.getDescription()));
        }

        @SuppressLint("WebViewClientOnReceivedSslError")
        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.proceed(); // 和电脑版一样：片源网站的证书经常过期，只用来找视频地址
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            event(id, "gone", null);
            close(id);
            return true;
        }
    }

    /** 隐藏网页弹的窗口、提问、授权请求一律当没看见 */
    private static final class Quiet extends WebChromeClient {
        @Override
        public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, Message msg) {
            return false;
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String value, JsPromptResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsBeforeUnload(WebView view, String url, String message, JsResult result) {
            result.confirm();
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            request.deny();
        }
    }

    private Pages() {
    }
}
