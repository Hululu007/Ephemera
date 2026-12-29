package io.github.ephemera;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

/** 重启应用：主程序和界面在同一个进程里，得有别的进程等它退出以后再把它打开 */
public class RestartActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        int pid = getIntent().getIntExtra("pid", 0);
        Handler ui = new Handler(Looper.getMainLooper());
        if (pid > 0) ui.postDelayed(() -> Process.killProcess(pid), 300); // 留一点时间把东西存完
        ui.postDelayed(() -> {
            startActivity(new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            overridePendingTransition(0, 0);
            finish();
            ui.postDelayed(() -> Process.killProcess(Process.myPid()), 1000);
        }, 700);
    }
}
