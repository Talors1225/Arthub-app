package skin.arthub.mobile;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;

/**
 * ArtHub 手机版 · 原生分块文件读取插件
 *
 * 背景：
 *   Capacitor 的 Filesystem.readFile 会把整个文件以一条 base64 字符串经 JS bridge 返回，
 *   资源包里的 3~5MB 贴图会让 bridge JSON 变得非常大，实测在 WebView 里会长时间不返回，
 *   导致模型预览、缩略图生成卡住。
 *
 * 本插件提供分块读取：每次最多读 1MB，返回 base64 分块，JS 侧拼接成 Uint8Array，
 * 让大文件读取变成多次小消息，稳定且可显示进度。
 *
 * 安全限制：只允许读取应用 filesDir/arthub-mobile 下的文件（资源包私有目录）。
 */
@CapacitorPlugin(name = "ArthubFileReader")
public class ArthubFileReaderPlugin extends Plugin {

    private static final String ROOT_SUBDIR = "arthub-mobile";
    private static final int MAX_CHUNK = 4 * 1024 * 1024; // 单次最多 4MB，正常 JS 用 1MB

    @PluginMethod
    public void readChunk(PluginCall call) {
        String path = call.getString("path");
        // 不能直接用 call.getLong("offset")：Capacitor 的 getLong 只接受 Long，
        // 而 JS 桥把普通数字解析成 Integer，会导致永远返回默认值 0 ——
        // 表现为「读分块永远读第一块、缩略图/模型加载无限循环」。
        long offset = optLong(call, "offset", 0L);
        int length = call.getInt("length", 1024 * 1024);
        if (path == null || path.isEmpty()) {
            call.reject("path required");
            return;
        }
        if (length <= 0 || length > MAX_CHUNK) length = Math.min(Math.max(length, 1), MAX_CHUNK);
        try {
            File filesDir = getContext().getApplicationContext().getFilesDir();
            File root = new File(filesDir, ROOT_SUBDIR).getCanonicalFile();
            File target = new File(filesDir, path).getCanonicalFile();
            String rootPath = root.getPath();
            String targetPath = target.getPath();
            if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) {
                call.reject("path is outside of the pack directory");
                return;
            }
            if (!target.isFile()) {
                call.reject("file not found");
                return;
            }
            RandomAccessFile raf = null;
            try {
                raf = new RandomAccessFile(target, "r");
                long size = raf.length();
                if (offset < 0) offset = 0;
                if (offset > size) offset = size;
                int want = (int) Math.min(length, Math.max(0, size - offset));
                byte[] buffer = new byte[want];
                raf.seek(offset);
                int read = 0;
                while (read < want) {
                    int n = raf.read(buffer, read, want - read);
                    if (n <= 0) break;
                    read += n;
                }
                if (read != want) {
                    byte[] trimmed = new byte[read];
                    System.arraycopy(buffer, 0, trimmed, 0, read);
                    buffer = trimmed;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("data", Base64.encodeToString(buffer, Base64.NO_WRAP));
                ret.put("offset", offset);
                ret.put("bytes", read);
                ret.put("size", size);
                ret.put("eof", offset + read >= size);
                call.resolve(ret);
            } finally {
                if (raf != null) {
                    try { raf.close(); } catch (Throwable ignored) { /* noop */ }
                }
            }
        } catch (Throwable t) {
            String message = t.getMessage();
            if (message == null || message.isEmpty()) message = t.getClass().getSimpleName();
            call.reject("读取文件失败：" + message);
        }
    }

