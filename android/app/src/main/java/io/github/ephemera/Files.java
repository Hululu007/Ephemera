package io.github.ephemera;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

/** 选文件、存储权限、把视频交给别的应用 */
final class Files {
    private static final int PICK = 11;
    private static final int STORAGE = 12;
    private static CompletableFuture<Intent> picking;
    private static CompletableFuture<Boolean> asking;

    /** 让人选文件或文件夹。安卓给的是一个授权过的地址，主程序要的是真实文件，所以复制一份到程序自己的目录里 */
    static List<String> pick(boolean dir, boolean many, String mime) throws Exception {
        CompletableFuture<Intent> f = new CompletableFuture<>();
        synchronized (Files.class) {
            if (picking != null) picking.complete(null);
            picking = f;
        }
        MainActivity a = Core.need();
        Intent i = new Intent(dir ? Intent.ACTION_OPEN_DOCUMENT_TREE : Intent.ACTION_OPEN_DOCUMENT);
        if (!dir) i.addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
        Core.ui.post(() -> {
            try {
                a.startActivityForResult(i, PICK);
            } catch (Exception e) {
                f.completeExceptionally(new Exception("手机上没有文件管理应用"));
            }
        });
        Intent r;
        try {
            r = f.get();
        } catch (java.util.concurrent.ExecutionException e) {
            throw (Exception) e.getCause();
        }
        List<String> list = new ArrayList<>();
        if (r == null) return list;
        File box = new File(Core.app.getFilesDir(), "data/local/picked/" + Long.toString(System.currentTimeMillis(), 36));
        if (dir) {
            Uri tree = r.getData();
            if (tree == null) return list;
            String top = DocumentsContract.getTreeDocumentId(tree);
            String name = top.substring(Math.max(top.lastIndexOf('/'), top.lastIndexOf(':')) + 1);
            File to = new File(box, safe(name.isEmpty() ? "文件夹" : name));
            copyTree(tree, top, to, 0, new int[]{0});
            list.add(to.getPath());
            return list;
        }
        List<Uri> uris = new ArrayList<>();
        ClipData clip = r.getClipData();
        if (clip != null) for (int k = 0; k < clip.getItemCount(); k++) uris.add(clip.getItemAt(k).getUri());
        else if (r.getData() != null) uris.add(r.getData());
        for (Uri u : uris) list.add(copy(u, new File(box, safe(nameOf(u)))).getPath());
        return list;
    }

    private static String safe(String n) {
        n = n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        return n.equals(".") || n.equals("..") || n.isEmpty() ? "_" : n;
    }

    private static String nameOf(Uri u) {
        try (Cursor c = Core.app.getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) {
        }
        String p = u.getLastPathSegment();
        return p == null ? "文件" : p.substring(p.lastIndexOf('/') + 1);
    }

    private static File copy(Uri from, File to) throws Exception {
        to.getParentFile().mkdirs();
        try (InputStream in = Core.app.getContentResolver().openInputStream(from); FileOutputStream o = new FileOutputStream(to)) {
            if (in == null) throw new Exception("打不开这个文件");
            byte[] b = new byte[1 << 16];
            int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
        }
        return to;
    }

    /** 和电脑版扫描文件夹的范围一样：最多 8 层、3000 个文件，单个不超过 3 MB */
    private static void copyTree(Uri tree, String id, File to, int depth, int[] count) {
        to.mkdirs();
        if (depth > 8) return;
        ContentResolver cr = Core.app.getContentResolver();
        String[] cols = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE};
        try (Cursor c = cr.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id), cols, null, null, null)) {
            while (c != null && c.moveToNext() && count[0] < 3000) {
                String name = safe(c.getString(1) == null ? "_" : c.getString(1));
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2))) {
                    if (!name.startsWith(".") && !name.equals("node_modules")) copyTree(tree, c.getString(0), new File(to, name), depth + 1, count);
                } else if (c.getLong(3) <= 3 << 20) {
                    count[0]++;
                    try {
                        copy(DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)), new File(to, name));
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    static void result(int code, int result, Intent data) {
        if (code != PICK) return;
        synchronized (Files.class) {
            if (picking != null) picking.complete(result == Activity.RESULT_OK ? data : null);
            picking = null;
        }
    }

    /** 往「下载」里写文件：安卓 10 及以下要先得到允许 */
    static boolean storage() throws Exception {
        if (Build.VERSION.SDK_INT > 29) return true;
        MainActivity a = Core.need();
        if (a.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) return true;
        CompletableFuture<Boolean> f = new CompletableFuture<>();
        asking = f;
        Core.ui.post(() -> a.requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE));
        if (!f.get()) throw new Exception("没有存储权限，存不了文件");
        return true;
    }

    static void granted(int code, int[] results) {
        if (code == STORAGE && asking != null) asking.complete(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
    }

    /** 用别的播放器放这个地址 */
    static boolean play(String src, String title) throws Exception {
        MainActivity a = Core.need();
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(src), "video/*").putExtra("title", title).putExtra(Intent.EXTRA_TITLE, title);
        if (a.getPackageManager().resolveActivity(i, 0) == null) throw new Exception("手机上没有能播放视频的应用，可以装 VLC 或 MX Player");
        // 地址是由本程序转发的：别的应用在前面放的时候，自己不能被系统停掉
        KeepService.set("player", true, "正在外部播放器中播放");
        Core.ui.post(() -> a.startActivity(Intent.createChooser(i, "用哪个应用播放")));
        return true;
    }

    static void show(String file) {
        MediaScannerConnection.scanFile(Core.app, new String[]{file}, null, (path, uri) -> {
            try {
                if (uri != null) {
                    Core.open(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, Core.app.getContentResolver().getType(uri)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    return;
                }
            } catch (Exception ignored) {
            }
            try {
                Core.open(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
            } catch (Exception ignored) {
            }
        });
    }

    private Files() {
    }
}
