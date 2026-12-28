package skin.arthub.mobile;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * ArtHub 手机版 · 原生文件夹选择与导入插件
 *
 * 背景：
 *   Android WebView 的 <input type="file" webkitdirectory> 实际会打开「文件选择器」，
 *   无法选择文件夹（Capacitor 的 WebChromeClient 只转发 MODE_OPEN_MULTIPLE 等模式）；
 *   WebView 也没有 File System Access API 的 showDirectoryPicker。
 *   因此在原生侧用 SAF（ACTION_OPEN_DOCUMENT_TREE）真正选择文件夹。
 *
 * 流程（两段式，避免 JS 端 120 秒超时）：
 *   1. JS 调 pickFolder()：拉起系统「选择文件夹」界面，选中后立刻 resolve
 *      { ok, token, name }，同时后台线程开始把整个目录树复制到应用私有目录：
 *      filesDir/arthub-mobile/imports/<token>/<相对路径>
 *   2. JS 轮询 getStatus({token})：{ state: copying/done/error, copied, bytes, truncated,
 *      files:[{rel,size}], error }；done 后再把虚拟路径交给 /__packs/add。
 *
 * 说明：只复制、不修改用户原文件夹；所有文件在应用卸载时随私有目录一起清除。
 */
@CapacitorPlugin(name = "ArthubFolderPicker")
public class ArthubFolderPickerPlugin extends Plugin {

    private static final String TAG = "ArthubFolderPicker";
    private static final int MAX_FILES = 20000;          // 单次导入文件数上限
    private static final int MAX_DEPTH = 12;             // 目录递归深度上限
    private static final long MAX_BYTES = 8L * 1024L * 1024L * 1024L; // 8GB 上限
    private static final Map<String, ImportJob> JOBS = new ConcurrentHashMap<>();

    /** 一次导入任务（后台复制线程写、JS 轮询读） */
    private static final class ImportJob {
        final String token;
        final String name;
        final File rootDir;
        final List<JSObject> files = new ArrayList<>();
        volatile String state = "copying";
        volatile int copied = 0;
        volatile long bytes = 0;
        volatile boolean truncated = false;
        volatile boolean queriedNull = false;
        volatile int skippedRead = 0;
        volatile String lastReadError = "";
        volatile String error = "";

        ImportJob(String token, String name, File rootDir) {
            this.token = token;
            this.name = name;
            this.rootDir = rootDir;
        }
    }

    /* ---------------- 对外方法 ---------------- */

    /** Fixed export location. Do not take an arbitrary path or file from the web layer. */
    @PluginMethod
    public void openExportFolder(PluginCall call) {
        Uri folder = DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents", "primary:Documents/ArtHub");
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(folder, DocumentsContract.Document.MIME_TYPE_DIR);
        try {
            getActivity().startActivity(view);
            call.resolve();
        } catch (RuntimeException unavailable) {
            call.reject("请在文件管理器中打开 Documents/ArtHub");
        }
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        try {
            startActivityForResult(call, intent, "folderPicked");
        } catch (Throwable t) {
            call.reject("打开系统文件夹选择器失败：" + safeMessage(t));
        }
    }