    /**
     * 写入 base64 二进制（缩略图 .webp、<input> 导入复制文件、缩略图缓存等）。
     * Capacitor Filesystem v6 的 writeFile/appendFile 不支持 encoding:'base64'
     * （原生会报 Unsupported encoding provided: base64），因此必须走原生写入。
     */
    @PluginMethod
    public void writeBase64(PluginCall call) {
        String path = call.getString("path");
        String data = call.getString("data");
        boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        if (path == null || path.isEmpty()) {
            call.reject("path required");
            return;
        }
        try {
            File filesDir = getContext().getApplicationContext().getFilesDir();
            File root = new File(filesDir, ROOT_SUBDIR).getCanonicalFile();
            File target = new File(filesDir, path).getCanonicalFile();
            String rootPath = root.getPath();
            String targetPath = target.getPath();
            if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) {
                call.reject("path is outside of the pack directory");
                return;
            }
            File parent = target.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                call.reject("无法创建目录");
                return;
            }
            byte[] bytes = Base64.decode(data == null ? "" : data, Base64.DEFAULT);
            FileOutputStream fos = null;
            try {
                fos = new FileOutputStream(target, append);
                fos.write(bytes);
                fos.flush();
            } finally {
                if (fos != null) {
                    try { fos.close(); } catch (Throwable ignored) { /* noop */ }
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("size", target.length());
            ret.put("bytes", bytes.length);
            call.resolve(ret);
        } catch (Throwable t) {
            String message = t.getMessage();
            if (message == null || message.isEmpty()) message = t.getClass().getSimpleName();
            call.reject("写入文件失败：" + message);
        }
    }

    /** 整文件读取为 base64（分块读取失败时的兜底，小文件用）。 */
    @PluginMethod
    public void readBase64(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("path required");
            return;
        }
        RandomAccessFile raf = null;
        try {
            File filesDir = getContext().getApplicationContext().getFilesDir();
            File root = new File(filesDir, ROOT_SUBDIR).getCanonicalFile();
            File target = new File(filesDir, path).getCanonicalFile();
            String rootPath = root.getPath();
            String targetPath = target.getPath();
            if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) {
                call.reject("path is outside of the pack directory");
                return;
            }
            if (!target.isFile()) {
                call.reject("file not found");
                return;
            }
            long size = target.length();
            if (size > 64L * 1024 * 1024) {
                call.reject("file too large for readBase64");
                return;
            }
            byte[] buffer = new byte[(int) size];
            raf = new RandomAccessFile(target, "r");
            raf.readFully(buffer);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("data", Base64.encodeToString(buffer, Base64.NO_WRAP));
            ret.put("size", size);
            call.resolve(ret);
        } catch (Throwable t) {
            String message = t.getMessage();
            if (message == null || message.isEmpty()) message = t.getClass().getSimpleName();
            call.reject("读取文件失败：" + message);
        } finally {
            if (raf != null) {
                try { raf.close(); } catch (Throwable ignored) { /* noop */ }
            }
        }
    }

    /** 读取可选的 long 参数；兼容 JS 数字被解析成 Integer/Long/Double 的情况。 */
    private static long optLong(PluginCall call, String name, long fallback) {
        try {
            JSObject data = call.getData();
            if (data == null) return fallback;
            Object value = data.opt(name);
            if (value instanceof Number) return ((Number) value).longValue();
        } catch (Throwable ignored) {
            /* 返回默认值 */
        }
        return fallback;
    }

    /** 返回文件大小（可选，JS 用于预分配） */
    @PluginMethod
    public void stat(PluginCall call) {
        String path = call.getString("path");
        JSObject ret = new JSObject();
        try {
            File filesDir = getContext().getApplicationContext().getFilesDir();
            File root = new File(filesDir, ROOT_SUBDIR).getCanonicalFile();
            File target = new File(filesDir, path == null ? "" : path).getCanonicalFile();
            String rootPath = root.getPath();
            String targetPath = target.getPath();
            if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) {
                call.reject("path is outside of the pack directory");
                return;
            }
            if (!target.isFile()) {
                call.reject("file not found");
                return;
            }
            ret.put("ok", true);
            ret.put("size", target.length());
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("读取文件信息失败");
        }
    }
}
