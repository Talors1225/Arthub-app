using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace ArtHubOffline
{
    internal static partial class PackServer
    {
        private const string Version = "arthub-clean-3.0";
        private const int MaxScanFiles = 20000;
        private const int MaxThumbBytes = 5 * 1024 * 1024;
        private const int MaxBodyBytes = 8 * 1024 * 1024;

        private static readonly object SyncRoot = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        private static string _baseDir;
        private static string _dataDir;
        private static string _packsFile;
        private static string _cacheDir;
        private static string _appRoot;
        private static string _serverDir;
        private static int _port;
        private static bool _lan;

        private static TcpListener _listener;
        private static Thread _acceptThread;
        private static volatile bool _running;

        private static List<Dictionary<string, object>> _packs = new List<Dictionary<string, object>>();

        static PackServer()
        {
            Json.MaxJsonLength = 64 * 1024 * 1024;
            Json.RecursionLimit = 512;
        }

        public static void Start(string baseDir, int port, bool lan)
        {
            if (string.IsNullOrEmpty(baseDir)) { throw new ArgumentNullException("baseDir"); }
            if (port <= 0 || port > 65535) { throw new ArgumentOutOfRangeException("port"); }

            lock (SyncRoot)
            {
                if (_running) { StopInternal(); }

                _baseDir = Path.GetFullPath(baseDir);
                _dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ArtHubOfflineWebUI");
                _packsFile = Path.Combine(_dataDir, "user-packs.json");
                _cacheDir = Path.Combine(_dataDir, "cache");
                _appRoot = Path.Combine(_baseDir, "app");
                _serverDir = Path.Combine(_baseDir, "server");
                _port = port;
                _lan = lan;

                EnsureDir(_dataDir);
                EnsureDir(_cacheDir);
                InitWebOverride();

                _packs = LoadPacksFile();
                MergeDiscoveredPacks();

                IPAddress bindAddress = lan ? IPAddress.Any : IPAddress.Loopback;
                _listener = new TcpListener(bindAddress, port);
                _listener.Start();
                _running = true;

                _acceptThread = new Thread(AcceptLoop);
                _acceptThread.IsBackground = true;
                _acceptThread.Start();
            }
        }

        public static void Stop()
        {
            lock (SyncRoot)
            {
                StopInternal();
            }
        }

        private static void StopInternal()
        {
            _running = false;
            try
            {
                if (_listener != null) { _listener.Stop(); }
            }
            catch (Exception) { }
            _listener = null;
            _acceptThread = null;
        }

        public static List<string> LanAddresses()
        {
            List<string> result = new List<string>();
            try
            {
                IPAddress[] addresses = Dns.GetHostAddresses(Dns.GetHostName());
                for (int i = 0; i < addresses.Length; i++)
                {
                    IPAddress address = addresses[i];
                    if (address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(address))
                    {
                        string text = address.ToString();
                        if (!result.Contains(text)) { result.Add(text); }
                    }
                }
            }
            catch (Exception) { }
            return result;
        }

        public static Dictionary<string, object> RegisterOrScanFolder(string folderPath, string customName, string engine, string icon, string accent)
        {
            if (string.IsNullOrEmpty(folderPath)) { throw new ArgumentNullException("folderPath"); }
            string fullPath = Path.GetFullPath(folderPath);
            if (!Directory.Exists(fullPath)) { throw new DirectoryNotFoundException(fullPath); }

            lock (SyncRoot)
            {
                string packId = HashId(fullPath);
                Dictionary<string, object> pack;
                try
                {
                    pack = ScanDirectoryToCatalog(packId, fullPath);
                }
                catch (Exception ex)
                {
                    Dictionary<string, object> error = new Dictionary<string, object>();
                    error["ok"] = false;
                    error["error"] = ex.Message;
                    return error;
                }

                string name = string.IsNullOrEmpty(customName) ? GetString(pack, "name") : customName;
                string engineValue = string.IsNullOrEmpty(engine) ? GetString(pack, "detectedEngine") : engine;
                string iconValue = icon == null ? "" : icon;
                string accentValue = accent == null ? "" : accent;

                pack["id"] = packId;
                pack["name"] = name;
                pack["folderPath"] = fullPath;
                pack["engine"] = engineValue;
                pack["icon"] = iconValue;
                pack["accent"] = accentValue;
                pack["source"] = "user";

                int existing = IndexOfPack(packId);
                if (existing >= 0) { _packs[existing] = pack; }
                else { _packs.Add(pack); }
                SavePacksFile();

                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                result["pack"] = BuildPackSummary(pack);
                return result;
            }
        }

        private static void AcceptLoop()
        {
            while (_running)
            {
                TcpListener listener = _listener;
                if (listener == null) { break; }
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch (SocketException)
                {
                    if (!_running) { break; }
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch (Exception)
                {
                    if (!_running) { break; }
                }
            }
        }

        private static void HandleClient(object state)
        {
            TcpClient client = state as TcpClient;
            if (client == null) { return; }
            try
            {
                client.NoDelay = true;
                using (NetworkStream stream = client.GetStream())
                {
                    stream.ReadTimeout = 15000;
                    stream.WriteTimeout = 30000;
                    ProcessRequest(stream);
                }
            }
            catch (Exception) { }
            finally
            {
                try { client.Close(); } catch (Exception) { }
            }
        }

        private static void ProcessRequest(NetworkStream stream)
        {
            string method = null;
            string rawTarget = null;
            Dictionary<string, string> headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            byte[] body = new byte[0];

            string line = ReadAsciiLine(stream);
            if (line == null) { return; }
            string[] parts = line.Split(' ');
            if (parts.Length < 3)
            {
                WriteSimple(stream, 400, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("bad request"));
                return;
            }
            method = parts[0].ToUpperInvariant();
            rawTarget = parts[1];

            while (true)
            {
                string headerLine = ReadAsciiLine(stream);
                if (string.IsNullOrEmpty(headerLine)) { break; }
                int colon = headerLine.IndexOf(':');
                if (colon > 0)
                {
                    string key = headerLine.Substring(0, colon).Trim();
                    string value = headerLine.Substring(colon + 1).Trim();
                    headers[key] = value;
                }
            }

            int contentLength = 0;
            string clValue;
            if (headers.TryGetValue("Content-Length", out clValue))
            {
                int.TryParse(clValue, out contentLength);
            }
            if (contentLength < 0) { contentLength = 0; }
            if (contentLength > MaxBodyBytes)
            {
                WriteSimple(stream, 413, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("payload too large"));
                return;
            }
            if (contentLength > 0 && (method == "POST" || method == "PUT"))
            {
                body = ReadExact(stream, contentLength);
            }
            else if (contentLength > 0)
            {
                ReadExact(stream, contentLength);
            }

            Route(stream, method, rawTarget, headers, body);
        }

        private static void Route(NetworkStream stream, string method, string rawTarget, Dictionary<string, string> reqHeaders, byte[] body)
        {
            string path;
            string query;
            SplitTarget(rawTarget, out path, out query);

            if (method == "OPTIONS")
            {
                Dictionary<string, string> headers = new Dictionary<string, string>();
                headers["Access-Control-Allow-Origin"] = "*";
                headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
                headers["Access-Control-Allow-Headers"] = "Content-Type";
                WriteSimpleHeaders(stream, 204, "text/plain; charset=utf-8", new byte[0], headers);
                return;
            }

            if (method == "GET" && path == "/__health")
            {
                Dictionary<string, object> health = new Dictionary<string, object>();
                health["ok"] = true;
                health["version"] = Version;
                health["port"] = _port;
                WriteJson(stream, 200, health);
                return;
            }

            if (method == "GET" && (path == "/__offline/ui.css" || path == "/__offline/ui.js"))
            {
                string fileName = path == "/__offline/ui.css" ? "offline-ui.css" : "offline-ui.js";
                string mime = path == "/__offline/ui.css" ? "text/css; charset=utf-8" : "application/javascript; charset=utf-8";
                string full = ResolveOverrideServerFile(fileName);
                if (File.Exists(full))
                {
                    Dictionary<string, string> headers = new Dictionary<string, string>();
                    headers["Cache-Control"] = "no-store";
                    WriteFile(stream, full, mime, headers, 0, -1, false);
                }
                else
                {
                    WriteSimple(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"));
                }
                return;
            }

            if (path.StartsWith("/__update/"))
            {
                if (RouteUpdater(stream, method, path, body)) return;
            }

            if (method == "GET" && path == "/__packs")
            {
                List<object> items = new List<object>();
                lock (SyncRoot)
                {
                    for (int i = 0; i < _packs.Count; i++) { items.Add(BuildPackSummary(_packs[i])); }
                }
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["ok"] = true;
                payload["packs"] = items;
                WriteJson(stream, 200, payload);
                return;
            }

            if (method == "POST" && path == "/__packs/add")
            {
                HandlePacksAdd(stream, body);
                return;
            }
            if (method == "POST" && path == "/__packs/update")
            {
                HandlePacksUpdate(stream, body);
                return;
            }
            if (method == "POST" && path == "/__packs/remove")
            {
                HandlePacksRemove(stream, body);
                return;
            }
            if (method == "POST" && path == "/__packs/rescan")
            {
                HandlePacksRescan(stream, body);
                return;
            }
            if (method == "POST" && path == "/__packs/rename-model")
            {
                HandleRenameModel(stream, body);
                return;
            }

            Match catalogMatch = Regex.Match(path, "^/__packs/([^/]+)/catalog$");
            if (method == "GET" && catalogMatch.Success)
            {
                HandleCatalog(stream, DecodeSegment(catalogMatch.Groups[1].Value));
                return;
            }

            Match thumbGetMatch = Regex.Match(path, "^/__packs/([^/]+)/thumbs/([^/]+)\\.webp$");
            if (method == "GET" && thumbGetMatch.Success)
            {
                HandleThumbGet(stream, DecodeSegment(thumbGetMatch.Groups[1].Value), DecodeSegment(thumbGetMatch.Groups[2].Value));
                return;
            }

            Match thumbPostMatch = Regex.Match(path, "^/__packs/([^/]+)/thumbs/([^/]+)$");
            if (method == "POST" && thumbPostMatch.Success)
            {
                HandleThumbPost(stream, DecodeSegment(thumbPostMatch.Groups[1].Value), DecodeSegment(thumbPostMatch.Groups[2].Value), body);
                return;
            }

            Match fileMatch = Regex.Match(path, "^/__packs/([^/]+)/files/(.+)$");
            if (method == "GET" && fileMatch.Success)
            {
                string rangeHeader = null;
                if (reqHeaders != null) { reqHeaders.TryGetValue("Range", out rangeHeader); }
                HandlePackFile(stream, DecodeSegment(fileMatch.Groups[1].Value), fileMatch.Groups[2].Value, rangeHeader);
                return;
            }

            if (method == "GET")
            {
                HandleStaticApp(stream, path);
                return;
            }

            WriteSimple(stream, 405, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("method not allowed"));
        }

        private static void HandlePacksAdd(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            if (payload == null)
            {
                WriteError(stream, 400, "invalid json");
                return;
            }
            string path = GetString(payload, "path");
            if (string.IsNullOrEmpty(path))
            {
                WriteError(stream, 400, "path required");
                return;
            }
            try
            {
                Dictionary<string, object> result = RegisterOrScanFolder(path, GetString(payload, "name"), GetString(payload, "engine"), GetString(payload, "icon"), GetString(payload, "accent"));
                if (payload.ContainsKey("customIcon"))
                {
                    lock (SyncRoot)
                    {
                        Dictionary<string, object> sum = result["pack"] as Dictionary<string, object>;
                        string pid = sum != null ? GetString(sum, "id") : "";
                        int idx = IndexOfPack(pid);
                        if (idx >= 0)
                        {
                            _packs[idx]["customIcon"] = GetString(payload, "customIcon");
                            SavePacksFile();
                            result["pack"] = BuildPackSummary(_packs[idx]);
                        }
                    }
                }
                WriteJson(stream, 200, result);
            }
            catch (Exception ex)
            {
                WriteError(stream, 500, ex.Message);
            }
        }

        private static void HandlePacksUpdate(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            if (payload == null)
            {
                WriteError(stream, 400, "invalid json");
                return;
            }
            string id = GetString(payload, "id");
            if (string.IsNullOrEmpty(id))
            {
                WriteError(stream, 400, "id required");
                return;
            }
            lock (SyncRoot)
            {
                int index = IndexOfPack(id);
                if (index < 0)
                {
                    WriteError(stream, 404, "pack not found");
                    return;
                }
                Dictionary<string, object> pack = _packs[index];
                if (payload.ContainsKey("name")) { pack["name"] = GetString(payload, "name"); }
                if (payload.ContainsKey("engine")) { pack["engine"] = GetString(payload, "engine"); }
                if (payload.ContainsKey("icon")) { pack["icon"] = GetString(payload, "icon"); }
                if (payload.ContainsKey("accent")) { pack["accent"] = GetString(payload, "accent"); }
                if (payload.ContainsKey("customIcon")) { pack["customIcon"] = GetString(payload, "customIcon"); }
                pack["id"] = id;
                SavePacksFile();
                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                result["pack"] = BuildPackSummary(pack);
                WriteJson(stream, 200, result);
            }
        }

        private static void HandleRenameModel(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            if (payload == null) { WriteError(stream, 400, "invalid json"); return; }
            string packId = GetString(payload, "packId");
            string modelId = GetString(payload, "modelId");
            string newName = GetString(payload, "name");
            if (string.IsNullOrEmpty(packId) || string.IsNullOrEmpty(modelId))
            {
                WriteError(stream, 400, "packId and modelId required");
                return;
            }
            lock (SyncRoot)
            {
                string aliasPath = Path.Combine(Path.Combine(_cacheDir, packId), "aliases.json");
                EnsureDir(Path.GetDirectoryName(aliasPath));
                Dictionary<string, object> aliases = new Dictionary<string, object>();
                try
                {
                    if (File.Exists(aliasPath))
                    {
                        Dictionary<string, object> loaded = Json.DeserializeObject(File.ReadAllText(aliasPath, Encoding.UTF8)) as Dictionary<string, object>;
                        if (loaded != null) { aliases = loaded; }
                    }
                }
                catch { }
                if (string.IsNullOrEmpty(newName)) { aliases.Remove(modelId); }
                else { aliases[modelId] = newName.Trim(); }
                File.WriteAllText(aliasPath, Json.Serialize(aliases), new UTF8Encoding(false));
            }
            Dictionary<string, object> ok = new Dictionary<string, object>();
            ok["ok"] = true;
            WriteJson(stream, 200, ok);
        }

        private static void HandlePacksRemove(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            if (payload == null)
            {
                WriteError(stream, 400, "invalid json");
                return;
            }
            string id = GetString(payload, "id");
            if (string.IsNullOrEmpty(id))
            {
                WriteError(stream, 400, "id required");
                return;
            }
            lock (SyncRoot)
            {
                int index = IndexOfPack(id);
                if (index >= 0) { _packs.RemoveAt(index); }
                SavePacksFile();
                try
                {
                    string packCache = Path.Combine(_cacheDir, id);
                    if (Directory.Exists(packCache)) { Directory.Delete(packCache, true); }
                }
                catch (Exception) { }
                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                WriteJson(stream, 200, result);
            }
        }

        private static void HandlePacksRescan(NetworkStream stream, byte[] body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            if (payload == null)
            {
                WriteError(stream, 400, "invalid json");
                return;
            }
            string id = GetString(payload, "id");
            if (string.IsNullOrEmpty(id))
            {
                WriteError(stream, 400, "id required");
                return;
            }
            lock (SyncRoot)
            {
                int index = IndexOfPack(id);
                if (index < 0)
                {
                    WriteError(stream, 404, "pack not found");
                    return;
                }
                Dictionary<string, object> existing = _packs[index];
                string folderPath = GetString(existing, "folderPath");
                if (string.IsNullOrEmpty(folderPath) || !Directory.Exists(folderPath))
                {
                    WriteError(stream, 404, "folder missing");
                    return;
                }
                Dictionary<string, object> scanned = ScanDirectoryToCatalog(id, folderPath);
                scanned["id"] = id;
                scanned["name"] = GetString(existing, "name");
                scanned["folderPath"] = folderPath;
                scanned["engine"] = GetString(existing, "engine");
                scanned["icon"] = GetString(existing, "icon");
                scanned["accent"] = GetString(existing, "accent");
                scanned["source"] = GetString(existing, "source");
                if (existing.ContainsKey("customIcon")) { scanned["customIcon"] = GetString(existing, "customIcon"); }
                _packs[index] = scanned;
                SavePacksFile();
                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                result["pack"] = BuildPackSummary(scanned);
                WriteJson(stream, 200, result);
            }
        }

        private static void HandleCatalog(NetworkStream stream, string id)
        {
            string catalogPath = Path.Combine(_cacheDir, id, "catalog.json");
            List<Dictionary<string, object>> models = null;
            object visualConfigs;
            lock (SyncRoot)
            {
                int index = IndexOfPack(id);
                if (index < 0)
                {
                    WriteError(stream, 404, "pack not found");
                    return;
                }
                if (!File.Exists(catalogPath))
                {
                    Dictionary<string, object> pack = _packs[index];
                    string folderPath = GetString(pack, "folderPath");
                    if (string.IsNullOrEmpty(folderPath) || !Directory.Exists(folderPath))
                    {
                        WriteError(stream, 404, "folder missing");
                        return;
                    }
                    Dictionary<string, object> scanned = ScanDirectoryToCatalog(id, folderPath);
                    scanned["id"] = id;
                    scanned["name"] = GetString(pack, "name");
                    scanned["folderPath"] = folderPath;
                    scanned["engine"] = GetString(pack, "engine");
                    scanned["icon"] = GetString(pack, "icon");
                    scanned["accent"] = GetString(pack, "accent");
                    scanned["source"] = GetString(pack, "source");
                    if (pack.ContainsKey("customIcon")) { scanned["customIcon"] = GetString(pack, "customIcon"); }
                    _packs[index] = scanned;
                    SavePacksFile();
                }
            }

            try
            {
                models = ReadCatalogModels(catalogPath, out visualConfigs);
            }
            catch (Exception ex)
            {
                WriteError(stream, 500, ex.Message);
                return;
            }

            string thumbsDir = Path.Combine(_cacheDir, id, "thumbs");
            List<object> items = new List<object>();
            for (int i = 0; i < models.Count; i++)
            {
                Dictionary<string, object> model = models[i];
                string modelId = GetString(model, "id");
                bool hasThumb = false;
                if (!string.IsNullOrEmpty(modelId))
                {
                    hasThumb = File.Exists(Path.Combine(thumbsDir, modelId + ".webp"));
                }
                model["hasThumb"] = hasThumb;
                model["thumbUrl"] = "/__packs/" + Uri.EscapeDataString(id) + "/thumbs/" + Uri.EscapeDataString(modelId) + ".webp";
                items.Add(model);
            }

            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["ok"] = true;
            payload["id"] = id;
            payload["models"] = items;
            if (visualConfigs != null) { payload["visualConfigs"] = visualConfigs; }
            WriteJson(stream, 200, payload);
        }

        private static void HandleThumbGet(NetworkStream stream, string id, string modelId)
        {
            string file = Path.Combine(_cacheDir, id, "thumbs", modelId + ".webp");
            if (!File.Exists(file))
            {
                WriteSimple(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"));
                return;
            }
            Dictionary<string, string> headers = new Dictionary<string, string>();
            headers["Cache-Control"] = "no-store";
            WriteFile(stream, file, "image/webp", headers, 0, -1, false);
        }

        private static void HandleThumbPost(NetworkStream stream, string id, string modelId, byte[] body)
        {
            if (body == null || body.Length == 0)
            {
                WriteError(stream, 400, "empty body");
                return;
            }
            if (body.Length > MaxThumbBytes)
            {
                WriteError(stream, 413, "thumbnail too large");
                return;
            }
            lock (SyncRoot)
            {
                if (IndexOfPack(id) < 0)
                {
                    WriteError(stream, 404, "pack not found");
                    return;
                }
            }
            try
            {
                string thumbsDir = Path.Combine(_cacheDir, id, "thumbs");
                EnsureDir(thumbsDir);
                string file = Path.Combine(thumbsDir, modelId + ".webp");
                File.WriteAllBytes(file, body);
                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = true;
                WriteJson(stream, 200, result);
            }
            catch (Exception ex)
            {
                WriteError(stream, 500, ex.Message);
            }
        }

        private static void HandlePackFile(NetworkStream stream, string id, string rawRelPath, string rangeHeader)
        {
            string folderPath;
            lock (SyncRoot)
            {
                int index = IndexOfPack(id);
                if (index < 0)
                {
                    WriteError(stream, 404, "pack not found");
                    return;
                }
                folderPath = GetString(_packs[index], "folderPath");
            }
            if (string.IsNullOrEmpty(folderPath) || !Directory.Exists(folderPath))
            {
                WriteError(stream, 404, "folder missing");
                return;
            }

            string relPath = Uri.UnescapeDataString(rawRelPath).Replace('\\', '/');
            if (relPath.IndexOf('\0') >= 0)
            {
                WriteError(stream, 400, "invalid path");
                return;
            }
            string rootFull;
            string targetFull;
            try
            {
                rootFull = Path.GetFullPath(folderPath);
                targetFull = Path.GetFullPath(Path.Combine(rootFull, relPath.Replace('/', Path.DirectorySeparatorChar)));
            }
            catch (Exception)
            {
                WriteError(stream, 400, "invalid path");
                return;
            }

            string rootWithSep = rootFull.EndsWith(Path.DirectorySeparatorChar.ToString()) ? rootFull : rootFull + Path.DirectorySeparatorChar;
            if (!targetFull.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase) && !string.Equals(targetFull, rootFull, StringComparison.OrdinalIgnoreCase))
            {
                WriteError(stream, 403, "forbidden");
                return;
            }
            if (!File.Exists(targetFull))
            {
                WriteSimple(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"));
                return;
            }

            string mime = GuessMime(Path.GetExtension(targetFull));
            WriteFileRange(stream, targetFull, mime, null, rangeHeader, true);
        }

        private static void HandleStaticApp(NetworkStream stream, string path)
        {
            string decoded = Uri.UnescapeDataString(path).Replace('\\', '/');
            if (decoded.IndexOf('\0') >= 0)
            {
                WriteError(stream, 400, "invalid path");
                return;
            }
            if (decoded.Length == 0 || decoded[0] != '/')
            {
                WriteError(stream, 400, "invalid path");
                return;
            }

            string appRoot;
            try { appRoot = Path.GetFullPath(_appRoot); }
            catch (Exception) { appRoot = _appRoot; }

            List<string> segments = new List<string>(decoded.Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries));
            if (segments.Count == 0 || segments[segments.Count - 1].IndexOf('.') < 0)
            {
                segments.Add("index.html");
            }

            string rel = string.Join(Path.DirectorySeparatorChar.ToString(), segments.ToArray());
            string target;
            try { target = Path.GetFullPath(Path.Combine(appRoot, rel)); }
            catch (Exception) { WriteError(stream, 400, "invalid path"); return; }

            string rootWithSep = appRoot.EndsWith(Path.DirectorySeparatorChar.ToString()) ? appRoot : appRoot + Path.DirectorySeparatorChar;
            if (!target.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase) && !string.Equals(target, appRoot, StringComparison.OrdinalIgnoreCase))
            {
                WriteError(stream, 403, "forbidden");
                return;
            }
            bool isRootIndex = string.Equals(target, Path.Combine(appRoot, "index.html"), StringComparison.OrdinalIgnoreCase);
            target = ResolveOverrideAppFile(rel, target);

            if (!File.Exists(target))
            {
                if (isRootIndex)
                {
                    WriteSimple(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("index.html not found"));
                }
                else
                {
                    WriteSimple(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"));
                }
                return;
            }

            string mime = GuessMime(Path.GetExtension(target));
            if (isRootIndex)
            {
                try
                {
                    string html = File.ReadAllText(target, Encoding.UTF8);
                    if (html.IndexOf("/__offline/ui.css", StringComparison.Ordinal) < 0)
                    {
                        int headIdx = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
                        if (headIdx >= 0)
                        {
                            html = html.Substring(0, headIdx) + "<link rel=\"stylesheet\" href=\"/__offline/ui.css\" />\r\n" + html.Substring(headIdx);
                        }
                    }
                    if (html.IndexOf("/__offline/ui.js", StringComparison.Ordinal) < 0)
                    {
                        int bodyIdx = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
                        if (bodyIdx >= 0)
                        {
                            html = html.Substring(0, bodyIdx) + "<script defer src=\"/__offline/ui.js\"></script>\r\n" + html.Substring(bodyIdx);
                        }
                    }
                    byte[] bytes = Encoding.UTF8.GetBytes(html);
                    WriteSimple(stream, 200, "text/html; charset=utf-8", bytes);
                }
                catch (Exception ex)
                {
                    WriteError(stream, 500, ex.Message);
                }
                return;
            }

            Dictionary<string, string> headers = new Dictionary<string, string>();
            WriteFile(stream, target, mime, headers, 0, -1, true);
        }

        private static Dictionary<string, object> ScanDirectoryToCatalog(string packId, string rootDir)
        {
            rootDir = Path.GetFullPath(rootDir);
            EnsureDir(Path.Combine(_cacheDir, packId));

            List<string> allFiles = new List<string>();
            HashSet<string> skippedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            skippedNames.Add(".git");
            skippedNames.Add("node_modules");
            skippedNames.Add("_未安装");
            skippedNames.Add(".arthub-cache");

            Stack<string> stack = new Stack<string>();
            stack.Push(rootDir);
            bool truncated = false;
            while (stack.Count > 0)
            {
                if (allFiles.Count >= MaxScanFiles) { truncated = true; break; }
                string dir = stack.Pop();
                string[] subDirs;
                string[] files;
                try
                {
                    subDirs = Directory.GetDirectories(dir);
                    files = Directory.GetFiles(dir);
                }
                catch (Exception) { continue; }

                for (int i = 0; i < files.Length; i++)
                {
                    allFiles.Add(files[i]);
                    if (allFiles.Count >= MaxScanFiles) { truncated = true; break; }
                }
                for (int i = 0; i < subDirs.Length; i++)
                {
                    string name = Path.GetFileName(subDirs[i]);
                    if (skippedNames.Contains(name)) { continue; }
                    stack.Push(subDirs[i]);
                }
            }

            HashSet<string> fileSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < allFiles.Count; i++) { fileSet.Add(allFiles[i]); }

            Dictionary<string, Dictionary<string, object>> modelsById = new Dictionary<string, Dictionary<string, object>>();
            Dictionary<string, List<string>> modelFiles = new Dictionary<string, List<string>>();
            List<string> modelOrder = new List<string>();

            HashSet<string> live2dDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < allFiles.Count; i++)
            {
                string file = allFiles[i];
                if (file.EndsWith(".model3.json", StringComparison.OrdinalIgnoreCase)
                    || file.EndsWith(".model3.json.gz", StringComparison.OrdinalIgnoreCase))
                {
                    live2dDirs.Add(Path.GetDirectoryName(file));
                }
            }

            for (int i = 0; i < allFiles.Count; i++)
            {
                string file = allFiles[i];
                string fileName = Path.GetFileName(file);
                string dir = Path.GetDirectoryName(file);
                string dirRel = MakeRel(rootDir, dir);

                if (fileName.EndsWith(".model3.json", StringComparison.OrdinalIgnoreCase)
                    || fileName.EndsWith(".model3.json.gz", StringComparison.OrdinalIgnoreCase))
                {
                    string modelId = HashId("l2d:" + dirRel + "/" + fileName);
                    if (!modelsById.ContainsKey(modelId))
                    {
                        Dictionary<string, object> model = new Dictionary<string, object>();
                        model["id"] = modelId;
                        model["name"] = DeriveModelName(fileName, new string[] { ".model3.json.gz", ".model3.json" }, true, dir);
                        model["engine"] = "live2d";
                        model["dir"] = dirRel;
                        model["entry"] = MakeRel(rootDir, file);
                        modelsById[modelId] = model;
                        modelFiles[modelId] = new List<string>();
                        modelOrder.Add(modelId);
                    }
                    CollectFilesRecursive(dir, fileSet, rootDir, modelFiles[modelId], 4000);
                }
            }

            for (int i = 0; i < allFiles.Count; i++)
            {
                string file = allFiles[i];
                string fileName = Path.GetFileName(file);
                string dir = Path.GetDirectoryName(file);
                bool isSkel = fileName.EndsWith(".skel", StringComparison.OrdinalIgnoreCase)
                    || fileName.EndsWith(".skel.bytes", StringComparison.OrdinalIgnoreCase)
                    || fileName.EndsWith(".skel.txt", StringComparison.OrdinalIgnoreCase)
                    || fileName.EndsWith(".skel.gz", StringComparison.OrdinalIgnoreCase);
                bool isJsonSpine = false;
                if (!isSkel && !live2dDirs.Contains(dir))
                {
                    if (fileName.EndsWith(".json.gz", StringComparison.OrdinalIgnoreCase)
                        || fileName.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
                        || fileName.EndsWith(".json.txt", StringComparison.OrdinalIgnoreCase))
                    {
                        string lowerFn = fileName.ToLowerInvariant();
                        bool ignored = lowerFn.StartsWith("package_manifest.")
                            || lowerFn == "interaction.json"
                            || lowerFn == "catalog.json"
                            || lowerFn == "arthub-pack.json"
                            || lowerFn.EndsWith(".model3.json")
                            || lowerFn.EndsWith(".physics3.json")
                            || lowerFn.EndsWith(".cdi3.json")
                            || lowerFn.EndsWith(".pose3.json")
                            || lowerFn.EndsWith(".exp3.json")
                            || lowerFn.EndsWith(".motion3.json");
                        if (!ignored) { isJsonSpine = true; }
                    }
                }
                if (!isSkel && !isJsonSpine) { continue; }
                string baseName = GetSpineBaseName(fileName);
                string atlasA = Path.Combine(dir, baseName + ".atlas");
                string atlasB = Path.Combine(dir, baseName + ".atlas.txt");
                string atlasC = Path.Combine(dir, baseName + ".atlas.gz");
                string matchedAtlas = null;
                if (fileSet.Contains(atlasA)) { matchedAtlas = atlasA; }
                else if (fileSet.Contains(atlasB)) { matchedAtlas = atlasB; }
                else if (fileSet.Contains(atlasC)) { matchedAtlas = atlasC; }
                else
                {
                    // 若同目录恰好只有 1 个图集文件，放宽同名限制以兼容非常规命名
                    string[] dirFiles;
                    try { dirFiles = Directory.GetFiles(dir); }
                    catch (Exception) { dirFiles = new string[0]; }
                    List<string> dirAtlases = new List<string>();
                    for (int a = 0; a < dirFiles.Length; a++)
                    {
                        string dn = Path.GetFileName(dirFiles[a]);
                        if (dn.EndsWith(".atlas", StringComparison.OrdinalIgnoreCase)
                            || dn.EndsWith(".atlas.txt", StringComparison.OrdinalIgnoreCase)
                            || dn.EndsWith(".atlas.gz", StringComparison.OrdinalIgnoreCase))
                        {
                            dirAtlases.Add(dirFiles[a]);
                        }
                    }
                    if (dirAtlases.Count == 1) { matchedAtlas = dirAtlases[0]; }
                }
                if (string.IsNullOrEmpty(matchedAtlas)) { continue; }

                string dirRel = MakeRel(rootDir, dir);
                string modelId = HashId("spine:" + dirRel + "/" + baseName);
                if (modelsById.ContainsKey(modelId)) { continue; }

                Dictionary<string, object> model = new Dictionary<string, object>();
                model["id"] = modelId;
                model["name"] = DeriveModelName(fileName, new string[] { ".skel.gz", ".skel.bytes", ".skel.txt", ".skel", ".json.gz", ".json.txt", ".json" }, false, dir);
                model["engine"] = "spine";
                model["dir"] = dirRel;
                model["entry"] = MakeRel(rootDir, file);
                modelsById[modelId] = model;
                List<string> list = new List<string>();
                modelFiles[modelId] = list;
                modelOrder.Add(modelId);

                AddFileIfPresent(fileSet, rootDir, list, file);
                AddFileIfPresent(fileSet, rootDir, list, matchedAtlas);
                AddFileIfPresent(fileSet, rootDir, list, atlasA);
                AddFileIfPresent(fileSet, rootDir, list, atlasB);
                AddFileIfPresent(fileSet, rootDir, list, atlasC);

                CollectSpineAssets(dir, fileSet, rootDir, list, 0);
            }

            List<object> models = new List<object>();
            for (int i = 0; i < modelOrder.Count; i++)
            {
                string modelId = modelOrder[i];
                Dictionary<string, object> model = modelsById[modelId];
                List<string> files = modelFiles[modelId];
                files.Sort(StringComparer.OrdinalIgnoreCase);
                model["files"] = files;
                models.Add(model);
            }

            bool hasModel3 = false;
            for (int i = 0; i < models.Count; i++)
            {
                Dictionary<string, object> model = (Dictionary<string, object>)models[i];
                if (string.Equals(GetString(model, "engine"), "live2d", StringComparison.OrdinalIgnoreCase)) { hasModel3 = true; break; }
            }

            string detectedEngine;
            if (hasModel3) { detectedEngine = "live2d-standard"; }
            else if (models.Count > 0) { detectedEngine = "spine-standard"; }
            else { detectedEngine = "spine-standard"; }

            Dictionary<string, object> catalog = new Dictionary<string, object>();
            catalog["id"] = packId;
            catalog["name"] = Path.GetFileName(rootDir.TrimEnd(Path.DirectorySeparatorChar));
            catalog["folderPath"] = rootDir;
            catalog["detectedEngine"] = detectedEngine;
            catalog["modelCount"] = models.Count;
            catalog["fileCount"] = allFiles.Count;
            catalog["truncated"] = truncated;
            catalog["scannedAt"] = DateTime.UtcNow.ToString("o");
            catalog["models"] = models;
            // Keep only the optional configuration paths. No extra traversal,
            // no preloading JSON as a model, and no speculative HTTP requests.
            if (!truncated)
            {
                List<string> visualConfigs = new List<string>();
                Regex visualName = new Regex(@"^(?:filter|effects|arthub-visual|visual|arthub-scene|scene|audio-timeline|cutscene-audio|arthub-audio-timeline)\.json$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
                foreach (string file in allFiles)
                {
                    if (visualName.IsMatch(Path.GetFileName(file))) { visualConfigs.Add(MakeRel(rootDir, file)); }
                }
                catalog["visualConfigs"] = visualConfigs;
            }

            string catalogPath = Path.Combine(_cacheDir, packId, "catalog.json");
            string serialized = Json.Serialize(catalog);
            File.WriteAllText(catalogPath, serialized, new UTF8Encoding(false));

            return catalog;
        }

        private static void CollectFilesRecursive(string baseDir, HashSet<string> fileSet, string rootDir, List<string> target, int maxFiles)
        {
            Stack<string> stack = new Stack<string>();
            stack.Push(baseDir);
            while (stack.Count > 0)
            {
                if (target.Count >= maxFiles) { return; }
                string dir = stack.Pop();
                string relCheck = MakeRel(rootDir, dir);
                if (relCheck.IndexOf("node_modules", StringComparison.OrdinalIgnoreCase) >= 0) { continue; }
                string[] dirs;
                string[] files;
                try
                {
                    dirs = Directory.GetDirectories(dir);
                    files = Directory.GetFiles(dir);
                }
                catch (Exception)
                {
                    continue;
                }
                for (int i = 0; i < files.Length && target.Count < maxFiles; i++)
                {
                    AddFileIfPresent(fileSet, rootDir, target, files[i]);
                }
                for (int i = 0; i < dirs.Length; i++)
                {
                    stack.Push(dirs[i]);
                }
            }
        }
    }
}