    /**
     * 直接选择单个 .zip 压缩包并自动解压导入。
     * 用于绕过澎湃OS / 高版本安卓上 ACTION_OPEN_DOCUMENT_TREE 被限制或返回空目录的问题。
     */
    @PluginMethod
    public void pickZip(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
            "application/zip",
            "application/x-zip-compressed",
            "application/octet-stream"
        });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(call, intent, "zipPicked");
        } catch (Throwable t) {
            call.reject("打开文件选择器失败：" + safeMessage(t));
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        String token = call.getString("token");
        ImportJob job = token == null ? null : JOBS.get(token);
        if (job == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "导入任务不存在或应用已重启，请重新选择文件夹");
            call.resolve(ret);
            return;
        }
        call.resolve(jobToStatus(job));
    }

    /** 导入完成/失败后释放任务内存（不删除已复制的文件） */
    @PluginMethod
    public void discard(PluginCall call) {
        String token = call.getString("token");
        if (token != null) JOBS.remove(token);
        call.resolve();
    }

    /* ---------------- 存储统计 / 清理（导入目录会占用大量空间） ---------------- */

    private static String normRel(String value) {
        if (value == null) return "";
        String text = value.replace('\\', '/').trim();
        while (text.startsWith("/")) text = text.substring(1);
        while (text.endsWith("/")) text = text.substring(0, text.length() - 1);
        return text;
    }

    private static long dirSize(File file) {
        if (file == null || !file.exists()) return 0L;
        if (file.isFile()) return file.length();
        File[] children = file.listFiles();
        if (children == null) return 0L;
        long total = 0L;
        for (File child : children) total += dirSize(child);
        return total;
    }

    private static long countZips(File dir, long[] bytesHolder) {
        if (dir == null || !dir.exists()) return 0L;
        long count = 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (child.isDirectory()) {
                count += countZips(child, bytesHolder);
                continue;
            }
            if (child.getName().toLowerCase(Locale.ROOT).endsWith(".zip")) {
                count += 1L;
                if (bytesHolder != null) bytesHolder[0] += child.length();
            }
        }
        return count;
    }

    private static java.util.Set<String> readKeepPaths(PluginCall call) {
        java.util.Set<String> keep = new java.util.HashSet<>();
        try {
            JSArray arr = call.getArray("keep");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i += 1) {
                    String value = arr.optString(i, "");
                    String normalized = normRel(value);
                    if (!normalized.isEmpty()) keep.add(normalized);
                }
            }
        } catch (Throwable ignored) { /* keep 为空时按全部可清理处理，但会跳过正在复制的任务 */ }
        return keep;
    }

    private static File arthubFilesRoot(android.content.Context context) {
        return new File(context.getFilesDir(), "arthub-mobile");
    }

    @PluginMethod
    public void storageStats(PluginCall call) {
        try {
            android.content.Context context = getContext();
            File importsRoot = new File(arthubFilesRoot(context), "imports");
            File packsRoot = new File(arthubFilesRoot(context), "packs");
            java.util.Set<String> keep = readKeepPaths(call);

            long importsBytes = 0L, packsBytes = 0L, orphanBytes = 0L, zipBytes = 0L;
            int importCount = 0, orphanCount = 0;
            long[] zipCounter = new long[1];
            long zipCount = 0L;

            File[] importDirs = importsRoot.listFiles();
            if (importDirs != null) {
                for (File dir : importDirs) {
                    if (dir == null || !dir.isDirectory()) continue;
                    importCount += 1;
                    long size = dirSize(dir);
                    importsBytes += size;
                    String rel = "arthub-mobile/imports/" + dir.getName();
                    if (!keep.contains(rel)) {
                        orphanBytes += size;
                        orphanCount += 1;
                    } else {
                        zipCount += countZips(dir, zipCounter);
                    }
                }
            }
            File[] packDirs = packsRoot.listFiles();
            if (packDirs != null) {
                for (File dir : packDirs) {
                    if (dir != null && dir.isDirectory()) packsBytes += dirSize(dir);
                }
            }
            zipBytes = zipCounter[0];

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("importsBytes", importsBytes);
            ret.put("packsBytes", packsBytes);
            ret.put("totalBytes", importsBytes + packsBytes);
            ret.put("importCount", importCount);
            ret.put("orphanBytes", orphanBytes);
            ret.put("orphanCount", orphanCount);
            ret.put("zipBytes", zipBytes);
            ret.put("zipCount", zipCount);
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "storageStats failed", t);
            call.reject("读取存储占用失败：" + safeMessage(t));
        }
    }

    @PluginMethod
    public void cleanupImports(PluginCall call) {
        try {
            android.content.Context context = getContext();
            File importsRoot = new File(arthubFilesRoot(context), "imports");
            File packsRoot = new File(arthubFilesRoot(context), "packs");
            java.util.Set<String> keep = readKeepPaths(call);
            long freed = 0L;
            int removedOrphans = 0, removedZips = 0;

            // 1) 删除没有被任何资源库引用的导入目录（失败/中断/历史遗留）
            File[] importDirs = importsRoot.listFiles();
            if (importDirs != null) {
                for (File dir : importDirs) {
                    if (dir == null || !dir.isDirectory()) continue;
                    String token = dir.getName();
                    String rel = "arthub-mobile/imports/" + token;
                    if (keep.contains(rel)) continue;
                    ImportJob job = JOBS.get(token);
                    if (job != null && "copying".equals(job.state)) continue; // 正在复制的不要删
                    long size = dirSize(dir);
                    if (deleteRecursively(dir)) {
                        freed += size;
                        removedOrphans += 1;
                    }
                }
            }

            // 2) 清理资源库目录里「已解压过」的旧 zip（旧版本导入可能保留 zip + 解压目录两份）
            File[] currentImports = importsRoot.listFiles();
            if (currentImports != null) {
                for (File dir : currentImports) {
                    if (dir == null || !dir.isDirectory()) continue;
                    String rel = "arthub-mobile/imports/" + dir.getName();
                    if (!keep.contains(rel)) continue;
                    long[] freedHolder = new long[1];
                    removedZips += cleanupZipCopies(dir, 0, freedHolder);
                    freed += freedHolder[0];
                }
            }

            // 3) 清理 packs 目录下没有引用的历史副本
            File[] packDirs = packsRoot.listFiles();
            if (packDirs != null) {
                for (File dir : packDirs) {
                    if (dir == null || !dir.isDirectory()) continue;
                    String rel = "arthub-mobile/packs/" + dir.getName();
                    if (keep.contains(rel)) continue;
                    long size = dirSize(dir);
                    if (deleteRecursively(dir)) {
                        freed += size;
                        removedOrphans += 1;
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("freedBytes", freed);
            ret.put("removedOrphans", removedOrphans);
            ret.put("removedZips", removedZips);
            ret.put("remainingBytes", dirSize(importsRoot) + dirSize(packsRoot));
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "cleanupImports failed", t);
            call.reject("清理失败：" + safeMessage(t));
        }
    }

    private static boolean deleteRecursively(File file) {
        if (file == null || !file.exists()) return true;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        return file.delete() || !file.exists();
    }

    private static int cleanupZipCopies(File dir, int depth, long[] freedHolder) {
        if (dir == null || depth > 6) return 0;
        File[] children = dir.listFiles();
        if (children == null) return 0;
        int removed = 0;
        for (File child : children) {
            if (child.isDirectory()) {
                removed += cleanupZipCopies(child, depth + 1, freedHolder);
                continue;
            }
            String name = child.getName();
            if (!name.toLowerCase(Locale.ROOT).endsWith(".zip")) continue;
            String base = name.substring(0, name.length() - 4);
            File extracted = new File(child.getParentFile(), base);
            if (!extracted.isDirectory()) continue;
            File[] extractedFiles = extracted.listFiles();
            if (extractedFiles == null || extractedFiles.length == 0) continue;
            long size = child.length();
            if (child.delete() || !child.exists()) {
                freedHolder[0] += size;
                removed += 1;
            }
        }
        return removed;
    }

    /* ---------------- SAF 回调 ---------------- */

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            resolveCanceled(call);
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            resolveCanceled(call);
            return;
        }
        try {
            Context appContext = getContext().getApplicationContext();
            ContentResolver resolver = appContext.getContentResolver();
            try {
                resolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Throwable ignored) {
                // 部分设备/Provider 不支持持久化授权；本次导入期间临时授权仍有效
            }
            String treeDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri treeDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocId);
            String name = queryDisplayName(resolver, treeDocUri);
            if (name == null || name.trim().isEmpty()) name = "资源库";
            name = sanitizeName(name);
            if (name.isEmpty()) name = "资源库";

            String token = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            File rootDir = new File(appContext.getFilesDir(), "arthub-mobile/imports/" + token);
            if (!rootDir.exists() && !rootDir.mkdirs()) {
                throw new Exception("无法创建导入目录");
            }
            ImportJob job = new ImportJob(token, name, rootDir);
            JOBS.put(token, job);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("canceled", false);
            ret.put("token", token);
            ret.put("name", name);
            call.resolve(ret);

            final Uri tree = treeUri;
            final String rootId = treeDocId;
            final ContentResolver workResolver = resolver;
            final ImportJob workJob = job;
            Thread copyThread = new Thread(() -> runImport(workJob, workResolver, tree, rootId), "arthub-folder-copy");
            copyThread.setDaemon(true);
            copyThread.start();
        } catch (Throwable t) {
            Log.e(TAG, "folderPicked failed", t);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("canceled", false);
            ret.put("error", "读取文件夹失败：" + safeMessage(t));
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void zipPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            resolveCanceled(call);
            return;
        }
        Uri docUri = result.getData().getData();
        if (docUri == null) {
            resolveCanceled(call);
            return;
        }
        try {
            Context appContext = getContext().getApplicationContext();
            ContentResolver resolver = appContext.getContentResolver();
            String displayName = queryDisplayName(resolver, docUri);
            if (displayName == null || displayName.trim().isEmpty()) displayName = "pack.zip";
            displayName = sanitizeName(displayName);
            if (displayName.isEmpty()) displayName = "pack.zip";
            String lower = displayName.toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".zip")) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("canceled", false);
                ret.put("error", "请选择 .zip 格式的压缩包（不支持 .rar / .7z，当前选择：" + displayName + "）");
                call.resolve(ret);
                return;
            }
            String folderName = displayName.substring(0, displayName.length() - 4).trim();
            if (folderName.isEmpty()) folderName = "资源库";

            String token = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            File rootDir = new File(appContext.getFilesDir(), "arthub-mobile/imports/" + token);
            if (!rootDir.exists() && !rootDir.mkdirs()) {
                throw new Exception("无法创建导入目录");
            }
            ImportJob job = new ImportJob(token, folderName, rootDir);
            JOBS.put(token, job);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("canceled", false);
            ret.put("token", token);
            ret.put("name", folderName);
            call.resolve(ret);

            final Uri sourceUri = docUri;
            final String zipName = displayName;
            final ContentResolver workResolver = resolver;
            final ImportJob workJob = job;
            Thread copyThread = new Thread(() -> runZipImport(workJob, workResolver, sourceUri, zipName), "arthub-zip-copy");
            copyThread.setDaemon(true);
            copyThread.start();
        } catch (Throwable t) {
            Log.e(TAG, "zipPicked failed", t);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("canceled", false);
            ret.put("error", "读取压缩包失败：" + safeMessage(t));
            call.resolve(ret);
        }
    }

    private void resolveCanceled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("canceled", true);
        call.resolve(ret);
    }

    /* ---------------- 后台复制 ---------------- */

    private void runImport(ImportJob job, ContentResolver resolver, Uri treeUri, String rootDocId) {
        try {
            walk(job, resolver, treeUri, rootDocId, "", 0);
            extractZipArchives(job);
            if (job.files.isEmpty()) {
                if (!job.lastReadError.isEmpty()) {
                    job.error = "系统拒绝读取该文件夹（" + job.lastReadError + "）。澎湃OS / 高版本安卓不能直接选根目录、Download 根目录或 Android/data；请新建子文件夹放入资源后再选，或直接点「导入 ZIP 压缩包」。";
                    job.state = "error";
                    return;
                }
                if (job.queriedNull || job.skippedRead > 0) {
                    job.error = "未能读取此文件夹里的文件（可能是澎湃OS/高版本安卓权限限制）。请新建子文件夹放入资源后再选，或直接点「导入 ZIP 压缩包」。";
                    job.state = "error";
                    return;
                }
            }
            job.state = "done";
            Log.i(TAG, "import done: " + job.files.size() + " files, " + job.bytes + " bytes, truncated=" + job.truncated);
        } catch (SecurityException se) {
            Log.e(TAG, "import security error", se);
            job.error = "系统拒绝访问该文件夹。澎湃OS / 高版本安卓不能直接选根目录、Download 根目录或 Android/data；请新建子文件夹后再选，或直接点「导入 ZIP 压缩包」。";
            job.state = "error";
        } catch (Throwable t) {
            Log.e(TAG, "import failed", t);
            job.error = safeMessage(t);
            job.state = "error";
        }
    }

    private void runZipImport(ImportJob job, ContentResolver resolver, Uri docUri, String zipName) {
        File zipFile = new File(job.rootDir, zipName);
        InputStream in = null;
        FileOutputStream out = null;
        try {
            in = resolver.openInputStream(docUri);
            if (in == null) throw new Exception("系统未能打开该压缩包");
            out = new FileOutputStream(zipFile);
            byte[] buffer = new byte[64 * 1024];
            int read;
            long written = 0;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
                written += read;
                job.bytes += read;
                if (job.bytes > MAX_BYTES) throw new Exception("压缩包超过 8GB 导入上限");
            }
            out.flush();
            try { out.close(); out = null; } catch (Throwable ignored) {}
            try { in.close(); in = null; } catch (Throwable ignored) {}
            if (written <= 0) throw new Exception("所选压缩包是空的");
            extractOneZip(job, zipFile);
            if (job.files.isEmpty()) {
                throw new Exception("压缩包里没有可用文件（或压缩格式不支持，请使用标准 ZIP 格式）");
            }
            job.state = "done";
            Log.i(TAG, "zip import done: " + job.files.size() + " files, " + job.bytes + " bytes");
        } catch (Throwable t) {
            Log.e(TAG, "zip import failed", t);
            try { if (zipFile.exists()) zipFile.delete(); } catch (Throwable ignored) {}
            job.error = safeMessage(t);
            job.state = "error";
        } finally {
            try { if (in != null) in.close(); } catch (Throwable ignored) {}
            try { if (out != null) out.close(); } catch (Throwable ignored) {}
        }
    }

    /* ---------------- ZIP 自动解压（无第三方依赖，支持 UTF-8 / GBK 文件名） ---------------- */

    private void extractZipArchives(ImportJob job) {
        List<File> zips = new ArrayList<>();
        collectZips(job.rootDir, zips, 0);
        if (zips.isEmpty()) return;
        for (File zip : zips) {
            if (job.truncated) break;
            try {
                extractOneZip(job, zip);
            } catch (Throwable t) {
                Log.w(TAG, "解压失败（保留原压缩包）: " + zip.getName() + " - " + safeMessage(t));
            }
        }
    }

    private void collectZips(File dir, List<File> out, int depth) {
        if (dir == null || depth > 4) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.isDirectory()) {
                collectZips(child, out, depth + 1);
                continue;
            }
            if (child.getName().toLowerCase(Locale.ROOT).endsWith(".zip")) out.add(child);
        }
    }

    private ZipFile openZipSmart(File file) throws Exception {
        ZipFile zf = new ZipFile(file);
        boolean garbled = false;
        Enumeration<? extends ZipEntry> en = zf.entries();
        int checked = 0;
        while (en.hasMoreElements() && checked < 40) {
            String name = en.nextElement().getName();
            checked += 1;
            if (name.indexOf('\uFFFD') >= 0) { garbled = true; break; }
        }
        if (!garbled) return zf;
        try { zf.close(); } catch (Throwable ignored) { /* noop */ }
        // 中文压缩包常见 GBK 文件名，UTF-8 解不出时用 GBK 重试
        return new ZipFile(file, Charset.forName("GBK"));
    }

    private void extractOneZip(ImportJob job, File zipFile) throws Exception {
        File parent = zipFile.getParentFile();
        if (parent == null) return;
        String fileName = zipFile.getName();
        String base = sanitizeName(fileName.substring(0, Math.max(0, fileName.length() - 4)));
        if (base.isEmpty()) base = "unzipped";
        File targetRoot = new File(parent, base);
        if (targetRoot.exists()) targetRoot = new File(parent, base + "_解压");
        if (!targetRoot.exists() && !targetRoot.mkdirs()) throw new Exception("无法创建解压目录");
        String targetPrefix = targetRoot.getCanonicalPath() + File.separator;
        String zipRel = relOf(job.rootDir, zipFile);

        ZipFile zf = openZipSmart(zipFile);
        int extracted = 0;
        try {
            Enumeration<? extends ZipEntry> entries = zf.entries();
            while (entries.hasMoreElements()) {
                if (job.truncated) break;
                ZipEntry entry = entries.nextElement();
                if (entry.isDirectory()) continue;
                String rel = sanitizeZipEntryName(entry.getName());
                if (rel.isEmpty()) continue;
                File out = new File(targetRoot, rel);
                String canonical = out.getCanonicalPath();
                if (!canonical.startsWith(targetPrefix)) continue; // 防止 zip-slip
                File dir = out.getParentFile();
                if (dir != null && !dir.exists()) dir.mkdirs();
                InputStream in = null;
                FileOutputStream os = null;
                long written = 0;
                try {
                    in = zf.getInputStream(entry);
                    os = new FileOutputStream(out);
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        os.write(buffer, 0, read);
                        written += read;
                        job.bytes += read;
                        if (job.bytes > MAX_BYTES) throw new Exception("文件夹超过 8GB 导入上限");
                    }
                    os.flush();
                } finally {
                    try { if (in != null) in.close(); } catch (Throwable ignored) { /* noop */ }
                    try { if (os != null) os.close(); } catch (Throwable ignored) { /* noop */ }
                }
                JSObject item = new JSObject();
                item.put("rel", relOf(job.rootDir, out));
                item.put("size", written);
                synchronized (job.files) {
                    job.files.add(item);
                    job.copied = job.files.size();
                }
                extracted += 1;
                if (job.files.size() >= MAX_FILES) {
                    job.truncated = true;
                    break;
                }
            }
        } finally {
            try { zf.close(); } catch (Throwable ignored) { /* noop */ }
        }
        // 解压成功后删掉压缩包，并从文件列表移除它（避免 catalog 把 .zip 当资源）
        synchronized (job.files) {
            java.util.Iterator<JSObject> it = job.files.iterator();
            while (it.hasNext()) {
                JSObject item = it.next();
                String itemRel = "";
                try { itemRel = item.getString("rel"); } catch (Throwable ignored) { /* noop */ }
                if (zipRel.equals(itemRel)) it.remove();
            }
            job.copied = job.files.size();
        }
        try { if (zipFile.exists()) zipFile.delete(); } catch (Throwable ignored) { /* noop */ }
        Log.i(TAG, "解压完成 " + fileName + " → " + extracted + " 个文件");
    }

    private static String relOf(File root, File file) {
        String rootPath = root.getAbsolutePath();
        String filePath = file.getAbsolutePath();
        if (!filePath.startsWith(rootPath)) return file.getName();
        String rel = filePath.substring(rootPath.length());
        if (rel.startsWith(File.separator)) rel = rel.substring(File.separator.length());
        return rel.replace(File.separatorChar, '/');
    }

    private static String sanitizeZipEntryName(String raw) {
        if (raw == null) return "";
        String text = raw.replace('\\', '/');
        String[] parts = text.split("/");
        StringBuilder joined = new StringBuilder();
        for (String part : parts) {
            if (part.isEmpty() || part.equals(".") || part.equals("..")) continue;
            String safe = sanitizeName(part);
            if (safe.isEmpty()) continue;
            if (joined.length() > 0) joined.append('/');
            joined.append(safe);
            if (joined.length() > 400) break;
        }
        return joined.toString();
    }

    private void walk(ImportJob job, ContentResolver resolver, Uri treeUri, String parentDocId, String relDir, int depth) throws Exception {
        if (job.truncated) return;
        if (depth > MAX_DEPTH) {
            job.truncated = true;
            return;
        }
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        Cursor cursor = null;
        try {
            cursor = resolver.query(
                childrenUri,
                new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE
                },
                null,
                null,
                null
            );
            if (cursor == null) {
                job.queriedNull = true;
                return;
            }
            while (cursor.moveToNext()) {
                if (job.truncated) return;
                String docId = cursor.getString(0);
                String displayName = cursor.getString(1);
                String mime = cursor.getString(2);
                long reportedSize = cursor.isNull(3) ? 0 : cursor.getLong(3);

                String safeName = sanitizeName(displayName);
                if (safeName.isEmpty()) continue;
                String rel = relDir.isEmpty() ? safeName : relDir + "/" + safeName;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    File dir = new File(job.rootDir, rel);
                    if (!dir.exists()) dir.mkdirs();
                    walk(job, resolver, treeUri, docId, rel, depth + 1);
                    continue;
                }

                File target = uniqueFile(job.rootDir, rel);
                Uri fileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                InputStream in = null;
                FileOutputStream out = null;
                try {
                    in = resolver.openInputStream(fileUri);
                    if (in == null) {
                        job.skippedRead += 1;
                        continue;
                    }
                    File parent = target.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    out = new FileOutputStream(target);
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    long written = 0;
                    while ((read = in.read(buffer)) > 0) {
                        out.write(buffer, 0, read);
                        written += read;
                        job.bytes += read;
                        if (job.bytes > MAX_BYTES) throw new Exception("文件夹超过 8GB 导入上限");
                    }
                    out.flush();

                    String relFinal = target.getAbsolutePath()
                        .substring(job.rootDir.getAbsolutePath().length() + 1)
                        .replace(File.separatorChar, '/');
                    JSObject item = new JSObject();
                    item.put("rel", relFinal);
                    item.put("size", written > 0 ? written : Math.max(reportedSize, 0));
                    synchronized (job.files) {
                        job.files.add(item);
                        job.copied = job.files.size();
                    }
                    if (job.files.size() >= MAX_FILES) {
                        job.truncated = true;
                        return;
                    }
                } catch (SecurityException se) {
                    job.skippedRead += 1;
                    job.lastReadError = safeMessage(se);
                } finally {
                    try { if (in != null) in.close(); } catch (Throwable ignored) {}
                    try { if (out != null) out.close(); } catch (Throwable ignored) {}
                }
            }
        } catch (SecurityException se) {
            job.queriedNull = true;
            job.lastReadError = safeMessage(se);
        } finally {
            try { if (cursor != null) cursor.close(); } catch (Throwable ignored) {}
        }
    }

    /* ---------------- 工具 ---------------- */

    private static JSObject jobToStatus(ImportJob job) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("state", job.state);
        ret.put("token", job.token);
        ret.put("name", job.name);
        ret.put("copied", job.copied);
        ret.put("bytes", job.bytes);
        ret.put("truncated", job.truncated);
        ret.put("error", job.error == null ? "" : job.error);
        List<JSObject> snapshot;
        synchronized (job.files) {
            snapshot = new ArrayList<>(job.files);
        }
        ret.put("files", new JSArray(snapshot));
        return ret;
    }

    private static String queryDisplayName(ContentResolver resolver, Uri documentUri) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(
                documentUri,
                new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME },
                null, null, null
            );
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        } catch (Throwable ignored) {
            // ignore
        } finally {
            try { if (cursor != null) cursor.close(); } catch (Throwable ignored) {}
        }
        return null;
    }

    /** 去掉控制字符与路径分隔符，限制长度；保留中文、空格、括号等游戏资源常见字符 */
    private static String sanitizeName(String name) {
        if (name == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c < 0x20 || c == '/' || c == '\\' || c == 0x7f) continue;
            sb.append(c);
        }
        String text = sb.toString().trim();
        if (text.equals(".") || text.equals("..")) text = "";
        if (text.length() > 180) text = text.substring(0, 180);
        return text;
    }

    /** 同名文件自动加序号，避免极端情况下覆盖 */
    private static File uniqueFile(File root, String relPath) {
        File file = new File(root, relPath);
        if (!file.exists()) return file;
        int dot = relPath.lastIndexOf('.');
        int slash = relPath.lastIndexOf('/');
        String stem = relPath;
        String ext = "";
        if (dot > slash + 1) {
            stem = relPath.substring(0, dot);
            ext = relPath.substring(dot);
        }
        for (int i = 2; i < 10000; i++) {
            File candidate = new File(root, stem + " (" + i + ")" + ext);
            if (!candidate.exists()) return candidate;
        }
        return file;
    }

    private static String safeMessage(Throwable t) {
        if (t == null) return "未知错误";
        String message = t.getMessage();
        if (message == null || message.isEmpty()) message = t.getClass().getSimpleName();
        return message;
    }
}
