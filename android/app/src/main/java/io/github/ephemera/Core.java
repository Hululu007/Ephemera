package io.github.ephemera;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.ProxyInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.system.Os;
import android.util.Log;
import android.webkit.CookieManager;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** 程序的核心：准备文件，运行 Node（主程序），和它来回传话 */
final class Core {
    static final String TAG = "Ephemera";
    static Context app;
    static final Handler ui = new Handler(Looper.getMainLooper());
    static MainActivity activity;
    static String url;
    static String token;
    static String fatal;

    private static OutputStream out;
    private static final Object lock = new Object();
    private static final ExecutorService pool = Executors.newCachedThreadPool();
    private static final AtomicInteger seq = new AtomicInteger();
    private static final Map<Integer, Reply> waiting = new ConcurrentHashMap<>();

    private static final class Reply {
        final CountDownLatch latch = new CountDownLatch(1);
        Object value;
    }

    static native int startNode(String[] args);

    static void init(Context context) {
        app = context.getApplicationContext();
        Thread t = new Thread(null, () -> {
            try {
                run();
            } catch (Throwable e) {
                Log.e(TAG, "启动失败", e);
                fail("启动失败：" + e);
            }
        }, "node", 16L << 20);
        t.start();
    }

    static SharedPreferences prefs() {
        return app.getSharedPreferences("core", Context.MODE_PRIVATE);
    }

    static File downloads() {
        return Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
    }

    private static void run() throws Exception {
        File root = new File(app.getFilesDir(), "app");
        File data = new File(app.getFilesDir(), "data");
        unpack(root);
        data.mkdirs();

        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder hex = new StringBuilder();
        for (byte x : b) hex.append(String.format("%02x", x));
        String secret = hex.toString();
        ServerSocket server = new ServerSocket();
        server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
        Thread accept = new Thread(() -> listen(server, secret), "bridge");
        accept.start();

        JSONObject boot = new JSONObject();
        boot.put("os", "android");
        boot.put("port", server.getLocalPort());
        boot.put("token", secret);
        boot.put("root", root.getPath());
        boot.put("data", data.getPath());
        boot.put("downloads", downloads().getPath());
        boot.put("dark", systemDark());
        Os.setenv("EPHEMERA_MOBILE", boot.toString(), true);
        Os.setenv("HOME", app.getFilesDir().getPath(), true);
        Os.setenv("TMPDIR", app.getCacheDir().getPath(), true);
        System.loadLibrary("node");
        System.loadLibrary("ephemera");
        int code = startNode(new String[]{"node", new File(root, "mobile/boot.js").getPath()});
        Log.e(TAG, "主程序结束了：" + code);
        fail("程序意外停止（" + code + "），请重新打开");
    }

