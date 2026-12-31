using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace ArtHubOffline
{
    internal static partial class PackServer
    {
        private const int NativeVersionCode = 22;
        private const string AppVersionString = "1.0.1 正式版";
        private const string BuiltinWebVersion = "20261231.3";

        private static readonly string[] DefaultManifestUrls = new string[]
        {
            "https://arthub.skin/releases/update.json",
            "https://raw.githubusercontent.com/Talors1225/Arthub-app/main/update.json"
        };

        private static string _webOverrideDir;
        private static string _activeWebVersion = BuiltinWebVersion;
        private static bool _hasWebOverride = false;

        private static void InitWebOverride()
        {
            _webOverrideDir = Path.Combine(_dataDir, "web-override");
            _activeWebVersion = BuiltinWebVersion;
            _hasWebOverride = false;

            try
            {
                string verFile = Path.Combine(_webOverrideDir, "web-version.json");
                string appIndex = Path.Combine(Path.Combine(_webOverrideDir, "app"), "index.html");
                string srvUi = Path.Combine(Path.Combine(_webOverrideDir, "server"), "offline-ui.js");
                if (!File.Exists(verFile) || !File.Exists(appIndex) || !File.Exists(srvUi))
                {
                    return;
                }

                string verText = File.ReadAllText(verFile, Encoding.UTF8).TrimStart('\uFEFF');
                Dictionary<string, object> meta = ParseJsonObject(Encoding.UTF8.GetBytes(verText));
                if (meta == null) return;
                string ver = GetString(meta, "version");
                int targetNative = GetInt(meta, "nativeVersionCode", NativeVersionCode);
                if (string.IsNullOrEmpty(ver) || targetNative != NativeVersionCode || CompareVersionStrings(ver, BuiltinWebVersion) <= 0)
                {
                    // Built-in version is same or newer: clean up stale override automatically.
                    TryDeleteDir(_webOverrideDir);
                    return;
                }

                _activeWebVersion = ver;
                _hasWebOverride = true;
            }
            catch
            {
                _activeWebVersion = BuiltinWebVersion;
                _hasWebOverride = false;
            }
        }

        private static string ResolveOverrideServerFile(string fileName)
        {
            if (_hasWebOverride && !string.IsNullOrEmpty(_webOverrideDir))
            {
                string cand = Path.Combine(Path.Combine(_webOverrideDir, "server"), fileName);
                if (File.Exists(cand)) return cand;
            }
            return Path.Combine(_serverDir, fileName);
        }

        private static string ResolveOverrideAppFile(string rel, string fallbackTarget)
        {
            if (_hasWebOverride && !string.IsNullOrEmpty(_webOverrideDir))
            {
                try
                {
                    string ovRoot = Path.GetFullPath(Path.Combine(_webOverrideDir, "app"));
                    string cand = Path.GetFullPath(Path.Combine(ovRoot, rel));
                    string sep = ovRoot.EndsWith(Path.DirectorySeparatorChar.ToString()) ? ovRoot : ovRoot + Path.DirectorySeparatorChar;
                    if (cand.StartsWith(sep, StringComparison.OrdinalIgnoreCase) && File.Exists(cand))
                    {
                        return cand;
                    }
                }
                catch { }
            }
            return fallbackTarget;
        }

        private static bool RouteUpdater(NetworkStream stream, string method, string path, byte[] body)
        {
            if (method == "GET" && path == "/__update/info")
            {
                HandleUpdateInfo(stream);
                return true;
            }
            if (method == "POST" && path == "/__update/check")
            {
                HandleUpdateCheck(stream, body);
                return true;
            }
            if (method == "POST" && path == "/__update/apply-web")
            {
                HandleUpdateApplyWeb(stream, body);
                return true;
            }
            if (method == "POST" && path == "/__update/apply-native")
            {
                HandleUpdateApplyNative(stream, body);
                return true;
            }
            if (method == "POST" && path == "/__update/rollback")
            {
                HandleUpdateRollback(stream);
                return true;
            }
            return false;
        }

        private static Dictionary<string, object> BuildCurrentVersionInfo()
        {
            Dictionary<string, object> info = new Dictionary<string, object>();
            info["platform"] = "windows";
            info["appVersion"] = AppVersionString;
            info["nativeVersionCode"] = NativeVersionCode;
            info["webVersion"] = _activeWebVersion;
            info["builtinWebVersion"] = BuiltinWebVersion;
            info["hasOverride"] = _hasWebOverride;
            return info;
        }

        private static void HandleUpdateInfo(NetworkStream stream)
        {
            Dictionary<string, object> payload = BuildCurrentVersionInfo();
            payload["ok"] = true;
            WriteJson(stream, 200, payload);
        }

        private static void EnsureTls12()
        {
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            }
            catch { }
        }

        private static byte[] DownloadBytesWithFallback(string[] urls, int timeoutMs, out string usedUrl, out string lastError)
        {
            EnsureTls12();
            usedUrl = null;
            lastError = "未提供下载地址";
            for (int i = 0; i < urls.Length; i++)
            {
                string u = urls[i];
                if (string.IsNullOrEmpty(u)) continue;
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(u);
                    req.Method = "GET";
                    req.Timeout = timeoutMs;
                    req.ReadWriteTimeout = timeoutMs;
                    req.UserAgent = "ArtHub-Desktop/1.0";
                    req.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (Stream rs = resp.GetResponseStream())
                    using (MemoryStream ms = new MemoryStream())
                    {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = rs.Read(buf, 0, buf.Length)) > 0)
                        {
                            ms.Write(buf, 0, n);
                        }
                        usedUrl = u;
                        return ms.ToArray();
                    }
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                }
            }
            return null;
        }

        private static string ComputeSha256Hex(string filePath)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(filePath))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("X2"));
                }
                return sb.ToString();
            }
        }

        private static int CompareVersionStrings(string a, string b)
        {
            if (string.IsNullOrEmpty(a) && string.IsNullOrEmpty(b)) return 0;
            if (string.IsNullOrEmpty(a)) return -1;
            if (string.IsNullOrEmpty(b)) return 1;
            string[] pa = a.Split('.');
            string[] pb = b.Split('.');
            int len = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < len; i++)
            {
                int na = 0, nb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out na);
                if (i < pb.Length) int.TryParse(pb[i], out nb);
                if (na != nb) return na > nb ? 1 : -1;
            }
            return string.Compare(a, b, StringComparison.OrdinalIgnoreCase);
        }

        private static void HandleUpdateCheck(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> reqPayload = ParseJsonObject(body);
            string customUrl = reqPayload != null ? GetString(reqPayload, "manifestUrl") : null;
            string[] urls = !string.IsNullOrEmpty(customUrl)
                ? new string[] { customUrl }
                : DefaultManifestUrls;

            string usedUrl, err;
            byte[] raw = DownloadBytesWithFallback(urls, 12000, out usedUrl, out err);
            if (raw == null || raw.Length == 0)
            {
                WriteError(stream, 502, "检查更新失败：" + err);
                return;
            }

            Dictionary<string, object> manifest = ParseJsonObject(raw);
            if (manifest == null)
            {
                WriteError(stream, 502, "更新清单格式无效");
                return;
            }

            int minNative = GetInt(manifest, "minNativeVersionCode", NativeVersionCode);
            Dictionary<string, object> winInfo = manifest.ContainsKey("windows") ? manifest["windows"] as Dictionary<string, object> : null;
            Dictionary<string, object> webInfo = manifest.ContainsKey("webBundle") ? manifest["webBundle"] as Dictionary<string, object> : null;
            int winNativeCode = winInfo != null ? GetInt(winInfo, "versionCode", minNative) : minNative;
            string remoteWebVer = webInfo != null ? GetString(webInfo, "version") : GetString(manifest, "webVersion");

            string updateKind = "none";
            Dictionary<string, object> updateNode = null;
            if ((minNative > NativeVersionCode || winNativeCode > NativeVersionCode) && winInfo != null && !string.IsNullOrEmpty(GetString(winInfo, "url")))
            {
                updateKind = "native";
                updateNode = winInfo;
            }
            else if (!string.IsNullOrEmpty(remoteWebVer) && CompareVersionStrings(remoteWebVer, _activeWebVersion) > 0 && webInfo != null && !string.IsNullOrEmpty(GetString(webInfo, "url")))
            {
                updateKind = "web";
                updateNode = webInfo;
            }

            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = true;
            res["hasUpdate"] = updateKind != "none";
            res["kind"] = updateKind;
            res["updateKind"] = updateKind;
            res["source"] = usedUrl;
            res["manifestUrl"] = usedUrl;
            res["current"] = BuildCurrentVersionInfo();
            res["manifest"] = manifest;
            if (updateNode != null) res["update"] = updateNode;
            WriteJson(stream, 200, res);
        }

        private static void SafeExtractZip(string zipPath, string destDir)
        {
            string fullDest = Path.GetFullPath(destDir);
            string destPrefix = fullDest.EndsWith(Path.DirectorySeparatorChar.ToString()) ? fullDest : fullDest + Path.DirectorySeparatorChar;
            EnsureDir(fullDest);
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                    if (string.IsNullOrEmpty(rel) || rel.EndsWith(Path.DirectorySeparatorChar.ToString())) continue;
                    string outPath = Path.GetFullPath(Path.Combine(fullDest, rel));
                    if (!outPath.StartsWith(destPrefix, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException("更新包包含非法路径：" + entry.FullName);
                    }
                    EnsureDir(Path.GetDirectoryName(outPath));
                    entry.ExtractToFile(outPath, true);
                }
            }
        }

        private static void TryDeleteDir(string dir)
        {
            try
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
            catch { }
        }

        private static void HandleUpdateApplyWeb(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> req = ParseJsonObject(body);
            if (req == null) { WriteError(stream, 400, "invalid json"); return; }
            string url = GetString(req, "url");
            string fallbackUrl = GetString(req, "fallbackUrl");
            string expectedSha = (GetString(req, "sha256") ?? "").Trim().ToUpperInvariant();
            string version = GetString(req, "version");
            if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(expectedSha) || string.IsNullOrEmpty(version))
            {
                WriteError(stream, 400, "缺少必要更新参数（url/sha256/version）");
                return;
            }

            string tmpZip = Path.Combine(_cacheDir, "ota-web-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".zip");
            string staging = Path.Combine(_dataDir, "web-override-staging");
            string backup = Path.Combine(_dataDir, "web-override-bak");
            try
            {
                string usedUrl, err;
                byte[] data = DownloadBytesWithFallback(new string[] { url, fallbackUrl }, 45000, out usedUrl, out err);
                if (data == null || data.Length < 1024)
                {
                    WriteError(stream, 502, "下载热更新包失败：" + err);
                    return;
                }
                File.WriteAllBytes(tmpZip, data);
                string actualSha = ComputeSha256Hex(tmpZip);
                if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                {
                    WriteError(stream, 422, "更新包 SHA-256 校验失败，已中止更新");
                    return;
                }

                TryDeleteDir(staging);
                SafeExtractZip(tmpZip, staging);

                string stagedApp = Path.Combine(Path.Combine(staging, "app"), "index.html");
                string stagedSrv = Path.Combine(Path.Combine(staging, "server"), "offline-ui.js");
                if (!File.Exists(stagedApp) || !File.Exists(stagedSrv))
                {
                    TryDeleteDir(staging);
                    WriteError(stream, 422, "热更新包缺少核心入口文件，已中止");
                    return;
                }

                Dictionary<string, object> meta = new Dictionary<string, object>();
                meta["version"] = version;
                meta["nativeVersionCode"] = NativeVersionCode;
                meta["sha256"] = actualSha;
                meta["appliedAt"] = DateTime.UtcNow.ToString("o");
                File.WriteAllText(Path.Combine(staging, "web-version.json"), SerializeJson(meta), new UTF8Encoding(false));

                lock (SyncRoot)
                {
                    TryDeleteDir(backup);
                    if (Directory.Exists(_webOverrideDir)) Directory.Move(_webOverrideDir, backup);
                    Directory.Move(staging, _webOverrideDir);
                    TryDeleteDir(backup);
                    _activeWebVersion = version;
                    _hasWebOverride = true;
                }

                Dictionary<string, object> res = new Dictionary<string, object>();
                res["ok"] = true;
                res["version"] = version;
                res["source"] = usedUrl;
                WriteJson(stream, 200, res);
            }
            catch (Exception ex)
            {
                TryDeleteDir(staging);
                WriteError(stream, 500, "应用热更新失败：" + ex.Message);
            }
            finally
            {
                try { if (File.Exists(tmpZip)) File.Delete(tmpZip); } catch { }
            }
        }

        private static void HandleUpdateApplyNative(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> req = ParseJsonObject(body);
            if (req == null) { WriteError(stream, 400, "invalid json"); return; }
            string url = GetString(req, "url");
            string fallbackUrl = GetString(req, "fallbackUrl");
            string expectedSha = (GetString(req, "sha256") ?? "").Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(expectedSha))
            {
                WriteError(stream, 400, "缺少必要参数（url/sha256）");
                return;
            }

            string tmpZip = Path.Combine(_cacheDir, "native-update.zip");
            string extractDir = Path.Combine(_cacheDir, "native-update-extracted");
            try
            {
                string usedUrl, err;
                byte[] data = DownloadBytesWithFallback(new string[] { url, fallbackUrl }, 120000, out usedUrl, out err);
                if (data == null || data.Length < 100000)
                {
                    WriteError(stream, 502, "下载新版安装包失败：" + err);
                    return;
                }
                File.WriteAllBytes(tmpZip, data);
                string actualSha = ComputeSha256Hex(tmpZip);
                if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                {
                    WriteError(stream, 422, "安装包 SHA-256 校验失败，已中止更新");
                    return;
                }

                TryDeleteDir(extractDir);
                SafeExtractZip(tmpZip, extractDir);

                string payloadDir = extractDir;
                if (!File.Exists(Path.Combine(payloadDir, "ArtHub.exe")))
                {
                    string[] dirs = Directory.GetDirectories(extractDir);
                    for (int i = 0; i < dirs.Length; i++)
                    {
                        if (File.Exists(Path.Combine(dirs[i], "ArtHub.exe")))
                        {
                            payloadDir = dirs[i];
                            break;
                        }
                    }
                }
                if (!File.Exists(Path.Combine(payloadDir, "ArtHub.exe")))
                {
                    WriteError(stream, 422, "安装包中未找到 ArtHub.exe");
                    return;
                }

                string scriptPath = Path.Combine(_cacheDir, "apply-native-update.ps1");
                int pid = Process.GetCurrentProcess().Id;
                string exePath = Path.Combine(_baseDir, "ArtHub.exe");
                string ps = "$ErrorActionPreference='SilentlyContinue'\r\n"
                    + "try { Wait-Process -Id " + pid + " -Timeout 15 } catch {}\r\n"
                    + "Start-Sleep -Milliseconds 500\r\n"
                    + "robocopy.exe '" + payloadDir.Replace("'", "''") + "' '" + _baseDir.Replace("'", "''") + "' /E /R:3 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null\r\n"
                    + "Start-Process -FilePath '" + exePath.Replace("'", "''") + "'\r\n";
                File.WriteAllText(scriptPath, ps, Encoding.UTF8);

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + scriptPath + "\"";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                Process.Start(psi);

                Dictionary<string, object> res = new Dictionary<string, object>();
                res["ok"] = true;
                res["restarting"] = true;
                WriteJson(stream, 200, res);

                System.Threading.ThreadPool.QueueUserWorkItem(delegate
                {
                    System.Threading.Thread.Sleep(350);
                    Environment.Exit(0);
                });
            }
            catch (Exception ex)
            {
                WriteError(stream, 500, "应用整包更新失败：" + ex.Message);
            }
        }

        private static void HandleUpdateRollback(NetworkStream stream)
        {
            lock (SyncRoot)
            {
                TryDeleteDir(_webOverrideDir);
                _activeWebVersion = BuiltinWebVersion;
                _hasWebOverride = false;
            }
            Dictionary<string, object> res = BuildCurrentVersionInfo();
            res["ok"] = true;
            WriteJson(stream, 200, res);
        }

        private static int GetInt(Dictionary<string, object> dict, string key, int fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return fallback;
            try { return Convert.ToInt32(dict[key]); } catch { return fallback; }
        }

        private static string SerializeJson(object value)
        {
            var serializer = new System.Web.Script.Serialization.JavaScriptSerializer();
            serializer.MaxJsonLength = int.MaxValue;
            return serializer.Serialize(value);
        }
    }
}
