package io.github.ephemera;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import java.util.LinkedHashMap;
import java.util.Map;

/** 有事要在后台接着做的时候（局域网联动、下载、投屏、外部播放器在放），挂一条通知，让系统留着程序 */
public class KeepService extends Service {
    private static final String CHANNEL = "keep";
    private static final Map<String, String> reasons = new LinkedHashMap<>();
    private static KeepService self; // 正在运行的这一个
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private int last;

    static void set(String key, boolean on, String why) {
        Core.ui.post(() -> {
            if (on) reasons.put(key, why);
            else if (reasons.remove(key) == null) return;
            if (self != null) {
                self.refresh();
                return;
            }
            if (reasons.isEmpty()) return; // 正在启动的那次自己会收：系统要求启动了就必须先挂出通知，不能半路停掉
            try {
                MainActivity a = Core.activity;
                if (Build.VERSION.SDK_INT >= 33 && a != null && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Core.prefs().getBoolean("askedNotify", false)) {
                    Core.prefs().edit().putBoolean("askedNotify", true).apply();
                    a.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
                }
                Core.app.startForegroundService(new Intent(Core.app, KeepService.class));
            } catch (Exception e) {
                Log.w(Core.TAG, "后台保持不了", e); // 程序已经在后台时系统不许新开，等回到前台再说
            }
        });
    }

    @Override
    public void onCreate() {
        super.onCreate();
        self = this;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "后台运行", NotificationManager.IMPORTANCE_LOW));
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ephemera:keep");
        wake.acquire();
        wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "ephemera:keep");
        wifi.acquire();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        last = startId;
        show();
        refresh();
        return START_NOT_STICKY;
    }

    /** 事情有增减：改通知上的字，都做完了就收 */
    private void refresh() {
        if (reasons.isEmpty()) stopSelfResult(last);
        else show();
    }

    private void show() {
        String text = "";
        for (String x : reasons.values()) if (!x.isEmpty()) text = x;
        Intent back = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification n = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.mipmap.icon_fg)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(text)
                .setContentIntent(PendingIntent.getActivity(this, 0, back, PendingIntent.FLAG_IMMUTABLE))
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
    }

    @Override
    public void onDestroy() {
        self = null;
        if (wake != null) wake.release();
        if (wifi != null) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
