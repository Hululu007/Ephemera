package io.github.ephemera;

import android.app.Application;
import android.os.Build;

public class App extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        // Python 的几个进程也会走到这里：只有主进程才启动程序的核心
        if (getPackageName().equals(processName())) Core.init(this);
    }

    static String processName() {
        if (Build.VERSION.SDK_INT >= 28) return getProcessName();
        try (java.io.FileInputStream in = new java.io.FileInputStream("/proc/self/cmdline")) {
            byte[] b = new byte[256];
            int n = in.read(b);
            int end = 0;
            while (end < n && b[end] != 0) end++;
            return new String(b, 0, end);
        } catch (Exception e) {
            return "";
        }
    }
}
