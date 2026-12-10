package io.github.minhcell.ghepsong;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final int REQ_PICK = 41;
    private static final long MAX_FILE = 30L * 1024 * 1024;

    private WebView web;
    private ValueCallback<Uri[]> pickCb;
    private boolean pageReady = false;
    private final List<Uri> pending = new ArrayList<>();
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(Color.parseColor("#0F3D5E"));
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);

        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return !url.startsWith("file:///android_asset/");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pickCb != null) pickCb.onReceiveValue(null);
                pickCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/csv", "text/comma-separated-values",
                        "text/plain", "application/csv", "application/vnd.ms-excel", "application/octet-stream"});
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(Intent.createChooser(i, "Chọn file CSV đo sóng"), REQ_PICK);
                } catch (Exception e) {
                    pickCb = null;
                    toast("Không mở được trình chọn file");
                    return false;
                }
                return true;
            }
        });
        collectIncoming(getIntent());
        web.loadUrl("file:///android_asset/web/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        collectIncoming(intent);
        if (pageReady) flushPending();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req != REQ_PICK) { super.onActivityResult(req, res, data); return; }
        if (pickCb == null) return;
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            List<Uri> list = new ArrayList<>();
            ClipData cd = data.getClipData();
            if (cd != null) for (int k = 0; k < cd.getItemCount(); k++) list.add(cd.getItemAt(k).getUri());
            else if (data.getData() != null) list.add(data.getData());
            out = list.toArray(new Uri[0]);
        }
        pickCb.onReceiveValue(out);
        pickCb = null;
    }

    @Override
    public void onBackPressed() {
        new AlertDialog.Builder(this).setMessage("Thoát Ghép Sóng CGI?")
                .setPositiveButton("Thoát", (d, w) -> finish())
                .setNegativeButton("Ở lại", null).show();
    }

    /* ---------- File được chia sẻ / mở bằng app ---------- */
    private void collectIncoming(Intent it) {
        if (it == null) return;
        String act = it.getAction();
        if (Intent.ACTION_VIEW.equals(act) && it.getData() != null) {
            pending.add(it.getData());
        } else if (Intent.ACTION_SEND.equals(act)) {
            Parcelable p = it.getParcelableExtra(Intent.EXTRA_STREAM);
            if (p instanceof Uri) pending.add((Uri) p);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
            ArrayList<Parcelable> ps = it.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (ps != null) for (Parcelable p : ps) if (p instanceof Uri) pending.add((Uri) p);
        }
    }

    private void flushPending() {
        final List<Uri> list = new ArrayList<>(pending);
        pending.clear();
        if (list.isEmpty()) return;
        new Thread(() -> {
            for (Uri u : list) {
                try {
                    byte[] data = readAll(u);
                    final String name = displayName(u);
                    final String b64 = Base64.encodeToString(data, Base64.NO_WRAP);
                    ui.post(() -> web.evaluateJavascript("window.GSAddFile && GSAddFile(" + jsStr(name) + "," + jsStr(b64) + ")", null));
                } catch (Exception e) {
                    ui.post(() -> toast("Không đọc được file: " + e.getMessage()));
                }
            }
        }).start();
    }

    private byte[] readAll(Uri u) throws Exception {
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) throw new Exception("rỗng");
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            long total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_FILE) throw new Exception("file quá lớn");
                bo.write(buf, 0, n);
            }
            return bo.toByteArray();
        }
    }

    private String displayName(Uri u) {
        String name = null;
        if (ContentResolver.SCHEME_CONTENT.equals(u.getScheme())) {
            try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
        }
        if (name == null) name = u.getLastPathSegment();
        if (name == null) name = "file_" + System.currentTimeMillis() + ".csv";
        int k = name.lastIndexOf('/');
        return k >= 0 ? name.substring(k + 1) : name;
    }

    private static String jsStr(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '<': b.append("\\u003c"); break;
                default:
                    if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    private void toast(String m) { Toast.makeText(this, m, Toast.LENGTH_LONG).show(); }

    /* ---------- Lưu file kết quả ---------- */
    private void saveResult(String name, String mime, String content) {
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        File shareFile;
        try {
            File dir = new File(getCacheDir(), "out");
            if (!dir.exists()) dir.mkdirs();
            shareFile = new File(dir, name);
            try (FileOutputStream fo = new FileOutputStream(shareFile)) { fo.write(bytes); }
        } catch (Exception e) {
            toast("Lỗi ghi file: " + e.getMessage());
            return;
        }
        String where;
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GhepSongCGI");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (u == null) throw new Exception("không tạo được file");
                try (OutputStream os = getContentResolver().openOutputStream(u)) {
                    if (os == null) throw new Exception("không mở được file");
                    os.write(bytes);
                }
                where = "Download/GhepSongCGI/" + name;
            } else {
                File d = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "GhepSongCGI");
                if (!d.exists()) d.mkdirs();
                File f = new File(d, name);
                try (FileOutputStream fo = new FileOutputStream(f)) { fo.write(bytes); }
                where = f.getAbsolutePath();
            }
        } catch (Exception e) {
            where = null;
        }
        final Uri shareUri = OutProvider.uriFor(shareFile);
        final String fMime = mime;
        new AlertDialog.Builder(this)
                .setTitle("Đã xuất " + name)
                .setMessage(where != null ? "Đã lưu vào: " + where : "Không lưu được vào thư mục Download, hãy dùng Chia sẻ.")
                .setPositiveButton("Chia sẻ", (d, w) -> {
                    Intent s = new Intent(Intent.ACTION_SEND);
                    s.setType(fMime);
                    s.putExtra(Intent.EXTRA_STREAM, shareUri);
                    s.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(s, "Chia sẻ kết quả"));
                })
                .setNeutralButton("Mở", (d, w) -> {
                    Intent o = new Intent(Intent.ACTION_VIEW);
                    o.setDataAndType(shareUri, fMime);
                    o.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try { startActivity(o); } catch (Exception e) { toast("Không có app mở được file này (Google Earth / Excel)"); }
                })
                .setNegativeButton("Đóng", null)
                .show();
    }

    /* ---------- Cầu nối JavaScript ---------- */
    private class Bridge {
        @JavascriptInterface
        public void saveState(String json) {
            try (FileOutputStream fo = new FileOutputStream(new File(getFilesDir(), "state.json"))) {
                fo.write(json.getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String loadState() {
            File f = new File(getFilesDir(), "state.json");
            if (!f.exists()) return null;
            try (InputStream in = new java.io.FileInputStream(f)) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                return new String(bo.toByteArray(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                return null;
            }
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String content) {
            ui.post(() -> saveResult(name, mime, content));
        }

        @JavascriptInterface
        public void copy(String text) {
            ui.post(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("toa do", text));
            });
        }

        @JavascriptInterface
        public void openGeo(String lat, String lon) {
            ui.post(() -> {
                try {
                    Uri u = Uri.parse("geo:" + lat + "," + lon + "?q=" + lat + "," + lon);
                    startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW, u), "Mở vị trí bằng"));
                } catch (Exception e) {
                    toast("Không có app bản đồ");
                }
            });
        }

        @JavascriptInterface
        public void ready() {
            ui.post(() -> { pageReady = true; flushPending(); });
        }
    }
}
