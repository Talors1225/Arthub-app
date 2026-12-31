using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ArtHubOffline
{
    internal static partial class PackServer
    {
        private static void EnsureDir(string dir)
        {
            if (string.IsNullOrEmpty(dir)) { return; }
            try
            {
                if (!Directory.Exists(dir)) { Directory.CreateDirectory(dir); }
            }
            catch (Exception) { }
        }

        private static List<Dictionary<string, object>> LoadPacksFile()
        {
            List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
            try
            {
                if (string.IsNullOrEmpty(_packsFile) || !File.Exists(_packsFile)) { return result; }
                string text = File.ReadAllText(_packsFile, Encoding.UTF8);
                if (string.IsNullOrEmpty(text)) { return result; }
                object parsed;
                try { parsed = Json.DeserializeObject(text); }
                catch (Exception) { return result; }
                object[] arr = parsed as object[];
                if (arr == null) { return result; }
                for (int i = 0; i < arr.Length; i++)
                {
                    Dictionary<string, object> item = arr[i] as Dictionary<string, object>;
                    if (item != null) { result.Add(item); }
                }
            }
            catch (Exception) { }
            return result;
        }

        private static void SavePacksFile()
        {
            try
            {
                if (string.IsNullOrEmpty(_packsFile)) { return; }
                EnsureDir(Path.GetDirectoryName(_packsFile));
                string serialized = Json.Serialize(_packs);
                File.WriteAllText(_packsFile, serialized, new UTF8Encoding(false));
            }
            catch (Exception) { }
        }

        private static void MergeDiscoveredPacks()
        {
            try
            {
                if (string.IsNullOrEmpty(_baseDir)) { return; }
                string parent = Path.GetDirectoryName(_baseDir.TrimEnd(Path.DirectorySeparatorChar));
                if (string.IsNullOrEmpty(parent)) { return; }
                string resourcesRoot = Path.Combine(parent, "资源包");
                if (!Directory.Exists(resourcesRoot)) { return; }

                string[] subDirs;
                try { subDirs = Directory.GetDirectories(resourcesRoot); }
                catch (Exception) { return; }

                for (int i = 0; i < subDirs.Length; i++)
                {
                    string dir = subDirs[i];
                    string manifestPath = Path.Combine(dir, "arthub-pack.json");
                    if (!File.Exists(manifestPath)) { continue; }

                    string fullDir;
                    try { fullDir = Path.GetFullPath(dir); }
                    catch (Exception) { continue; }

                    string packId = HashId(fullDir);
                    if (IndexOfPack(packId) >= 0) { continue; }

                    Dictionary<string, object> manifest = null;
                    try
                    {
                        string text = File.ReadAllText(manifestPath, Encoding.UTF8);
                        if (!string.IsNullOrEmpty(text))
                        {
                            object parsed = Json.DeserializeObject(text);
                            manifest = parsed as Dictionary<string, object>;
                        }
                    }
                    catch (Exception) { manifest = null; }

                    Dictionary<string, object> pack = new Dictionary<string, object>();
                    pack["id"] = packId;
                    pack["folderPath"] = fullDir;
                    pack["source"] = "discovered";

                    string name = manifest != null ? GetString(manifest, "name") : "";
                    if (string.IsNullOrEmpty(name)) { name = Path.GetFileName(fullDir.TrimEnd(Path.DirectorySeparatorChar)); }
                    pack["name"] = name;

                    string engine = manifest != null ? GetString(manifest, "engine") : "";
                    pack["engine"] = string.IsNullOrEmpty(engine) ? "unknown" : engine;

                    string icon = manifest != null ? GetString(manifest, "icon") : "";
                    pack["icon"] = string.IsNullOrEmpty(icon) ? "" : icon;

                    string accent = manifest != null ? GetString(manifest, "accent") : "";
                    pack["accent"] = string.IsNullOrEmpty(accent) ? "" : accent;

                    _packs.Add(pack);
                }
            }
            catch (Exception) { }
        }

        private static int IndexOfPack(string id)
        {
            if (string.IsNullOrEmpty(id)) { return -1; }
            for (int i = 0; i < _packs.Count; i++)
            {
                Dictionary<string, object> pack = _packs[i];
                if (pack == null) { continue; }
                if (string.Equals(GetString(pack, "id"), id, StringComparison.Ordinal)) { return i; }
            }
            return -1;
        }

        private static Dictionary<string, object> BuildPackSummary(Dictionary<string, object> p)
        {
            Dictionary<string, object> summary = new Dictionary<string, object>();
            if (p == null) { return summary; }

            string id = GetString(p, "id");
            summary["id"] = id;
            summary["name"] = GetString(p, "name");
            summary["folderPath"] = GetString(p, "folderPath");
            summary["engine"] = GetString(p, "engine");
            summary["icon"] = GetString(p, "icon");
            summary["accent"] = GetString(p, "accent");
            summary["source"] = GetString(p, "source");
            summary["detectedEngine"] = GetString(p, "detectedEngine");

            object modelCount;
            summary["modelCount"] = p.TryGetValue("modelCount", out modelCount) && modelCount != null ? modelCount : (object)0;
            object fileCount;
            summary["fileCount"] = p.TryGetValue("fileCount", out fileCount) && fileCount != null ? fileCount : (object)0;
            object scannedAt;
            summary["scannedAt"] = p.TryGetValue("scannedAt", out scannedAt) && scannedAt != null ? scannedAt : (object)"";

            int thumbCount = 0;
            string coverUrl = "";
            try
            {
                if (!string.IsNullOrEmpty(id) && !string.IsNullOrEmpty(_cacheDir))
                {
                    string thumbsDir = Path.Combine(_cacheDir, id, "thumbs");
                    if (Directory.Exists(thumbsDir))
                    {
                        string[] files = Directory.GetFiles(thumbsDir, "*.webp");
                        thumbCount = files != null ? files.Length : 0;
                        if (files != null && files.Length > 0)
                        {
                            Array.Sort(files, StringComparer.OrdinalIgnoreCase);
                            coverUrl = "/__packs/" + Uri.EscapeDataString(id) + "/thumbs/" + Uri.EscapeDataString(Path.GetFileName(files[0]));
                        }
                    }
                }
            }
            catch (Exception) { }
            if (p.ContainsKey("customIcon")) { summary["customIcon"] = GetString(p, "customIcon"); }
            if (!string.IsNullOrEmpty(coverUrl)) { summary["coverUrl"] = coverUrl; }
            summary["thumbCount"] = thumbCount;

            return summary;
        }

        private static List<Dictionary<string, object>> ReadCatalogModels(string packIdOrPath, out object visualConfigs)
        {
            // Missing in older or partial indexes. The viewer will still discover files directly.
            visualConfigs = null;
            List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
            if (string.IsNullOrEmpty(packIdOrPath)) { return result; }
            string filePath = File.Exists(packIdOrPath)
                ? packIdOrPath
                : Path.Combine(Path.Combine(_cacheDir, packIdOrPath), "catalog.json");
            if (!File.Exists(filePath)) { return result; }

            string text = File.ReadAllText(filePath, Encoding.UTF8);
            if (string.IsNullOrEmpty(text)) { return result; }

            object parsed = Json.DeserializeObject(text);
            Dictionary<string, object> catalog = parsed as Dictionary<string, object>;
            if (catalog == null) { return result; }
            catalog.TryGetValue("visualConfigs", out visualConfigs);

            object modelsObj;
            if (!catalog.TryGetValue("models", out modelsObj) || modelsObj == null) { return result; }

            object[] arr = modelsObj as object[];
            if (arr == null) { return result; }

            Dictionary<string, object> aliases = null;
            try
            {
                string aliasPath = Path.Combine(Path.GetDirectoryName(filePath), "aliases.json");
                if (File.Exists(aliasPath))
                {
                    aliases = Json.DeserializeObject(File.ReadAllText(aliasPath, Encoding.UTF8)) as Dictionary<string, object>;
                }
            }
            catch { }

            for (int i = 0; i < arr.Length; i++)
            {
                Dictionary<string, object> model = arr[i] as Dictionary<string, object>;
                if (model != null)
                {
                    if (aliases != null)
                    {
                        string mid = GetString(model, "id");
                        if (!string.IsNullOrEmpty(mid) && aliases.ContainsKey(mid))
                        {
                            string custom = GetString(aliases, mid);
                            if (!string.IsNullOrEmpty(custom)) { model["name"] = custom; }
                        }
                    }
                    result.Add(model);
                }
            }
            return result;
        }

        private static string HashId(string input)
        {
            string text = input == null ? "" : input;
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            using (MD5 md5 = MD5.Create())
            {
                byte[] hash = md5.ComputeHash(bytes);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) { sb.Append(hash[i].ToString("x2")); }
                string hex = sb.ToString();
                return hex.Length >= 12 ? hex.Substring(0, 12) : hex;
            }
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            if (dict == null || string.IsNullOrEmpty(key)) { return ""; }
            object value;
            if (!dict.TryGetValue(key, out value) || value == null) { return ""; }
            if (value is string) { return (string)value; }
            return Convert.ToString(value);
        }

        private static Dictionary<string, object> ParseJsonObject(byte[] body)
        {
            if (body == null || body.Length == 0) { return null; }
            string text;
            try { text = Encoding.UTF8.GetString(body); }
            catch (Exception) { return null; }
            if (string.IsNullOrEmpty(text)) { return null; }
            try
            {
                object parsed = Json.DeserializeObject(text);
                return parsed as Dictionary<string, object>;
            }
            catch (Exception)
            {
                return null;
            }
        }

        private static string ReadAsciiLine(NetworkStream stream)
        {
            if (stream == null) { return null; }
            List<byte> buffer = new List<byte>(128);
            int guard = 0;
            while (guard++ < 65536)
            {
                int b;
                try { b = stream.ReadByte(); }
                catch (Exception) { return buffer.Count > 0 ? Encoding.UTF8.GetString(buffer.ToArray()) : null; }
                if (b < 0)
                {
                    if (buffer.Count == 0) { return null; }
                    break;
                }
                if (b == '\n') { break; }
                if (b == '\r') { continue; }
                buffer.Add((byte)b);
            }
            byte[] bytes = buffer.ToArray();
            return Encoding.UTF8.GetString(bytes);
        }

        private static byte[] ReadExact(NetworkStream stream, int length)
        {
            if (stream == null || length <= 0) { return new byte[0]; }
            byte[] buffer = new byte[length];
            int read = 0;
            while (read < length)
            {
                int n;
                try { n = stream.Read(buffer, read, length - read); }
                catch (Exception) { break; }
                if (n <= 0) { break; }
                read += n;
            }
            if (read == length) { return buffer; }
            byte[] partial = new byte[read];
            Array.Copy(buffer, partial, read);
            return partial;
        }

        private static void SplitTarget(string rawTarget, out string path, out string query)
        {
            path = "";
            query = "";
            if (string.IsNullOrEmpty(rawTarget)) { return; }
            string target = rawTarget;

            int schemeIdx = target.IndexOf("://", StringComparison.Ordinal);
            if (schemeIdx > 0)
            {
                int pathStart = target.IndexOf('/', schemeIdx + 3);
                if (pathStart < 0) { target = "/"; }
                else { target = target.Substring(pathStart); }
            }

            int hashIdx = target.IndexOf('#');
            if (hashIdx >= 0) { target = target.Substring(0, hashIdx); }

            int qIdx = target.IndexOf('?');
            if (qIdx >= 0)
            {
                path = target.Substring(0, qIdx);
                query = target.Substring(qIdx + 1);
            }
            else
            {
                path = target;
                query = "";
            }
            if (path.Length == 0) { path = "/"; }
        }

        private static string DecodeSegment(string seg)
        {
            if (string.IsNullOrEmpty(seg)) { return ""; }
            try { return Uri.UnescapeDataString(seg); }
            catch (Exception) { return seg; }
        }

        private static void WriteSimpleHeaders(NetworkStream stream, int status, string contentType, byte[] body, Dictionary<string, string> extraHeaders)
        {
            if (stream == null) { return; }
            int contentLength = body != null ? body.Length : 0;
            string reason = ReasonPhrase(status);
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(status).Append(' ').Append(reason).Append("\r\n");
            sb.Append("Content-Type: ").Append(string.IsNullOrEmpty(contentType) ? "application/octet-stream" : contentType).Append("\r\n");
            sb.Append("Content-Length: ").Append(contentLength).Append("\r\n");
            sb.Append("Connection: close\r\n");
            sb.Append("Access-Control-Allow-Origin: *\r\n");
            sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            sb.Append("Access-Control-Allow-Headers: Content-Type\r\n");
            if (extraHeaders != null)
            {
                foreach (KeyValuePair<string, string> pair in extraHeaders)
                {
                    if (string.IsNullOrEmpty(pair.Key)) { continue; }
                    sb.Append(pair.Key).Append(": ").Append(pair.Value == null ? "" : pair.Value).Append("\r\n");
                }
            }
            sb.Append("\r\n");
            byte[] head = Encoding.UTF8.GetBytes(sb.ToString());
            try
            {
                stream.Write(head, 0, head.Length);
                if (body != null && body.Length > 0) { stream.Write(body, 0, body.Length); }
                stream.Flush();
            }
            catch (Exception) { }
        }

        private static void WriteSimple(NetworkStream stream, int status, string contentType, byte[] body)
        {
            WriteSimpleHeaders(stream, status, contentType, body, null);
        }

        private static void WriteJson(NetworkStream stream, int status, object payload)
        {
            string text = "{}";
            try
            {
                if (payload != null) { text = Json.Serialize(payload); }
            }
            catch (Exception) { text = "{}"; }
            byte[] body = Encoding.UTF8.GetBytes(text);
            WriteSimpleHeaders(stream, status, "application/json; charset=utf-8", body, null);
        }

        private static void WriteError(NetworkStream stream, int status, string message)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["ok"] = false;
            payload["error"] = message == null ? "" : message;
            WriteJson(stream, status, payload);
        }

        private static void CollectSpineAssets(string dir, HashSet<string> fileSet, string rootDir, List<string> target, int depth)
        {
            if (depth > 2 || target.Count >= 4000) { return; }
            string[] files;
            try { files = Directory.GetFiles(dir); }
            catch (Exception) { files = new string[0]; }
            if (depth > 0)
            {
                // 若子目录自身包含独立模型入口，不把它并入父模型
                for (int i = 0; i < files.Length; i++)
                {
                    string fn = Path.GetFileName(files[i]);
                    if (fn.EndsWith(".model3.json", StringComparison.OrdinalIgnoreCase)
                        || fn.EndsWith(".skel", StringComparison.OrdinalIgnoreCase)
                        || fn.EndsWith(".skel.bytes", StringComparison.OrdinalIgnoreCase)
                        || fn.EndsWith(".skel.txt", StringComparison.OrdinalIgnoreCase)
                        || fn.EndsWith(".skel.gz", StringComparison.OrdinalIgnoreCase))
                    {
                        return;
                    }
                }
            }
            for (int s = 0; s < files.Length; s++)
            {
                string ext = Path.GetExtension(files[s]).ToLowerInvariant();
                if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp" || ext == ".mp3" || ext == ".ogg" || ext == ".wav" || ext == ".m4a" || ext == ".aac")
                {
                    AddFileIfPresent(fileSet, rootDir, target, files[s]);
                }
            }
            if (depth < 2)
            {
                string[] subDirs;
                try { subDirs = Directory.GetDirectories(dir); }
                catch (Exception) { subDirs = new string[0]; }
                for (int d = 0; d < subDirs.Length; d++)
                {
                    CollectSpineAssets(subDirs[d], fileSet, rootDir, target, depth + 1);
                }
            }
        }

        private static void WriteFileRange(NetworkStream stream, string filePath, string contentType, Dictionary<string, string> extraHeaders, string rangeHeader, bool noCache)
        {
            if (stream == null || string.IsNullOrEmpty(filePath) || !File.Exists(filePath))
            {
                WriteSimpleHeaders(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"), null);
                return;
            }
            long fileLength;
            try { fileLength = new FileInfo(filePath).Length; }
            catch (Exception)
            {
                WriteSimpleHeaders(stream, 500, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("read error"), null);
                return;
            }

            if (!string.IsNullOrEmpty(rangeHeader) && fileLength > 0)
            {
                Match m = Regex.Match(rangeHeader.Trim(), @"^bytes=(\d*)-(\d*)$", RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    long start = 0;
                    long end = fileLength - 1;
                    string s1 = m.Groups[1].Value;
                    string s2 = m.Groups[2].Value;
                    bool valid = true;
                    if (s1.Length > 0 && s2.Length > 0)
                    {
                        if (!long.TryParse(s1, out start) || !long.TryParse(s2, out end)) { valid = false; }
                    }
                    else if (s1.Length > 0)
                    {
                        if (!long.TryParse(s1, out start)) { valid = false; }
                    }
                    else if (s2.Length > 0)
                    {
                        long suffix;
                        if (!long.TryParse(s2, out suffix) || suffix <= 0) { valid = false; }
                        else { start = Math.Max(0, fileLength - suffix); }
                    }
                    else { valid = false; }

                    if (valid && start >= 0 && start < fileLength)
                    {
                        if (end >= fileLength) { end = fileLength - 1; }
                        if (end >= start)
                        {
                            long sendLength = end - start + 1;
                            StringBuilder sb = new StringBuilder();
                            sb.Append("HTTP/1.1 206 Partial Content\r\n");
                            sb.Append("Content-Type: ").Append(string.IsNullOrEmpty(contentType) ? "application/octet-stream" : contentType).Append("\r\n");
                            sb.Append("Accept-Ranges: bytes\r\n");
                            sb.Append("Content-Range: bytes ").Append(start).Append("-").Append(end).Append("/").Append(fileLength).Append("\r\n");
                            sb.Append("Content-Length: ").Append(sendLength).Append("\r\n");
                            sb.Append("Connection: close\r\n");
                            sb.Append("Access-Control-Allow-Origin: *\r\n");
                            if (noCache) { sb.Append("Cache-Control: no-store\r\n"); }
                            if (extraHeaders != null)
                            {
                                foreach (KeyValuePair<string, string> pair in extraHeaders)
                                {
                                    if (string.IsNullOrEmpty(pair.Key)) { continue; }
                                    sb.Append(pair.Key).Append(": ").Append(pair.Value == null ? "" : pair.Value).Append("\r\n");
                                }
                            }
                            sb.Append("\r\n");
                            byte[] head = Encoding.UTF8.GetBytes(sb.ToString());
                            FileStream fs = null;
                            try
                            {
                                fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                                fs.Seek(start, SeekOrigin.Begin);
                                stream.Write(head, 0, head.Length);
                                byte[] buffer = new byte[64 * 1024];
                                long remaining = sendLength;
                                while (remaining > 0)
                                {
                                    int want = remaining > buffer.Length ? buffer.Length : (int)remaining;
                                    int read = fs.Read(buffer, 0, want);
                                    if (read <= 0) { break; }
                                    stream.Write(buffer, 0, read);
                                    remaining -= read;
                                }
                                stream.Flush();
                            }
                            catch (Exception) { }
                            finally
                            {
                                if (fs != null) { try { fs.Close(); } catch (Exception) { } }
                            }
                            return;
                        }
                    }
                }
            }

            Dictionary<string, string> merged = new Dictionary<string, string>();
            merged["Accept-Ranges"] = "bytes";
            if (extraHeaders != null)
            {
                foreach (KeyValuePair<string, string> pair in extraHeaders) { merged[pair.Key] = pair.Value; }
            }
            WriteFile(stream, filePath, contentType, merged, 0, -1, noCache);
        }

        private static void WriteFile(NetworkStream stream, string filePath, string contentType, Dictionary<string, string> extraHeaders, long offset, long length, bool noCache)
        {
            if (stream == null || string.IsNullOrEmpty(filePath) || !File.Exists(filePath))
            {
                WriteSimpleHeaders(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"), null);
                return;
            }

            long fileLength;
            try { fileLength = new FileInfo(filePath).Length; }
            catch (Exception)
            {
                WriteSimpleHeaders(stream, 500, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("read error"), null);
                return;
            }

            if (offset < 0) { offset = 0; }
            long sendLength = fileLength - offset;
            if (length >= 0 && length < sendLength) { sendLength = length; }
            if (sendLength < 0) { sendLength = 0; }

            string reason = ReasonPhrase(200);
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 200 ").Append(reason).Append("\r\n");
            sb.Append("Content-Type: ").Append(string.IsNullOrEmpty(contentType) ? "application/octet-stream" : contentType).Append("\r\n");
            sb.Append("Content-Length: ").Append(sendLength).Append("\r\n");
            sb.Append("Connection: close\r\n");
            sb.Append("Access-Control-Allow-Origin: *\r\n");
            if (noCache) { sb.Append("Cache-Control: no-store\r\n"); }
            if (extraHeaders != null)
            {
                foreach (KeyValuePair<string, string> pair in extraHeaders)
                {
                    if (string.IsNullOrEmpty(pair.Key)) { continue; }
                    sb.Append(pair.Key).Append(": ").Append(pair.Value == null ? "" : pair.Value).Append("\r\n");
                }
            }
            sb.Append("\r\n");
            byte[] head = Encoding.UTF8.GetBytes(sb.ToString());

            FileStream fs = null;
            try
            {
                fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                fs.Seek(offset, SeekOrigin.Begin);
                stream.Write(head, 0, head.Length);

                byte[] buffer = new byte[64 * 1024];
                long remaining = sendLength;
                while (remaining > 0)
                {
                    int want = remaining > buffer.Length ? buffer.Length : (int)remaining;
                    int read = fs.Read(buffer, 0, want);
                    if (read <= 0) { break; }
                    stream.Write(buffer, 0, read);
                    remaining -= read;
                }
                stream.Flush();
            }
            catch (Exception) { }
            finally
            {
                if (fs != null) { try { fs.Close(); } catch (Exception) { } }
            }
        }

        private static string GuessMime(string filePath)
        {
            string ext = "";
            if (!string.IsNullOrEmpty(filePath))
            {
                int dot = filePath.LastIndexOf('.');
                if (dot >= 0) { ext = filePath.Substring(dot).ToLowerInvariant(); }
            }

            if (ext == ".html" || ext == ".htm") { return "text/html; charset=utf-8"; }
            if (ext == ".css") { return "text/css; charset=utf-8"; }
            if (ext == ".js" || ext == ".mjs") { return "application/javascript; charset=utf-8"; }
            if (ext == ".wasm") { return "application/wasm"; }
            if (ext == ".webmanifest") { return "application/manifest+json; charset=utf-8"; }
            if (ext == ".json") { return "application/json; charset=utf-8"; }
            if (ext == ".moc3") { return "application/octet-stream"; }
            if (ext == ".png") { return "image/png"; }
            if (ext == ".jpg" || ext == ".jpeg") { return "image/jpeg"; }
            if (ext == ".webp") { return "image/webp"; }
            if (ext == ".gif") { return "image/gif"; }
            if (ext == ".svg") { return "image/svg+xml"; }
            if (ext == ".ico") { return "image/x-icon"; }
            if (ext == ".mp3") { return "audio/mpeg"; }
            if (ext == ".ogg") { return "audio/ogg"; }
            if (ext == ".wav") { return "audio/wav"; }
            if (ext == ".mp4") { return "video/mp4"; }
            if (ext == ".webm") { return "video/webm"; }
            if (ext == ".woff") { return "font/woff"; }
            if (ext == ".woff2") { return "font/woff2"; }
            if (ext == ".ttf") { return "font/ttf"; }
            if (ext == ".otf") { return "font/otf"; }
            if (ext == ".txt") { return "text/plain; charset=utf-8"; }
            if (ext == ".atlas") { return "text/plain; charset=utf-8"; }
            if (ext == ".skel") { return "application/octet-stream"; }
            if (ext == ".bytes") { return "application/octet-stream"; }
            if (ext == ".gz") { return "application/gzip"; }
            return "application/octet-stream";
        }

        private static string MakeRel(string rootDir, string fullPath)
        {
            if (string.IsNullOrEmpty(fullPath)) { return ""; }
            if (string.IsNullOrEmpty(rootDir)) { return fullPath.Replace('\\', '/'); }

            string root = rootDir;
            string full = fullPath;
            try
            {
                root = Path.GetFullPath(rootDir);
                full = Path.GetFullPath(fullPath);
            }
            catch (Exception) { }

            string rootTrim = root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string rootWithSep = rootTrim + Path.DirectorySeparatorChar;

            string rel;
            if (string.Equals(full, rootTrim, StringComparison.OrdinalIgnoreCase)) { rel = ""; }
            else if (full.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase)) { rel = full.Substring(rootWithSep.Length); }
            else { rel = full; }

            return rel.Replace('\\', '/');
        }

        private static void AddFileIfPresent(HashSet<string> fileSet, string rootDir, List<string> target, string fullPath)
        {
            if (target == null || string.IsNullOrEmpty(fullPath)) { return; }
            if (fileSet != null && !fileSet.Contains(fullPath)) { return; }
            if (!File.Exists(fullPath)) { return; }
            string rel = MakeRel(rootDir, fullPath);
            if (string.IsNullOrEmpty(rel)) { return; }
            if (!target.Contains(rel)) { target.Add(rel); }
        }

        private static string GetSpineBaseName(string fileName)
        {
            if (string.IsNullOrEmpty(fileName)) { return ""; }
            string name = fileName;
            if (name.EndsWith(".skel.bytes", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".skel.bytes".Length);
            }
            if (name.EndsWith(".skel.txt", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".skel.txt".Length);
            }
            if (name.EndsWith(".skel.gz", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".skel.gz".Length);
            }
            if (name.EndsWith(".skel", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".skel".Length);
            }
            if (name.EndsWith(".json.gz", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".json.gz".Length);
            }
            if (name.EndsWith(".json.txt", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".json.txt".Length);
            }
            if (name.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            {
                return name.Substring(0, name.Length - ".json".Length);
            }
            return Path.GetFileNameWithoutExtension(name);
        }

        private static string DeriveModelName(string fileName, string[] suffixes, bool stripExtra, string dir)
        {
            string name = fileName == null ? "" : fileName;
            if (suffixes != null)
            {
                for (int i = 0; i < suffixes.Length; i++)
                {
                    string suffix = suffixes[i];
                    if (string.IsNullOrEmpty(suffix)) { continue; }
                    if (name.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
                    {
                        name = name.Substring(0, name.Length - suffix.Length);
                        break;
                    }
                }
            }

            if (stripExtra && name.EndsWith(".model3", StringComparison.OrdinalIgnoreCase))
            {
                name = name.Substring(0, name.Length - ".model3".Length);
            }

            if (string.IsNullOrEmpty(name))
            {
                if (!string.IsNullOrEmpty(dir)) { name = Path.GetFileName(dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)); }
                if (string.IsNullOrEmpty(name)) { name = "model"; }
            }
            return name;
        }

        private static string ReasonPhrase(int status)
        {
            switch (status)
            {
                case 200: return "OK";
                case 204: return "No Content";
                case 301: return "Moved Permanently";
                case 302: return "Found";
                case 304: return "Not Modified";
                case 400: return "Bad Request";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 405: return "Method Not Allowed";
                case 413: return "Payload Too Large";
                case 500: return "Internal Server Error";
                case 503: return "Service Unavailable";
                default: return "OK";
            }
        }
    }
}
