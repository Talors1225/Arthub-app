package skin.arthub.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * ArtHub 内置更新原生插件（方案 B：前端热更新 + 整包 APK 更新）。
 * 纯按需触发，默认零外网请求；下载前校验 SHA-256，解压防 Zip Slip，
 * 自动叠加 APK 内置 mobile-overlay 并幂等注入 HTML。
 */
@CapacitorPlugin(name = "ArthubUpdater")
public class ArthubUpdaterPlugin extends Plugin {
    public static final String APP_VERSION_DISPLAY = "1.0.1 正式版";
    public static final String BUILTIN_WEB_VERSION = "20261231.3";

    private static final String PRIMARY_MANIFEST_URL = "https://arthub.skin/releases/update.json";
    private static final String FALLBACK_MANIFEST_URL = "https://raw.githubusercontent.com/Talors1225/Arthub-app/main/update.json";
    private static final String MARKER_BEGIN = "<!-- arthub-mobile-overlay:begin -->";
    private static final String MARKER_END = "<!-- arthub-mobile-overlay:end -->";

    private static final Pattern MARKER_PATTERN = Pattern.compile(
        "\\s*<!--\\s*arthub-mobile-overlay:begin\\s*-->.*?<!--\\s*arthub-mobile-overlay:end\\s*-->",
        Pattern.DOTALL
    );
    private static final Pattern HEAD_CLOSE_PATTERN = Pattern.compile("</head\\s*>", Pattern.CASE_INSENSITIVE);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    /**
     * 启动时检查是否存在有效且新于内置版本的前端热更新目录。
     * 若 APK 已升级到新版本（nativeVersionCode 不匹配或内置前端 >= 覆盖层），自动清理旧覆盖层。
     */
    public static String getActiveOverridePath(Context ctx) {
        try {
            File overrideDir = new File(ctx.getFilesDir(), "web-override");
            File verFile = new File(overrideDir, "web-version.json");
            File indexFile = new File(overrideDir, "index.html");
            File uiFile = new File(new File(overrideDir, "server"), "offline-ui.js");
            if (!verFile.isFile() || !indexFile.isFile() || !uiFile.isFile()) {
                return null;
            }
            JSONObject meta = new JSONObject(readUtf8(verFile));
            String ver = meta.optString("version", "");
            int targetNative = meta.optInt("nativeVersionCode", -1);
            int curNative = getAppVersionCode(ctx);
            if (ver.isEmpty() || targetNative != curNative || compareVersionStrings(ver, BUILTIN_WEB_VERSION) <= 0) {
                deleteRecursive(overrideDir);
                return null;
            }
            return overrideDir.getAbsolutePath();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static int getAppVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) pi.getLongVersionCode();
            }
            return pi.versionCode;
        } catch (Throwable ignored) {
            return 1;
        }
    }

    private JSObject buildCurrentInfo() {
        Context ctx = getContext();
        String overridePath = getActiveOverridePath(ctx);
        String activeWeb = BUILTIN_WEB_VERSION;
        boolean hasOverride = false;
        if (overridePath != null) {
            try {
                JSONObject meta = new JSONObject(readUtf8(new File(overridePath, "web-version.json")));
                String v = meta.optString("version", "");
                if (!v.isEmpty()) {
                    activeWeb = v;
                    hasOverride = true;
                }
            } catch (Throwable ignored) {
            }
        }
        JSObject info = new JSObject();
        info.put("platform", "android");
        info.put("appVersion", APP_VERSION_DISPLAY);
        info.put("nativeVersionCode", getAppVersionCode(ctx));
        info.put("builtinWebVersion", BUILTIN_WEB_VERSION);
        info.put("webVersion", activeWeb);
        info.put("hasOverride", hasOverride);
        return info;
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject info = buildCurrentInfo();
        info.put("ok", true);
        call.resolve(info);
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        final String customUrl = call.getString("manifestUrl", "").trim();
        executor.execute(() -> {
            try {
                String[] urls = customUrl.isEmpty()
                    ? new String[] { PRIMARY_MANIFEST_URL, FALLBACK_MANIFEST_URL }
                    : new String[] { customUrl };
                String usedUrl = null;
                byte[] data = null;
                String lastErr = null;
                for (String u : urls) {
                    try {
                        data = httpGetBytes(u, 12000);
                        usedUrl = u;
                        break;
                    } catch (Exception ex) {
                        lastErr = ex.getMessage();
                    }
                }
                if (data == null) {
                    call.reject("无法连接更新源：" + (lastErr != null ? lastErr : "网络不可用"));
                    return;
                }
                JSONObject manifest = new JSONObject(new String(data, StandardCharsets.UTF_8));
                JSObject current = buildCurrentInfo();
                int curNative = current.getInt("nativeVersionCode");
                String curWeb = current.getString("webVersion", BUILTIN_WEB_VERSION);

                int minNative = manifest.optInt("minNativeVersionCode", 1);
                JSONObject androidNode = manifest.optJSONObject("android");
                int remoteNative = androidNode != null ? androidNode.optInt("versionCode", curNative) : curNative;
                JSONObject webNode = manifest.optJSONObject("webBundle");
                String remoteWeb = webNode != null ? webNode.optString("version", "") : "";

                String kind = "none";
                JSONObject updateNode = null;
                if (minNative > curNative || remoteNative > curNative) {
                    if (androidNode != null && !androidNode.optString("url", "").isEmpty()) {
                        kind = "native";
                        updateNode = androidNode;
                    }
                } else if (!remoteWeb.isEmpty() && compareVersionStrings(remoteWeb, curWeb) > 0) {
                    if (webNode != null && !webNode.optString("url", "").isEmpty()) {
                        kind = "web";
                        updateNode = webNode;
                    }
                }

                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("kind", kind);
                res.put("source", usedUrl);
                res.put("current", current);
                res.put("manifest", JSObject.fromJSONObject(manifest));
                if (updateNode != null) {
                    res.put("update", JSObject.fromJSONObject(updateNode));
                }
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("检查更新失败：" + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void applyWebUpdate(PluginCall call) {
        final String version = call.getString("version", "").trim();
        final String url = call.getString("url", "").trim();
        final String fallbackUrl = call.getString("fallbackUrl", "").trim();
        final String expectedSha = call.getString("sha256", "").trim().toUpperCase(Locale.ROOT);
        if (version.isEmpty() || url.isEmpty() || expectedSha.isEmpty()) {
            call.reject("缺少必要参数（version/url/sha256）");
            return;
        }

        executor.execute(() -> {
            Context ctx = getContext();
            File tmpZip = new File(ctx.getCacheDir(), "arthub-web-update.zip");
            File overrideDir = new File(ctx.getFilesDir(), "web-override");
            File stagingDir = new File(ctx.getFilesDir(), "web-override.staging");
            File backupDir = new File(ctx.getFilesDir(), "web-override.bak");
            try {
                String usedUrl = downloadWithFallback(url, fallbackUrl, tmpZip);
                String actualSha = sha256File(tmpZip);
                if (!actualSha.equalsIgnoreCase(expectedSha)) {
                    call.reject("热更新包校验失败（SHA-256 不匹配）");
                    return;
                }

                deleteRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IOException("无法创建暂存目录");
                }

                // 1) 安全解压 app/* -> staging/*, server/* -> staging/server/*
                extractWebZip(tmpZip, stagingDir);

                File idx = new File(stagingDir, "index.html");
                File uiJs = new File(new File(stagingDir, "server"), "offline-ui.js");
                if (!idx.isFile() || !uiJs.isFile()) {
                    deleteRecursive(stagingDir);
                    call.reject("热更新包缺少核心入口文件，已中止");
                    return;
                }

                // 2) 从 APK 内置 assets/public/mobile-overlay 复制移动端覆盖层
                copyAssetDir(ctx.getAssets(), "public/mobile-overlay", new File(stagingDir, "mobile-overlay"));

                // 3) 幂等注入所有 HTML 页面（与 sync-from-desktop.ps1 保持一致）
                injectOverlayHtmlRecursive(stagingDir, stagingDir);

                // 4) 写入 web-version.json
                JSONObject meta = new JSONObject();
                meta.put("version", version);
                meta.put("nativeVersionCode", getAppVersionCode(ctx));
                meta.put("sha256", actualSha);
                SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
                iso.setTimeZone(TimeZone.getTimeZone("UTC"));
                meta.put("appliedAt", iso.format(new Date()));
                writeUtf8(new File(stagingDir, "web-version.json"), meta.toString());

                // 5) 原子切换覆盖目录
                deleteRecursive(backupDir);
                if (overrideDir.exists() && !overrideDir.renameTo(backupDir)) {
                    deleteRecursive(overrideDir);
                }
                if (!stagingDir.renameTo(overrideDir)) {
                    if (backupDir.exists()) backupDir.renameTo(overrideDir);
                    throw new IOException("切换热更新目录失败");
                }
                deleteRecursive(backupDir);

                // 6) 通知 Capacitor Bridge 切换基路径并重载
                final String newBasePath = overrideDir.getAbsolutePath();
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("version", version);
                res.put("source", usedUrl);
                call.resolve(res);

                if (getActivity() != null && getBridge() != null) {
                    getActivity().runOnUiThread(() -> {
                        try {
                            getBridge().setServerBasePath(newBasePath);
                        } catch (Throwable ignored) {
                        }
                    });
                }
            } catch (Exception ex) {
                deleteRecursive(stagingDir);
                call.reject("应用热更新失败：" + ex.getMessage());
            } finally {
                // noinspection ResultOfMethodCallIgnored
                tmpZip.delete();
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        final String url = call.getString("url", "").trim();
        final String fallbackUrl = call.getString("fallbackUrl", "").trim();
        final String expectedSha = call.getString("sha256", "").trim().toUpperCase(Locale.ROOT);
        if (url.isEmpty() || expectedSha.isEmpty()) {
            call.reject("缺少必要参数（url/sha256）");
            return;
        }

        executor.execute(() -> {
            Context ctx = getContext();
            File apkFile = new File(ctx.getCacheDir(), "arthub-update.apk");
            try {
                downloadWithFallback(url, fallbackUrl, apkFile);
                String actualSha = sha256File(apkFile);
                if (!actualSha.equalsIgnoreCase(expectedSha)) {
                    // noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                    call.reject("安装包校验失败（SHA-256 不匹配）");
                    return;
                }

                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apkFile);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);

                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("下载或启动安装失败：" + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void rollbackWebUpdate(PluginCall call) {
        executor.execute(() -> {
            Context ctx = getContext();
            File overrideDir = new File(ctx.getFilesDir(), "web-override");
            deleteRecursive(overrideDir);
            JSObject res = buildCurrentInfo();
            res.put("ok", true);
            call.resolve(res);

            if (getActivity() != null && getBridge() != null) {
                getActivity().runOnUiThread(() -> {
                    try {
                        getBridge().setServerAssetPath("public");
                    } catch (Throwable ignored) {
                    }
                });
            }
        });
    }

    private static void extractWebZip(File zipFile, File destRoot) throws IOException {
        String rootCanon = destRoot.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) continue;
                String name = entry.getName().replace('\\', '/').replaceAll("^/+", "");
                String targetRel;
                if (name.startsWith("app/")) {
                    targetRel = name.substring(4);
                } else if (name.startsWith("server/")) {
                    targetRel = name;
                } else {
                    continue;
                }
                if (targetRel.isEmpty() || targetRel.endsWith("/")) continue;
                String lower = targetRel.toLowerCase(Locale.ROOT);
                if (lower.endsWith(".exe") || lower.endsWith(".dll") || lower.endsWith(".pdb")) continue;

                File outFile = new File(destRoot, targetRel);
                String outCanon = outFile.getCanonicalPath();
                if (!outCanon.startsWith(rootCanon)) {
                    throw new IOException("非法压缩包路径：" + name);
                }
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    int n;
                    while ((n = zis.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    private static void copyAssetDir(AssetManager am, String assetPath, File dstDir) throws IOException {
        String[] list = am.list(assetPath);
        if (list == null || list.length == 0) {
            File parent = dstDir.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (InputStream in = am.open(assetPath); FileOutputStream out = new FileOutputStream(dstDir)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            return;
        }
        if (!dstDir.exists()) dstDir.mkdirs();
        for (String child : list) {
            copyAssetDir(am, assetPath + "/" + child, new File(dstDir, child));
        }
    }

    private static void injectOverlayHtmlRecursive(File root, File dir) throws IOException {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                injectOverlayHtmlRecursive(root, f);
            } else if (f.getName().toLowerCase(Locale.ROOT).endsWith(".html")
                && !"404.html".equalsIgnoreCase(f.getName())) {
                String rel = root.toURI().relativize(f.toURI()).getPath();
                boolean isIndex = "index.html".equals(rel);
                String text = readUtf8(f);
                text = MARKER_PATTERN.matcher(text).replaceAll("");
                Matcher m = HEAD_CLOSE_PATTERN.matcher(text);
                if (!m.find()) continue;
                int depth = 0;
                for (int i = 0; i < rel.length(); i++) {
                    if (rel.charAt(i) == '/') depth++;
                }
                StringBuilder prefix = new StringBuilder();
                for (int i = 0; i < depth; i++) prefix.append("../");
                String p = prefix.toString();
                StringBuilder block = new StringBuilder();
                block.append(MARKER_BEGIN).append("\n");
                block.append("    <script src=\"").append(p).append("mobile-overlay/mobile-desktop-shell.js\"></script>\n");
                block.append("    <script src=\"").append(p).append("mobile-overlay/mobile-packs-service.js\"></script>\n");
                if (isIndex) {
                    block.append("    <link rel=\"stylesheet\" href=\"").append(p).append("server/offline-ui.css\" />\n");
                    block.append("    <script defer src=\"").append(p).append("server/offline-ui.js\"></script>\n");
                    block.append("    <link rel=\"stylesheet\" href=\"").append(p).append("mobile-overlay/mobile.css\" />\n");
                }
                block.append("    <script defer src=\"").append(p).append("mobile-overlay/mobile-bridge.js\"></script>\n");
                block.append(MARKER_END);

                String updated = text.substring(0, m.start()) + "\n" + block + "\n  " + text.substring(m.start());
                writeUtf8(f, updated);
            }
        }
    }

    private static String downloadWithFallback(String url, String fallbackUrl, File target) throws IOException {
        try {
            httpDownloadFile(url, target, 60000);
            return url;
        } catch (IOException ex) {
            if (fallbackUrl != null && !fallbackUrl.isEmpty() && !fallbackUrl.equals(url)) {
                httpDownloadFile(fallbackUrl, target, 60000);
                return fallbackUrl;
            }
            throw ex;
        }
    }

    private static byte[] httpGetBytes(String urlStr, int timeoutMs) throws IOException {
        HttpURLConnection conn = openConnection(urlStr, timeoutMs);
        try (InputStream in = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            conn.disconnect();
        }
    }

    private static void httpDownloadFile(String urlStr, File target, int timeoutMs) throws IOException {
        HttpURLConnection conn = openConnection(urlStr, timeoutMs);
        try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } finally {
            conn.disconnect();
        }
    }

    private static HttpURLConnection openConnection(String urlStr, int timeoutMs) throws IOException {
        String current = urlStr;
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", "ArtHub-Android-Updater/1.0");
            conn.setRequestProperty("Cache-Control", "no-cache");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("重定向缺少目标地址");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("重定向次数过多");
    }

    private static String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        byte[] hash = md.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) sb.append(String.format("%02X", b));
        return sb.toString();
    }

    private static String readUtf8(File file) throws IOException {
        try (InputStream in = new FileInputStream(file); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void writeUtf8(File file, String content) throws IOException {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        // noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static int compareVersionStrings(String a, String b) {
        String[] pa = (a == null ? "" : a).split("[.\\-]");
        String[] pb = (b == null ? "" : b).split("[.\\-]");
        int max = Math.max(pa.length, pb.length);
        for (int i = 0; i < max; i++) {
            String sa = i < pa.length ? pa[i] : "0";
            String sb = i < pb.length ? pb[i] : "0";
            try {
                long na = Long.parseLong(sa);
                long nb = Long.parseLong(sb);
                if (na != nb) return Long.compare(na, nb);
            } catch (NumberFormatException ignored) {
                int cmp = sa.compareToIgnoreCase(sb);
                if (cmp != 0) return cmp;
            }
        }
        return 0;
    }
}
