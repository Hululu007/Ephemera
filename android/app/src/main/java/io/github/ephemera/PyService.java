package io.github.ephemera;

import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.Process;
import android.util.Log;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/** 一个 Python 进程：跑完（或者被叫停）整个进程就结束，下次再用是新的 */
public class PyService extends Service {
    public static class P0 extends PyService { }
    public static class P1 extends PyService { }
    public static class P2 extends PyService { }
    public static class P3 extends PyService { }
    public static class P4 extends PyService { }
    public static class P5 extends PyService { }

    private boolean started;

    @Override
    public IBinder onBind(Intent intent) {
        return new Messenger(new Handler(Looper.getMainLooper()) {
            @Override
            public void handleMessage(Message msg) {
                Bundle b = msg.getData();
                if (b.containsKey("reply")) {
                    try {
                        ((Messenger) b.getParcelable("reply")).send(Message.obtain(null, 1, Process.myPid(), 0));
                    } catch (Exception ignored) {
                    }
                }
                if (started) return;
                started = true;
                new Thread(null, () -> {
                    int code = 1;
                    try {
                        if (!Python.isStarted()) Python.start(new AndroidPlatform(getApplicationContext()));
                        code = Python.getInstance().getModule("run").callAttr("main", b.getInt("port"), b.getString("secret"), b.getString("id"), b.getString("args"), getFilesDir().getPath()).toInt();
                    } catch (Throwable e) {
                        Log.e(Core.TAG, "Python", e);
                    }
                    Process.killProcess(Process.myPid());
                }, "python", 8L << 20).start();
            }
        }).getBinder();
    }

    // ---------- 主进程这一侧 ----------
    private static final Class<?>[] SLOTS = {P0.class, P1.class, P2.class, P3.class, P4.class, P5.class};
    private static final Link[] links = new Link[SLOTS.length];
    private static final Map<String, Link> byId = new HashMap<>();

    private static final class Link implements ServiceConnection {
        final int slot;
        final String id;
        final Bundle args;
        int pid;
        boolean stopped;

        Link(int slot, String id, Bundle args) {
            this.slot = slot;
            this.id = id;
            this.args = args;
        }

        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            try {
                args.putParcelable("reply", new Messenger(new Handler(Looper.getMainLooper()) {
                    @Override
                    public void handleMessage(Message msg) {
                        pid = msg.arg1;
                        if (stopped) Process.killProcess(pid);
                    }
                }));
                Message m = Message.obtain();
                m.setData(args);
                new Messenger(binder).send(m);
            } catch (Exception e) {
                gone();
            }
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            gone();
        }

        @Override
        public void onBindingDied(ComponentName name) {
            gone();
        }

        void gone() {
            synchronized (links) {
                if (links[slot] != this) return;
                links[slot] = null;
                byId.remove(id);
            }
            try {
                Core.app.unbindService(this);
            } catch (Exception ignored) {
            }
            try {
                Core.notify("py.gone", new JSONObject().put("id", id));
            } catch (Exception ignored) {
            }
        }
    }

    static void start(JSONObject p) throws Exception {
        Bundle b = new Bundle();
        b.putInt("port", p.getInt("port"));
        b.putString("secret", p.getString("secret"));
        b.putString("id", p.getString("id"));
        b.putString("args", p.getJSONArray("args").toString());
        Link link = null;
        // 刚叫停的那个进程要一小会儿才让出位置
        for (int i = 0; i < 50 && link == null; i++) {
            synchronized (links) {
                for (int s = 0; s < links.length; s++) {
                    if (links[s] != null) continue;
                    link = links[s] = new Link(s, p.getString("id"), b);
                    byId.put(link.id, link);
                    break;
                }
            }
            if (link == null) Thread.sleep(100);
        }
        if (link == null) throw new Exception("同时运行的 Python 脚本太多了");
        final Link l = link;
        boolean ok = Pages.onUi(() -> Core.app.bindService(new Intent(Core.app, SLOTS[l.slot]), l, Context.BIND_AUTO_CREATE));
        if (!ok) {
            l.gone();
            throw new Exception("Python 进程起不来");
        }
    }

    static void stop(String id) {
        Core.ui.post(() -> {
            Link l;
            synchronized (links) {
                l = byId.get(id);
            }
            if (l == null) return;
            l.stopped = true;
            if (l.pid != 0) Process.killProcess(l.pid);
        });
    }

    static void stopAll() {
        synchronized (links) {
            for (Link l : links) if (l != null && l.pid != 0) Process.killProcess(l.pid);
        }
    }
}