    /** 第一次打开、或者换了新版本：把主程序的文件解到程序自己的目录里 */
    private static void unpack(File root) throws Exception {
        String stamp = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).lastUpdateTime + "";
        if (stamp.equals(prefs().getString("stamp", "")) && new File(root, "package.json").exists()) return;
        remove(root);
        String base = root.getCanonicalPath() + File.separator;
        byte[] buf = new byte[1 << 16];
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(app.getAssets().open("app.zip"), 1 << 16))) {
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                File f = new File(root, e.getName());
                if (!(f.getCanonicalPath() + File.separator).startsWith(base)) throw new SecurityException(e.getName());
                if (e.isDirectory()) {
                    f.mkdirs();
                    continue;
                }
                f.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(f)) {
                    int n;
                    while ((n = zip.read(buf)) > 0) o.write(buf, 0, n);
                }
            }
        }
        prefs().edit().putString("stamp", stamp).commit();
    }

    static void remove(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File x : list) remove(x);
        f.delete();
    }

    // ---------- 和主程序传话：一行一条 JSON ----------
    private static void listen(ServerSocket server, String secret) {
        while (true) {
            try {
                Socket s = server.accept();
                s.setTcpNoDelay(true);
                BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8), 1 << 16);
                String first = in.readLine();
                if (first == null || !secret.equals(new JSONObject(first).optString("token"))) {
                    s.close();
                    continue;
                }
                out = s.getOutputStream();
                String line;
                while ((line = in.readLine()) != null) take(new JSONObject(line));
            } catch (Exception e) {
                Log.w(TAG, "连接断了", e);
            }
        }
    }

    private static void write(JSONObject o) {
        byte[] b = (o.toString() + "\n").getBytes(StandardCharsets.UTF_8);
        synchronized (lock) {
            try {
                if (out != null) {
                    out.write(b);
                    out.flush();
                }
            } catch (Exception e) {
                Log.w(TAG, "发不出去", e);
            }
        }
    }

    private static void take(JSONObject m) {
        if (m.has("re")) {
            Reply r = waiting.remove(m.optInt("re"));
            if (r != null) {
                r.value = m.opt("r");
                r.latch.countDown();
            }
            return;
        }
        int id = m.optInt("id");
        String name = m.optString("m");
        JSONObject p = m.optJSONObject("p");
        final JSONObject params = p == null ? new JSONObject() : p;
        pool.execute(() -> {
            Object value = null;
            String error = null;
            try {
                value = handle(name, params);
            } catch (Throwable e) {
                Log.w(TAG, name, e);
                error = e.getMessage() == null ? e.toString() : e.getMessage();
            }
            if (id == 0) return;
            try {
                JSONObject r = new JSONObject().put("re", id);
                if (error != null) r.put("e", error);
                else r.put("r", value == null ? JSONObject.NULL : value);
                write(r);
            } catch (Exception ignored) {
            }
        });
    }

    static void notify(String name, JSONObject p) {
        pool.execute(() -> {
            try {
                write(new JSONObject().put("m", name).put("p", p));
            } catch (Exception ignored) {
            }
        });
    }

    /** 问主程序一句，等它回答（不能在界面线程上用） */
    static Object ask(String name, JSONObject p, long ms) {
        int id = seq.incrementAndGet();
        Reply r = new Reply();
        waiting.put(id, r);
        try {
            write(new JSONObject().put("id", id).put("m", name).put("p", p));
            if (r.latch.await(ms, TimeUnit.MILLISECONDS)) return r.value;
        } catch (Exception ignored) {
        }
        waiting.remove(id);
        return null;
    }

    static void fail(String text) {
        fatal = text;
        ui.post(() -> {
            if (activity != null) activity.showFatal(text);
        });
    }

    static MainActivity need() throws Exception {
        MainActivity a = activity;
        if (a == null) throw new Exception("程序没有显示在屏幕上");
        return a;
    }

    /** 主程序让系统这一侧做的事 */
    private static Object handle(String name, JSONObject p) throws Exception {
        switch (name) {
            case "ready":
                token = p.getString("token");
                url = p.getString("url");
                CookieManager.getInstance().setCookie(url, "jzui=" + token + "; path=/; HttpOnly; SameSite=Strict");
                ui.post(() -> {
                    if (activity != null) activity.load();
                });
                return null;
            case "ui.reload":
                ui.post(() -> {
                    if (activity != null) activity.reload();
                });
                return null;
            case "quit":
            case "restart":
                ui.post(() -> leave(name.equals("restart")));
                return null;
            case "alert": {
                String text = p.optString("text");
                fail(p.optString("title") + "\n" + text);
                return null;
            }
            case "bars":
                ui.post(() -> {
                    if (activity != null) activity.bars(p.optBoolean("light"));
                });
                return null;
            case "theme":
                prefs().edit().putString("theme", p.optString("mode", "system")).apply();
                // 系统的启动画面在程序起来之前就画好了：把主题告诉系统，底色才对得上
                if (Build.VERSION.SDK_INT >= 31) {
                    String mode = p.optString("mode", "system");
                    ((UiModeManager) app.getSystemService(Context.UI_MODE_SERVICE)).setApplicationNightMode(mode.equals("dark") ? UiModeManager.MODE_NIGHT_YES : mode.equals("light") ? UiModeManager.MODE_NIGHT_NO : UiModeManager.MODE_NIGHT_AUTO);
                }
                return null;
            case "copy":
                ui.post(() -> ((ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("", p.optString("text"))));
                return true;
            case "open":
                open(new Intent(Intent.ACTION_VIEW, Uri.parse(p.getString("url"))));
                return true;
            case "open.video":
                return Files.play(p.getString("src"), p.optString("title"));
            case "open.file":
                Files.show(p.getString("file"));
                return true;
            case "pick":
                return new JSONArray(Files.pick(p.optBoolean("dir"), p.optBoolean("many"), p.optString("mime", "*/*")));
            case "storage":
                return Files.storage();
            case "alive":
                KeepService.set("main", p.optBoolean("on"), p.optString("why"));
                return null;
            case "network":
                return network();
            case "proxyFor":
                return proxyFor(p.getString("url"));
            case "proxy":
                proxy(p);
                return null;
            case "cookie":
                CookieManager.getInstance().setCookie(p.getString("url"), p.getString("name") + "=" + p.getString("value") + "; path=" + p.optString("path", "/"));
                return null;
            case "cache.clear":
                return Pages.onUi(() -> {
                    if (activity != null) activity.web().clearCache(true);
                    return null;
                });
            case "cache.size":
                return size(new File(app.getCacheDir(), "WebView")) + size(new File(app.getCacheDir(), "org.chromium.android_webview"));
            case "page.open":
                Pages.open(p);
                return null;
            case "page.eval":
                return Pages.eval(p.getInt("id"), p.getString("code"));
            case "page.close":
                Pages.close(p.getInt("id"));
                return null;
            case "py.start":
                PyService.start(p);
                return true;
            case "py.stop":
                PyService.stop(p.getString("id"));
                return null;
            default:
                throw new Exception("不认识的请求：" + name);
        }
    }

    static void open(Intent i) throws Exception {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            app.startActivity(i);
        } catch (android.content.ActivityNotFoundException e) {
            throw new Exception("手机上没有能打开它的应用");
        }
    }

    static void leave(boolean restart) {
        PyService.stopAll();
        KeepService.set("main", false, "");
        Activity a = activity;
        if (restart) {
            // 界面开在自己这个进程里会跟着一起被收掉：交给另一个进程，等这边退干净再打开
            app.startActivity(new Intent(app, RestartActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK).putExtra("pid", Process.myPid()));
            return;
        }
        if (a != null) a.finishAndRemoveTask();
        // 主程序和界面在同一个进程里：给它一点时间把东西存完，然后整个退出
        ui.postDelayed(() -> Process.killProcess(Process.myPid()), 600);
    }

    static boolean systemDark() {
        return (app.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private static long size(File f) {
        File[] list = f.listFiles();
        if (list == null) return f.length();
        long n = 0;
        for (File x : list) n += size(x);
        return n;
    }

    // ---------- 网络 ----------
    /** 各个网卡的地址，写法和 Node 的 os.networkInterfaces() 一样 */
    private static JSONObject network() throws Exception {
        JSONObject r = new JSONObject();
        ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
        for (Network n : cm.getAllNetworks()) {
            LinkProperties lp = cm.getLinkProperties(n);
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (lp == null || nc == null || lp.getInterfaceName() == null) continue;
            // 手机流量和 VPN 的地址，同一个 Wi-Fi 里的设备连不到
            if (nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) || nc.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            put(r, lp.getInterfaceName(), lp.getLinkAddresses().stream().map(LinkAddress::getAddress).toArray(InetAddress[]::new));
        }
        // 手机自己开的热点不算一个「网络」，要另外找
        try {
            java.util.Enumeration<java.net.NetworkInterface> e = java.net.NetworkInterface.getNetworkInterfaces();
            while (e != null && e.hasMoreElements()) {
                java.net.NetworkInterface i = e.nextElement();
                if (!i.isUp() || i.isLoopback() || r.has(i.getName()) || !i.getName().matches("(ap|swlan|wlan|softap|eth).*")) continue;
                put(r, i.getName(), java.util.Collections.list(i.getInetAddresses()).toArray(new InetAddress[0]));
            }
        } catch (Exception ignored) {
        }
        return r;
    }

    private static void put(JSONObject r, String name, InetAddress[] list) throws Exception {
        JSONArray a = new JSONArray();
        for (InetAddress x : list) if (x instanceof Inet4Address && !x.isLoopbackAddress()) a.put(new JSONObject().put("address", x.getHostAddress()).put("family", "IPv4").put("internal", false));
        if (a.length() > 0) r.put(name, a);
    }

    private static String proxyFor(String target) {
        try {
            for (Proxy x : ProxySelector.getDefault().select(new URI(target))) {
                if (x.type() == Proxy.Type.DIRECT || !(x.address() instanceof InetSocketAddress)) continue;
                InetSocketAddress a = (InetSocketAddress) x.address();
                return (x.type() == Proxy.Type.SOCKS ? "SOCKS5 " : "PROXY ") + a.getHostString() + ":" + a.getPort();
            }
        } catch (Exception ignored) {
        }
        return "DIRECT";
    }

    /** 隐藏网页用的代理（整个程序里的网页共用一份；界面自己的本机地址始终直连） */
    private static void proxy(JSONObject p) throws Exception {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) return;
        CountDownLatch done = new CountDownLatch(1);
        ui.post(() -> {
            try {
                String mode = p.optString("mode");
                if (mode.equals("system")) {
                    ProxyController.getInstance().clearProxyOverride(Runnable::run, done::countDown);
                    return;
                }
                ProxyConfig.Builder b = new ProxyConfig.Builder();
                if (mode.equals("direct")) b.addDirect();
                else {
                    b.addProxyRule(p.optString("proxyRules"));
                    b.addBypassRule("127.0.0.1");
                    b.addBypassRule("localhost");
                    for (String x : p.optString("proxyBypassRules").split(",")) if (!x.isEmpty() && !x.startsWith("<") && !x.contains(":")) b.addBypassRule(x);
                }
                ProxyController.getInstance().setProxyOverride(b.build(), Runnable::run, done::countDown);
            } catch (Exception e) {
                Log.w(TAG, "代理设置不了", e);
                done.countDown();
            }
        });
        done.await(5, TimeUnit.SECONDS);
    }

    static String read(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        return o.toString("UTF-8");
    }

    private Core() {
    }
}
