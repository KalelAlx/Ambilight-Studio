using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;

internal static class StandaloneServer
{
    public static readonly string AppVersion = ResolveAppVersion();

    private static string ResolveAppVersion()
    {
        var attr = typeof(StandaloneServer).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>();
        if (attr != null && !string.IsNullOrWhiteSpace(attr.InformationalVersion))
            return attr.InformationalVersion.Trim();
        var ver = typeof(StandaloneServer).Assembly.GetName().Version;
        if (ver != null)
            return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}", ver.Major, ver.Minor, Math.Max(0, ver.Build));
        return DateTime.Now.ToString("yy", CultureInfo.InvariantCulture) + ".1.0";
    }
    private const int MaxPostBody = 16384;
    private const int MaxUploadBytes = 4 * 1024 * 1024;
    private const int HealthHistoryMax = 60;

    private static string _panelHtml = "";
    private static string _tvDashboardHtml = "";
    private static string _controlsJson = "[]";
    private static string _dataDir = "/opt/ambilight-tv/data";
    private static string _runtimeDir = "/opt/ambilight-tv/data/runtime";
    private static string _configPath = "/opt/ambilight-tv/data/config.json";
    private static string _selfDll = "";
    private static bool _isRoot = true;
    private static string _rootSource = "own-root";
    private static bool _inProcessCapture;
    private static int _port = 8199;
    private static readonly DateTime _startedUtc = DateTime.UtcNow;
    private static CancellationTokenSource _serverCts;

    private static bool DetectIsRoot()
    {
        try
        {
            if (File.Exists("/proc/self/status"))
            {
                foreach (string line in File.ReadAllLines("/proc/self/status"))
                {
                    if (line.StartsWith("Uid:", StringComparison.Ordinal))
                    {
                        string[] parts = line.Substring(4).Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
                        if (parts.Length >= 2) return parts[1] == "0";
                    }
                }
            }
        }
        catch { }
        return string.Equals(Environment.UserName, "root", StringComparison.OrdinalIgnoreCase);
    }

    private sealed class ControlField
    {
        public string Key;
        public string Group;
        public string Type;
        public object DefaultValue;
        public int? Min;
        public int? Max;
        public HashSet<string> Options;
        public HashSet<int> Choices;
    }

    private static readonly List<ControlField> _fields = new List<ControlField>();
    private static readonly Dictionary<string, ControlField> _fieldMap = new Dictionary<string, ControlField>(StringComparer.Ordinal);
    private static readonly HashSet<string> _stripKeys = new HashSet<string>(StringComparer.Ordinal);

    private static readonly object _cfgLock = new object();
    private static Dictionary<string, object> _config = new Dictionary<string, object>(StringComparer.Ordinal);
    private static readonly object _workerLock = new object();
    private static Process _workerProc;
    private static Thread _workerThread;
    private static CancellationTokenSource _workerCts;
    private static string _workerTarget;
    private static bool _manualStop;
    private static string _captureState = "starting";

    private static int _sseClients;
    private static readonly object _sseLock = new object();
    private static long _lastScreenTouchMs;

    private static volatile bool _tvHdrKnown;
    private static volatile bool _hdrActive;
    private static volatile bool _tvPowerOn = true;
    private static bool _wledTurnedOffByPower;

    private sealed class HealthSample
    {
        public long At;
        public int? Ms;
        public int? Rssi;
        public bool Restart;
    }

    private static readonly object _healthLock = new object();
    private static string _healthAddress = "";
    private static readonly List<HealthSample> _healthSamples = new List<HealthSample>();
    private static long _healthDeviceAt;
    private static int? _healthRssi;
    private static int? _healthSignal;
    private static int? _healthUptime;
    private static int? _healthHeap;
    private static int? _healthFps;
    private static string _wledName = "";
    private static bool _wledReachable;

    private static readonly object _gameLock = new object();
    private static bool _gameBusy;
    private static string _gameRecovery = "";
    private static long _lastAutoRecoveryMs;

    private static readonly Regex _vplaneErrRegex = new Regex(@"vplane rc=-[24]\b", RegexOptions.Compiled);
    private static readonly HttpClient _http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(3500) };
    private const string UpdateRepository = "KalelAlx/Ambilight-Studio";
    private static readonly HttpClient _updateHttp = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

    private static readonly object _updateLock = new object();
    private static string _updateState = "idle";
    private static string _updateMessage = "";
    private static string _updateError = "";
    private static string _updateLatestVersion = "";
    private static string _updateReleaseName = "";
    private static string _updateReleaseNotes = "";
    private static string _updateReleaseUrl = "";
    private static string _updatePublishedAt = "";
    private static string _updateAssetName = "";
    private static long _updateAssetSize;
    private static string _updateAssetApiUrl = "";
    private static string _updateAssetBrowserUrl = "";
    private static string _updateShaApiUrl = "";
    private static string _updateShaBrowserUrl = "";
    private static bool _updateAvailable;
    private static long _updateCheckedAt;
    private static bool _updateBusy;

    public static int Run(string[] args)
    {
        string bindIp = "0.0.0.0";
        _port = 8199;
        _dataDir = Path.Combine(AppContext.BaseDirectory, "data");
        _isRoot = DetectIsRoot();
        _rootSource = _isRoot ? "own-root" : "non-root";
        _inProcessCapture = false;
        _selfDll = typeof(StandaloneServer).Assembly.Location;

        string envPort = Environment.GetEnvironmentVariable("AMBILIGHT_PORT");
        if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out int ep) && ep > 0 && ep < 65536)
            _port = ep;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--bind" && i + 1 < args.Length) bindIp = args[++i];
            else if (args[i] == "--port" && i + 1 < args.Length && int.TryParse(args[i + 1], out int p)) { _port = p; i++; }
            else if (args[i] == "--data-dir" && i + 1 < args.Length) _dataDir = args[++i];
            else if (args[i] == "--in-process") _inProcessCapture = true;
        }

        _runtimeDir = _inProcessCapture
            ? Path.Combine(_dataDir, "runtime")
            : Directory.Exists("/tmp") ? "/tmp/ambilight-tv-runtime" : Path.Combine(_dataDir, "runtime");
        _configPath = Path.Combine(_dataDir, "config.json");
        Directory.CreateDirectory(_dataDir);
        try { Directory.CreateDirectory(_runtimeDir); }
        catch { _runtimeDir = Path.Combine(_dataDir, "runtime"); Directory.CreateDirectory(_runtimeDir); }
        Tuning.SetConfigPath(_configPath);

        _panelHtml = ReadEmbedded("AmbilightTV.panel.html") ?? "<!doctype html><h1>Ambilight TV</h1>";
        _tvDashboardHtml = ReadEmbedded("AmbilightTV.tv-dashboard.html") ?? _panelHtml;
        _controlsJson = ReadEmbedded("AmbilightTV.controls.json") ?? "[]";
        ParseControlsSchema();
        LoadOrInitConfig();

        var cts = new CancellationTokenSource();
        _serverCts = cts;
        AppDomain.CurrentDomain.ProcessExit += (s, e) => { cts.Cancel(); StopWorker(); };
        Console.CancelKeyPress += (s, e) => { e.Cancel = true; cts.Cancel(); StopWorker(); };

        var supThread = new Thread(() => SupervisorLoop(cts.Token)) { IsBackground = true };
        supThread.Start();

        var listener = new TcpListener(IPAddress.Parse(bindIp), _port);
        listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
        listener.Start();
        using var updateTimer = new Timer(_ => CheckForUpdate(), null,
            TimeSpan.Zero, TimeSpan.FromHours(6));
        Console.WriteLine("Ambilight TV v{0} (.NET standalone) listening on {1}:{2} (data={3})",
            AppVersion, bindIp, _port, _dataDir);

        try
        {
            while (!cts.IsCancellationRequested)
            {
                if (!listener.Pending())
                {
                    Thread.Sleep(20);
                    continue;
                }
                TcpClient client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
            }
        }
        catch (SocketException) { }
        finally
        {
            try { listener.Stop(); } catch { }
            StopWorker();
        }
        return 0;
    }

    public static void RequestShutdown()
    {
        _serverCts?.Cancel();
    }

    private static string ReadEmbedded(string name)
    {
        var asm = Assembly.GetExecutingAssembly();
        using (var s = asm.GetManifestResourceStream(name))
        {
            if (s == null) return null;
            using (var r = new StreamReader(s, Encoding.UTF8))
                return r.ReadToEnd();
        }
    }

    private static void ParseControlsSchema()
    {
        _fields.Clear();
        _fieldMap.Clear();
        _stripKeys.Clear();
        using (var doc = JsonDocument.Parse(_controlsJson))
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return;
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                if (el.ValueKind != JsonValueKind.Object) continue;
                var f = new ControlField
                {
                    Key = el.TryGetProperty("key", out var k) ? k.GetString() : null,
                    Group = el.TryGetProperty("group", out var g) ? g.GetString() : "",
                    Type = el.TryGetProperty("type", out var t) ? t.GetString() : null,
                    DefaultValue = el.TryGetProperty("default", out var d) ? ConvertJsonElement(d) : null
                };
                if (string.IsNullOrEmpty(f.Key)) continue;
                if (el.TryGetProperty("min", out var mn) && mn.TryGetInt32(out int mni)) f.Min = mni;
                if (el.TryGetProperty("max", out var mx) && mx.TryGetInt32(out int mxi)) f.Max = mxi;
                if (el.TryGetProperty("options", out var opts) && opts.ValueKind == JsonValueKind.Object)
                {
                    f.Options = new HashSet<string>(StringComparer.Ordinal);
                    foreach (var p in opts.EnumerateObject()) f.Options.Add(p.Name);
                }
                if (el.TryGetProperty("choices", out var chs) && chs.ValueKind == JsonValueKind.Array)
                {
                    f.Choices = new HashSet<int>();
                    foreach (var c in chs.EnumerateArray())
                        if (c.TryGetInt32(out int ci)) f.Choices.Add(ci);
                }
                _fields.Add(f);
                _fieldMap[f.Key] = f;
                if (f.Group == "Strip") _stripKeys.Add(f.Key);
            }
        }
    }

    private static bool TryNormalizeValue(ControlField f, object raw, out object normalized)
    {
        normalized = null;
        if (raw == null) return false;
        if (f.Type == "toggle")
        {
            if (raw is bool b) { normalized = b; return true; }
            if (bool.TryParse(raw.ToString(), out bool bp)) { normalized = bp; return true; }
            if (f.Key == "Bars")
            {
                string bs = raw.ToString().Trim().ToLowerInvariant();
                if (bs == "off") { normalized = false; return true; }
                if (bs == "both" || bs == "rows" || bs == "columns") { normalized = true; return true; }
            }
            return false;
        }
        if (f.Type == "ipv4")
        {
            string s = raw.ToString().Trim();
            if (s.Length == 0 || Tuning.IsPrivateTarget(s)) { normalized = s; return true; }
            return false;
        }
        if (f.Options != null)
        {
            string s = raw.ToString();
            if (f.Options.Contains(s)) { normalized = s; return true; }
            if (f.Key == "CaptureResolution" && s == "960x540") { normalized = "640x360"; return true; }
            return false;
        }
        if (f.Choices != null)
        {
            if (TryAsInt(raw, out int ci) && f.Choices.Contains(ci)) { normalized = ci; return true; }
            return false;
        }
        if (f.Min.HasValue || f.Max.HasValue)
        {
            if (!TryAsInt(raw, out int ni)) return false;
            if (f.Key == "SendHz" && ni > 60 && ni <= 62) ni = 60;
            if (f.Min.HasValue && ni < f.Min.Value) return false;
            if (f.Max.HasValue && ni > f.Max.Value) return false;
            normalized = ni;
            return true;
        }
        normalized = raw;
        return true;
    }

    private static bool TryAsInt(object raw, out int val)
    {
        val = 0;
        if (raw is int i) { val = i; return true; }
        if (raw is long l && l >= int.MinValue && l <= int.MaxValue) { val = (int)l; return true; }
        if (raw is double d && Math.Abs(d - Math.Round(d)) < 1e-6) { val = (int)Math.Round(d); return true; }
        return int.TryParse(raw.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out val);
    }

    private static Dictionary<string, object> DefaultConfig()
    {
        var cfg = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var f in _fields)
            cfg[f.Key] = f.DefaultValue;
        return cfg;
    }

    private static string ToPascalKey(string k)
    {
        if (string.IsNullOrEmpty(k)) return k;
        if (k == "controllerLayouts") return k;
        return char.ToUpperInvariant(k[0]) + k.Substring(1);
    }

    private static object ConvertJsonElement(JsonElement el)
    {
        switch (el.ValueKind)
        {
            case JsonValueKind.String: return el.GetString();
            case JsonValueKind.True: return true;
            case JsonValueKind.False: return false;
            case JsonValueKind.Null: return null;
            case JsonValueKind.Number:
                if (el.TryGetInt32(out int i)) return i;
                if (el.TryGetInt64(out long l)) return l;
                return el.GetDouble();
            case JsonValueKind.Object:
                var d = new Dictionary<string, object>(StringComparer.Ordinal);
                foreach (var prop in el.EnumerateObject())
                    d[prop.Name] = ConvertJsonElement(prop.Value);
                return d;
            case JsonValueKind.Array:
                var list = new List<object>();
                foreach (var item in el.EnumerateArray())
                    list.Add(ConvertJsonElement(item));
                return list;
            default:
                return null;
        }
    }

    private static void LoadOrInitConfig()
    {
        lock (_cfgLock)
        {
            _config = DefaultConfig();
            bool hadAnyField = false;
            bool hadSetupDone = false;
            if (File.Exists(_configPath))
            {
                try
                {
                    using (var doc = JsonDocument.Parse(File.ReadAllText(_configPath, Encoding.UTF8)))
                    {
                        if (doc.RootElement.ValueKind == JsonValueKind.Object)
                        {
                            var rawMap = new Dictionary<string, object>(StringComparer.Ordinal);
                            foreach (var prop in doc.RootElement.EnumerateObject())
                            {
                                if (prop.Name.Length > 0 && char.IsLower(prop.Name[0]) && prop.Name != "controllerLayouts")
                                    rawMap[ToPascalKey(prop.Name)] = ConvertJsonElement(prop.Value);
                            }
                            foreach (var prop in doc.RootElement.EnumerateObject())
                            {
                                if (prop.Name == "controllerLayouts" || (prop.Name.Length > 0 && char.IsUpper(prop.Name[0])))
                                    rawMap[prop.Name] = ConvertJsonElement(prop.Value);
                            }
                            foreach (var f in _fields)
                            {
                                if (rawMap.TryGetValue(f.Key, out object rawVal) && TryNormalizeValue(f, rawVal, out object norm))
                                {
                                    _config[f.Key] = norm;
                                    hadAnyField = true;
                                    if (f.Key == "SetupDone") hadSetupDone = true;
                                }
                            }
                            if (rawMap.TryGetValue("controllerLayouts", out object layouts) && layouts is Dictionary<string, object>)
                                _config["controllerLayouts"] = layouts;
                            if (rawMap.TryGetValue("UpdateToken", out object uTok) && uTok is string uTokStr && !string.IsNullOrWhiteSpace(uTokStr))
                                _config["UpdateToken"] = uTokStr.Trim();
                        }
                    }
                }
                catch { }
            }
            if (!hadSetupDone && hadAnyField)
                _config["SetupDone"] = true;
            ClampNonRootConfigUnlocked();
            RecalcLedsUnlocked();
            SaveConfigUnlocked();
        }
    }

    private static void ClampNonRootConfigUnlocked()
    {
        if (_isRoot) return;
        _config["Source"] = "sampler";
        _config["Lighting"] = "screen";
        _config["Hdr"] = "off";
    }

    private static void RecalcLedsUnlocked()
    {
        int total = GetIntFromDict(_config, "TopCount", 172)
                  + GetIntFromDict(_config, "RightCount", 97)
                  + GetIntFromDict(_config, "BottomCount", 172)
                  + GetIntFromDict(_config, "LeftCount", 97);
        if (total >= 1 && total <= 4096)
            _config["Leds"] = total;
    }

    private static int GetIntFromDict(Dictionary<string, object> dict, string key, int fallback)
    {
        if (dict.TryGetValue(key, out object v) && v != null && TryAsInt(v, out int i)) return i;
        return fallback;
    }

    private static string GetStringCfg(string key, string fallback)
    {
        lock (_cfgLock)
        {
            if (_config.TryGetValue(key, out object v) && v != null) return v.ToString();
            return fallback;
        }
    }

    private static int GetIntCfg(string key, int fallback)
    {
        lock (_cfgLock)
        {
            return GetIntFromDict(_config, key, fallback);
        }
    }

    private static bool GetBoolCfg(string key, bool fallback)
    {
        lock (_cfgLock)
        {
            if (_config.TryGetValue(key, out object v) && v != null)
            {
                if (v is bool b) return b;
                if (bool.TryParse(v.ToString(), out bool p)) return p;
            }
            return fallback;
        }
    }

    private static void SaveConfigUnlocked()
    {
        string json = JsonSerializer.Serialize(_config, new JsonSerializerOptions { WriteIndented = true });
        string tmp = _configPath + ".tmp";
        File.WriteAllText(tmp, json, Encoding.UTF8);
        File.Move(tmp, _configPath, true);
    }

    private static Dictionary<string, object> GetPublicValuesSnapshot()
    {
        lock (_cfgLock)
        {
            var pub = new Dictionary<string, object>(StringComparer.Ordinal);
            foreach (var f in _fields)
                pub[f.Key] = _config.TryGetValue(f.Key, out object v) ? v : f.DefaultValue;
            return pub;
        }
    }

    private static void TouchHeartbeat()
    {
        try
        {
            string hb = Path.Combine(_runtimeDir, "capture-heartbeat");
            File.WriteAllText(hb, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture));
        }
        catch { }
    }

    private static void SupervisorLoop(CancellationToken token)
    {
        long nextHdrPoll = 0;
        long nextPowerPoll = 0;
        long nextWledPoll = 0;
        int vplaneErrStreak = 0;
        var sw = Stopwatch.StartNew();

        while (!token.IsCancellationRequested)
        {
            try
            {
                long now = sw.ElapsedMilliseconds;
                TouchHeartbeat();

                if (now >= nextHdrPoll)
                {
                    if (_isRoot && !_inProcessCapture) PollHdrState();
                    nextHdrPoll = now + 2000;
                }
                if (now >= nextPowerPoll)
                {
                    PollTvPower();
                    nextPowerPoll = now + 2500;
                }
                if (now >= nextWledPoll)
                {
                    PollWledHealth();
                    nextWledPoll = now + 6000;
                }

                string target = GetStringCfg("Wled", "");
                bool hasTarget = Tuning.IsPrivateTarget(target);

                lock (_workerLock)
                {
                    bool alive = IsWorkerAliveUnlocked();
                    if (!hasTarget)
                    {
                        if (alive) StopWorkerUnlocked();
                        _wledTurnedOffByPower = false;
                        _captureState = "waiting";
                        vplaneErrStreak = 0;
                    }
                    else if (!_tvPowerOn)
                    {
                        bool wasAlive = alive;
                        if (alive) StopWorkerUnlocked();
                        _captureState = "power-wait";
                        vplaneErrStreak = 0;
                        if (GetBoolCfg("PowerOffLight", false) && !_wledTurnedOffByPower)
                        {
                            _wledTurnedOffByPower = true;
                            SetWledPowerAsync(target, false, wasAlive ? 200 : 0);
                        }
                    }
                    else if (_manualStop)
                    {
                        if (_wledTurnedOffByPower)
                        {
                            _wledTurnedOffByPower = false;
                            if (GetBoolCfg("PowerOffLight", false))
                                SetWledPowerAsync(target, true, 0);
                        }
                        if (alive) StopWorkerUnlocked();
                        _captureState = "stopped";
                        vplaneErrStreak = 0;
                    }
                    else
                    {
                        if (_wledTurnedOffByPower)
                        {
                            _wledTurnedOffByPower = false;
                            if (GetBoolCfg("PowerOffLight", false))
                                SetWledPowerAsync(target, true, 0);
                        }
                        if (alive && _workerTarget != target)
                        {
                            StopWorkerUnlocked();
                            alive = false;
                        }
                        if (!alive)
                        {
                            StartWorkerUnlocked(target);
                            _captureState = "starting";
                            vplaneErrStreak = 0;
                        }
                        else
                        {
                            string rate = ReadRateStatus();
                            _captureState = string.IsNullOrEmpty(rate) ? "starting" : "active";

                            if (GetBoolCfg("AutoGameRecovery", false) &&
                                GetStringCfg("Lighting", "screen") != "tv-audio" &&
                                GetStringCfg("Source", "auto") != "sampler" &&
                                _vplaneErrRegex.IsMatch(rate))
                            {
                                vplaneErrStreak++;
                                long nowUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                                if (vplaneErrStreak >= 6 && nowUtcMs - _lastAutoRecoveryMs > 60000)
                                {
                                    vplaneErrStreak = 0;
                                    _lastAutoRecoveryMs = nowUtcMs;
                                    RunGameModeRecoveryAsync();
                                }
                            }
                            else
                            {
                                vplaneErrStreak = 0;
                            }
                        }
                    }
                }
            }
            catch { }
            Thread.Sleep(500);
        }
    }

    private static void StartWorkerUnlocked(string target)
    {
        try
        {
            TouchHeartbeat();
            if (_inProcessCapture)
            {
                _workerCts = new CancellationTokenSource();
                CancellationToken token = _workerCts.Token;
                _workerTarget = target;
                _workerThread = new Thread(() =>
                {
                    try
                    {
                        WledAmbiPpi.RunInProcess(target, _runtimeDir, _dataDir, token);
                    }
                    catch (Exception ex)
                    {
                        Console.Error.WriteLine("In-process capture worker failed: " + ex);
                    }
                }) { IsBackground = true, Name = "Ambilight capture" };
                _workerThread.Start();
                return;
            }
            string dotnet = File.Exists("/usr/bin/dotnet") ? "/usr/bin/dotnet" : "dotnet";
            var psi = new ProcessStartInfo
            {
                FileName = dotnet,
                Arguments = string.Format("\"{0}\" --status-dir \"{1}\" --data-dir \"{2}\" --target {3}",
                    _selfDll, _runtimeDir, _dataDir, target),
                UseShellExecute = false,
                RedirectStandardOutput = false,
                RedirectStandardError = false,
                CreateNoWindow = true
            };
            _workerProc = Process.Start(psi);
            _workerTarget = target;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("Failed to start capture worker: " + ex.Message);
            _workerProc = null;
            _workerTarget = null;
        }
        if (_workerThread != null)
        {
            if (_workerThread != Thread.CurrentThread && !_workerThread.Join(2500))
                Console.Error.WriteLine("In-process capture worker did not stop within 2.5 seconds.");
            _workerThread = null;
            _workerTarget = null;
        }
    }

    private static bool IsWorkerAliveUnlocked()
    {
        return (_workerProc != null && !_workerProc.HasExited) ||
            (_workerThread != null && _workerThread.IsAlive);
    }

    private static void StopWorker()
    {
        lock (_workerLock) StopWorkerUnlocked();
    }

    private static void StopWorkerUnlocked()
    {
        if (_workerCts != null)
        {
            try { _workerCts.Cancel(); } catch (ObjectDisposedException) { }
            _workerCts.Dispose();
            _workerCts = null;
        }
        try
        {
            string hb = Path.Combine(_runtimeDir, "capture-heartbeat");
            if (File.Exists(hb)) File.Delete(hb);
        }
        catch { }
        if (_workerProc != null)
        {
            try
            {
                if (!_workerProc.HasExited)
                {
                    if (!_workerProc.WaitForExit(1500))
                        _workerProc.Kill();
                }
            }
            catch { }
            try { _workerProc.Dispose(); } catch { }
            _workerProc = null;
            _workerTarget = null;
        }
    }

    private static void PollHdrState()
    {
        try
        {
            string busctl = File.Exists("/usr/bin/busctl") ? "/usr/bin/busctl" : File.Exists("/bin/busctl") ? "/bin/busctl" : null;
            if (busctl == null) return;
            var psi = new ProcessStartInfo
            {
                FileName = busctl,
                Arguments = "--system call org.tizen.tv.avoc /org/tizen/tv/avoc org.tizen.tv.avoc.AvOutputControl GetHdrStatus",
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            using (var p = Process.Start(psi))
            {
                if (p != null && p.WaitForExit(1500))
                {
                    string outStr = p.StandardOutput.ReadToEnd().Trim();
                    string[] parts = outStr.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
                    if (parts.Length >= 2 && (parts[1] == "0" || parts[1] == "1"))
                    {
                        _hdrActive = parts[1] == "1";
                        _tvHdrKnown = true;
                        File.WriteAllText(Path.Combine(_dataDir, "hdr-state"), _hdrActive ? "1" : "0");
                    }
                }
            }
        }
        catch { }
    }

    private static void PollTvPower()
    {
        try
        {
            var resp = _http.GetAsync("http://127.0.0.1:8001/api/v2/").GetAwaiter().GetResult();
            if (!resp.IsSuccessStatusCode) return;
            string body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            using (var doc = JsonDocument.Parse(body))
            {
                if (doc.RootElement.TryGetProperty("device", out var dev) &&
                    dev.TryGetProperty("PowerState", out var ps))
                {
                    string state = ps.GetString() ?? "on";
                    _tvPowerOn = !string.Equals(state, "standby", StringComparison.OrdinalIgnoreCase)
                              && !string.Equals(state, "off", StringComparison.OrdinalIgnoreCase);
                }
            }
        }
        catch { }
    }

    private static void SetWledPowerAsync(string target, bool on, int delayMs)
    {
        if (!Tuning.IsPrivateTarget(target)) return;
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try
            {
                if (delayMs > 0) Thread.Sleep(delayMs);
                string json = on ? "{\"on\":true}" : "{\"on\":false,\"live\":false}";
                using (var content = new StringContent(json, Encoding.UTF8, "application/json"))
                {
                    _http.PostAsync("http://" + target + "/json/state", content).GetAwaiter().GetResult();
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Failed to set WLED power ({0}) on {1}: {2}", on ? "on" : "off", target, ex.Message);
            }
        });
    }

    private static void ResetHealthIfChangedUnlocked(string address)
    {
        if (_healthAddress == address) return;
        _healthAddress = address ?? "";
        _healthSamples.Clear();
        _healthDeviceAt = 0;
        _healthRssi = null;
        _healthSignal = null;
        _healthUptime = null;
        _healthHeap = null;
        _healthFps = null;
        _wledReachable = false;
    }

    private static void RecordHealthSample(string address, int? ms, int? rssi, int? signal, int? uptime, int? heap, int? fps, string name)
    {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        lock (_healthLock)
        {
            ResetHealthIfChangedUnlocked(address);
            bool restart = false;
            if (uptime.HasValue && _healthUptime.HasValue && uptime.Value + 5 < _healthUptime.Value)
                restart = true;
            _healthSamples.Add(new HealthSample { At = now, Ms = ms, Rssi = rssi, Restart = restart });
            if (_healthSamples.Count > HealthHistoryMax)
                _healthSamples.RemoveAt(0);

            if (ms.HasValue)
            {
                _wledReachable = true;
                _healthDeviceAt = now;
                if (rssi.HasValue) _healthRssi = rssi;
                if (signal.HasValue) _healthSignal = signal;
                if (uptime.HasValue) _healthUptime = uptime;
                if (heap.HasValue) _healthHeap = heap;
                if (fps.HasValue) _healthFps = fps;
                if (!string.IsNullOrEmpty(name)) _wledName = name;
            }
            else
            {
                _wledReachable = false;
            }
        }
    }

    private static void PollWledHealth()
    {
        string target = GetStringCfg("Wled", "");
        if (!Tuning.IsPrivateTarget(target))
        {
            lock (_healthLock) ResetHealthIfChangedUnlocked("");
            return;
        }
        var sw = Stopwatch.StartNew();
        try
        {
            string infoText = _http.GetStringAsync("http://" + target + "/json/info").GetAwaiter().GetResult();
            int ms = (int)Math.Max(1, sw.ElapsedMilliseconds);
            ParseAndRecordWledInfo(target, infoText, ms);
        }
        catch
        {
            RecordHealthSample(target, null, null, null, null, null, null, null);
        }
    }

    private static void ParseAndRecordWledInfo(string address, string infoText, int ms)
    {
        using (var doc = JsonDocument.Parse(infoText))
        {
            var r = doc.RootElement;
            string name = r.TryGetProperty("name", out var n) ? n.GetString() : null;
            int? rssi = null, signal = null, uptime = null, heap = null, fps = null;
            if (r.TryGetProperty("wifi", out var wifi) && wifi.ValueKind == JsonValueKind.Object)
            {
                if (wifi.TryGetProperty("rssi", out var rs) && rs.TryGetInt32(out int ri)) rssi = ri;
                if (wifi.TryGetProperty("signal", out var sg) && sg.TryGetInt32(out int si)) signal = si;
            }
            if (r.TryGetProperty("uptime", out var up) && up.TryGetInt32(out int ui)) uptime = ui;
            if (r.TryGetProperty("freeheap", out var hp) && hp.TryGetInt32(out int hi)) heap = hi;
            if (r.TryGetProperty("leds", out var leds) && leds.ValueKind == JsonValueKind.Object &&
                leds.TryGetProperty("fps", out var fp) && fp.TryGetInt32(out int fi)) fps = fi;
            RecordHealthSample(address, ms, rssi, signal, uptime, heap, fps, name);
        }
    }

    // Exact schema expected by panel.html renderHealth():
    // { address, samples: [{at, ms, rssi, restart?}], device: {at, rssi, signal, uptime, heap, fps}, misses, gaps, restarts, jitter, age, deviceAge }
    private static Dictionary<string, object> BuildHealthSnapshot(string target)
    {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        lock (_healthLock)
        {
            if (string.IsNullOrEmpty(target) || _healthAddress != target)
            {
                return new Dictionary<string, object>
                {
                    ["address"] = target ?? "",
                    ["samples"] = new List<object>(),
                    ["device"] = new Dictionary<string, object>
                    {
                        ["at"] = null, ["rssi"] = null, ["signal"] = null,
                        ["uptime"] = null, ["heap"] = null, ["fps"] = null
                    },
                    ["misses"] = 0,
                    ["gaps"] = 0,
                    ["restarts"] = 0,
                    ["jitter"] = null,
                    ["age"] = null,
                    ["deviceAge"] = null
                };
            }

            var samplesOut = new List<Dictionary<string, object>>(_healthSamples.Count);
            int misses = 0, gaps = 0, restarts = 0;
            bool prevMiss = false;
            int? prevMs = null;
            long jitterSum = 0;
            int jitterCount = 0;

            foreach (var s in _healthSamples)
            {
                var item = new Dictionary<string, object>
                {
                    ["at"] = s.At,
                    ["ms"] = s.Ms.HasValue ? (object)s.Ms.Value : null,
                    ["rssi"] = s.Rssi.HasValue ? (object)s.Rssi.Value : null
                };
                if (s.Restart) { item["restart"] = true; restarts++; }
                samplesOut.Add(item);

                if (!s.Ms.HasValue)
                {
                    misses++;
                    if (!prevMiss) gaps++;
                    prevMiss = true;
                    prevMs = null;
                }
                else
                {
                    prevMiss = false;
                    if (prevMs.HasValue)
                    {
                        jitterSum += Math.Abs(s.Ms.Value - prevMs.Value);
                        jitterCount++;
                    }
                    prevMs = s.Ms.Value;
                }
            }

            int? age = _healthSamples.Count > 0
                ? (int?)Math.Max(0, (int)Math.Round((now - _healthSamples[_healthSamples.Count - 1].At) / 1000.0))
                : null;
            int? deviceAge = _healthDeviceAt > 0
                ? (int?)Math.Max(0, (int)Math.Round((now - _healthDeviceAt) / 1000.0))
                : null;

            return new Dictionary<string, object>
            {
                ["address"] = _healthAddress,
                ["samples"] = samplesOut,
                ["device"] = new Dictionary<string, object>
                {
                    ["at"] = _healthDeviceAt > 0 ? (object)_healthDeviceAt : null,
                    ["rssi"] = _healthRssi.HasValue ? (object)_healthRssi.Value : null,
                    ["signal"] = _healthSignal.HasValue ? (object)_healthSignal.Value : null,
                    ["uptime"] = _healthUptime.HasValue ? (object)_healthUptime.Value : null,
                    ["heap"] = _healthHeap.HasValue ? (object)_healthHeap.Value : null,
                    ["fps"] = _healthFps.HasValue ? (object)_healthFps.Value : null
                },
                ["misses"] = misses,
                ["gaps"] = gaps,
                ["restarts"] = restarts,
                ["jitter"] = jitterCount > 0 ? (object)(int)Math.Round((double)jitterSum / jitterCount) : null,
                ["age"] = age.HasValue ? (object)age.Value : null,
                ["deviceAge"] = deviceAge.HasValue ? (object)deviceAge.Value : null
            };
        }
    }

    // Exact schema expected by panel.html describeOutputs():
    // { address, name, leds, version, rgbw, outputs: [{ type, count, order }] }
    private static Dictionary<string, object> ProbeWled(string ip)
    {
        if (!Tuning.IsPrivateTarget(ip)) return null;
        var sw = Stopwatch.StartNew();
        string infoText = _http.GetStringAsync("http://" + ip + "/json/info").GetAwaiter().GetResult();
        int ms = (int)Math.Max(1, sw.ElapsedMilliseconds);
        if (ip == GetStringCfg("Wled", ""))
            ParseAndRecordWledInfo(ip, infoText, ms);

        string cfgText = null;
        try { cfgText = _http.GetStringAsync("http://" + ip + "/json/cfg").GetAwaiter().GetResult(); } catch { }

        var res = new Dictionary<string, object>
        {
            ["address"] = ip,
            ["name"] = "",
            ["leds"] = 0,
            ["version"] = "",
            ["rgbw"] = null,
            ["outputs"] = new List<Dictionary<string, object>>()
        };

        using (var doc = JsonDocument.Parse(infoText))
        {
            var root = doc.RootElement;
            if (root.TryGetProperty("name", out var n)) res["name"] = n.GetString() ?? "";
            if (root.TryGetProperty("ver", out var v)) res["version"] = v.GetString() ?? "";
            if (root.TryGetProperty("leds", out var leds) && leds.ValueKind == JsonValueKind.Object)
            {
                if (leds.TryGetProperty("count", out var cnt) && cnt.TryGetInt32(out int lc))
                    res["leds"] = lc;
                if (leds.TryGetProperty("rgbw", out var rgbw) &&
                    (rgbw.ValueKind == JsonValueKind.True || rgbw.ValueKind == JsonValueKind.False))
                    res["rgbw"] = rgbw.GetBoolean();
            }
        }

        if (!string.IsNullOrEmpty(cfgText))
        {
            try
            {
                using (var doc = JsonDocument.Parse(cfgText))
                {
                    if (doc.RootElement.TryGetProperty("hw", out var hw) &&
                        hw.TryGetProperty("led", out var led) &&
                        led.TryGetProperty("ins", out var ins) &&
                        ins.ValueKind == JsonValueKind.Array)
                    {
                        var outputs = new List<Dictionary<string, object>>();
                        foreach (var bus in ins.EnumerateArray())
                        {
                            int count = bus.TryGetProperty("len", out var len) && len.TryGetInt32(out int li) ? li : 0;
                            int type = bus.TryGetProperty("type", out var tp) && tp.TryGetInt32(out int ti) ? ti : 0;
                            object order = bus.TryGetProperty("order", out var od) && od.TryGetInt32(out int oi) ? (object)oi : null;
                            outputs.Add(new Dictionary<string, object>
                            {
                                ["type"] = type,
                                ["count"] = count,
                                ["order"] = order
                            });
                        }
                        res["outputs"] = outputs;
                    }
                }
            }
            catch { }
        }
        return res;
    }

    private static List<Dictionary<string, object>> DiscoverWled(int timeoutMs)
    {
        var found = new Dictionary<string, string>(StringComparer.Ordinal);
        try
        {
            using (var udp = new UdpClient())
            {
                udp.Client.ReceiveTimeout = 300;
                byte[] q = {
                    0x00,0x00, 0x00,0x00, 0x00,0x01, 0x00,0x00, 0x00,0x00, 0x00,0x00,
                    5,(byte)'_',(byte)'w',(byte)'l',(byte)'e',(byte)'d',
                    4,(byte)'_',(byte)'t',(byte)'c',(byte)'p',
                    5,(byte)'l',(byte)'o',(byte)'c',(byte)'a',(byte)'l', 0,
                    0x00,0x0c, 0x00,0x01
                };
                var mcast = new IPEndPoint(IPAddress.Parse("224.0.0.251"), 5353);
                udp.Send(q, q.Length, mcast);
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < timeoutMs)
                {
                    try
                    {
                        var remote = new IPEndPoint(IPAddress.Any, 0);
                        udp.Receive(ref remote);
                        string ip = remote.Address.ToString();
                        if (Tuning.IsPrivateTarget(ip) && !found.ContainsKey(ip))
                            found[ip] = "WLED (" + ip + ")";
                    }
                    catch (SocketException) { }
                }
            }
        }
        catch { }

        var list = new List<Dictionary<string, object>>();
        foreach (var kv in found)
        {
            string name = kv.Value;
            try
            {
                var info = ProbeWled(kv.Key);
                if (info != null && info.TryGetValue("name", out object n) && n != null && !string.IsNullOrEmpty(n.ToString()))
                    name = n.ToString();
            }
            catch { }
            list.Add(new Dictionary<string, object> { ["address"] = kv.Key, ["name"] = name });
        }
        return list;
    }

    private static Dictionary<string, object> ReadPreviewSnapshot()
    {
        int defaultHz = GetIntCfg("SendHz", 60);
        var snap = new Dictionary<string, object>
        {
            ["rgb"] = "",
            ["bands"] = null,
            ["bars"] = null,
            ["frame"] = null,
            ["targetHz"] = defaultHz
        };
        try
        {
            string p = Path.Combine(_runtimeDir, "preview.b64");
            if (!File.Exists(p)) return snap;
            var fi = new FileInfo(p);
            double ageMs = (DateTime.UtcNow - fi.LastWriteTimeUtc).TotalMilliseconds;
            if (ageMs > 3000) return snap;

            string[] lines = File.ReadAllText(p, Encoding.UTF8).Split('\n');
            if (lines.Length > 0)
            {
                string rgb = lines[0].Trim();
                if (rgb.Length == 192) snap["rgb"] = rgb;
            }
            if (ageMs <= 1000 && lines.Length > 1 && !string.IsNullOrWhiteSpace(lines[1]))
            {
                string[] bp = lines[1].Trim().Split(',');
                if (bp.Length == 3 &&
                    int.TryParse(bp[0], out int b0) && int.TryParse(bp[1], out int b1) && int.TryParse(bp[2], out int b2))
                {
                    snap["bands"] = new[] { b0, b1, b2 };
                    if (lines.Length > 2 && !string.IsNullOrWhiteSpace(lines[2]))
                    {
                        string[] mp = lines[2].Trim().Split(',');
                        if (mp.Length == 3 && int.TryParse(mp[1], out int rms) && int.TryParse(mp[2], out int rise))
                        {
                            snap["meter"] = new Dictionary<string, object>
                            {
                                ["id"] = mp[0],
                                ["rms"] = rms,
                                ["rise"] = rise
                            };
                        }
                    }
                }
            }
            for (int i = 1; i < lines.Length; i++)
            {
                string line = lines[i].Trim();
                if (line.StartsWith("zones:", StringComparison.Ordinal) || line.StartsWith("spots:", StringComparison.Ordinal))
                {
                    snap["samples"] = line.Substring(6);
                    snap["sampler"] = line[0] == 's';
                }
                if (line.StartsWith("bars:", StringComparison.Ordinal))
                {
                    string[] parts = line.Substring(5).Split(',');
                    if (parts.Length == 7 &&
                        int.TryParse(parts[0], out int l) && int.TryParse(parts[1], out int t) &&
                        int.TryParse(parts[2], out int w) && int.TryParse(parts[3], out int h) &&
                        int.TryParse(parts[4], out int pw) && int.TryParse(parts[5], out int ph) &&
                        int.TryParse(parts[6], out int hz) && pw > 0 && ph > 0 && w > 0 && h > 0)
                    {
                        snap["bars"] = new[] { l, t, w, h };
                        snap["frame"] = new[] { pw, ph };
                        if (hz >= 1 && hz <= 60) snap["targetHz"] = hz;
                    }
                }
            }
        }
        catch { }
        return snap;
    }

    private static string ReadRateStatus()
    {
        try
        {
            string p = Path.Combine(_runtimeDir, "rate.txt");
            return File.Exists(p) ? File.ReadAllText(p, Encoding.UTF8).Trim() : "";
        }
        catch { return ""; }
    }

    private static List<string> ReadInterruptions()
    {
        var list = new List<string>();
        try
        {
            string p = Path.Combine(_runtimeDir, "capture-lifecycle.txt");
            if (File.Exists(p))
            {
                foreach (string line in File.ReadAllLines(p, Encoding.UTF8))
                    if (!string.IsNullOrWhiteSpace(line)) list.Add(line.Trim());
                list.Reverse();
            }
        }
        catch { }
        return list;
    }

    private static void UpdatePreviewFpsFile()
    {
        try
        {
            string p = Path.Combine(_runtimeDir, "preview-fps");
            int count;
            lock (_sseLock) count = _sseClients;
            if (count > 0)
            {
                int hz = Math.Max(1, Math.Min(60, GetIntCfg("SendHz", 60)));
                File.WriteAllText(p, hz.ToString(CultureInfo.InvariantCulture));
            }
            else if (File.Exists(p))
            {
                File.Delete(p);
            }
        }
        catch { }
    }

    private static void RunGameModeRecoveryAsync()
    {
        lock (_gameLock)
        {
            if (_gameBusy) return;
            _gameBusy = true;
            _gameRecovery = "Cycling Game Mode. Stay on this input…";
        }
        ThreadPool.QueueUserWorkItem(_ =>
        {
            string note = "Game Mode recovery could not be confirmed.";
            try
            {
                string script = string.Join("\n", new[]
                {
                    "av(){ busctl --system --timeout=2 call org.tizen.tv.avoc /org/tizen/tv/avoc org.tizen.tv.avoc.AvOutputControl \"$@\"; }",
                    "mode(){ av GetGameMode i 0; }",
                    "real(){ av GetRealGameMode i 0; }",
                    "case \"$(mode)\" in 'ii 0 0') old=0;; 'ii 1 0') old=1;; 'ii 2 0') old=2;; *) echo unsupported; exit 1;; esac",
                    "case \"$(real)\" in 'ii 0 0') new=1;; 'ii 1 0') new=0;; *) echo unsupported; exit 1;; esac",
                    "[ \"$old\" != \"$new\" ] || { echo unsupported; exit 1; }",
                    "restore(){ for n in 1 2 3; do av SetGameMode ii 0 \"$old\" >/dev/null; sleep 1; [ \"$(mode)\" = \"ii $old 0\" ] && { echo restored; return; }; done; echo restore-failed; }",
                    "trap restore 0",
                    "[ \"$(av SetGameMode ii 0 \"$new\")\" = 'i 0' ] || exit 1",
                    "sleep 2",
                    "[ \"$(real)\" = \"ii $new 0\" ] && echo changed"
                });
                var psi = new ProcessStartInfo
                {
                    FileName = "/bin/sh",
                    Arguments = "-s",
                    UseShellExecute = false,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true
                };
                using (var p = Process.Start(psi))
                {
                    if (p != null)
                    {
                        p.StandardInput.Write(script);
                        p.StandardInput.Close();
                        p.WaitForExit(20000);
                        string outStr = p.StandardOutput.ReadToEnd().Trim();
                        if (outStr == "unsupported")
                            note = "Game Mode unavailable. Restarted capture.";
                        else if (outStr.EndsWith("restored", StringComparison.Ordinal))
                            note = "Game Mode restored. Capture restarted.";
                    }
                }
                long until = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 8000;
                try { File.WriteAllText(Path.Combine(_dataDir, "picture-recovery-until"), until.ToString(CultureInfo.InvariantCulture)); } catch { }
                _manualStop = false;
                StopWorker();
            }
            catch (Exception ex)
            {
                note = "Game Mode recovery unavailable: " + ex.Message;
            }
            lock (_gameLock)
            {
                _gameRecovery = note;
                _gameBusy = false;
            }
        });
    }

    private static void SaveStripLayoutForIpUnlocked(string ip)
    {
        if (string.IsNullOrEmpty(ip)) return;
        Dictionary<string, object> layouts;
        if (_config.TryGetValue("controllerLayouts", out object existing) && existing is Dictionary<string, object> d)
            layouts = d;
        else
        {
            layouts = new Dictionary<string, object>(StringComparer.Ordinal);
            _config["controllerLayouts"] = layouts;
        }
        var snap = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (string k in _stripKeys)
            if (_config.TryGetValue(k, out object v)) snap[k] = v;
        layouts[ip] = snap;
    }

    private static void RestoreStripLayoutForIpUnlocked(string ip)
    {
        if (string.IsNullOrEmpty(ip)) return;
        if (_config.TryGetValue("controllerLayouts", out object existing) &&
            existing is Dictionary<string, object> layouts &&
            layouts.TryGetValue(ip, out object savedLayout) &&
            savedLayout is Dictionary<string, object> snap)
        {
            foreach (string k in _stripKeys)
            {
                if (snap.TryGetValue(k, out object v) && _fieldMap.TryGetValue(k, out var f) && TryNormalizeValue(f, v, out object norm))
                    _config[k] = norm;
            }
        }
    }

    private static void HandleClient(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 10000;
                client.SendTimeout = 10000;
                using (var stream = client.GetStream())
                {
                    string reqLine = ReadLine(stream);
                    if (string.IsNullOrEmpty(reqLine)) return;
                    string[] parts = reqLine.Trim().Split(' ');
                    if (parts.Length < 2) { SendJson(stream, 400, "{\"error\":\"Bad request\"}"); return; }
                    string method = parts[0].ToUpperInvariant();
                    string[] reqParts = parts[1].Split('?', 2);
                    string rawPath = reqParts[0];
                    string query = reqParts.Length > 1 ? reqParts[1] : "";
                    string path = rawPath.Trim('/');

                    int contentLength = 0;
                    string headerSha256 = "";
                    while (true)
                    {
                        string h = ReadLine(stream);
                        if (string.IsNullOrEmpty(h)) break;
                        int colon = h.IndexOf(':');
                        if (colon <= 0) continue;
                        string hName = h.Substring(0, colon).Trim();
                        string hVal = h.Substring(colon + 1).Trim();
                        if (hName.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                            int.TryParse(hVal, out contentLength);
                        else if (hName.Equals("X-SHA256", StringComparison.OrdinalIgnoreCase))
                            headerSha256 = hVal;
                    }

                    if (method == "GET" && path == "strip-preview")
                    {
                        HandleSse(stream);
                        return;
                    }

                    if (method == "POST" && path == "update/upload")
                    {
                        if (contentLength <= 0)
                        {
                            SendJson(stream, 400, "{\"error\":\"Empty upload body\"}");
                            return;
                        }
                        if (contentLength > MaxUploadBytes)
                        {
                            SendJson(stream, 413, "{\"error\":\"Upload exceeds 4 MB limit\"}");
                            return;
                        }
                        client.ReceiveTimeout = 30000;
                        byte[] rawBytes = new byte[contentLength];
                        int got = 0;
                        while (got < contentLength)
                        {
                            int n = stream.Read(rawBytes, got, contentLength - got);
                            if (n <= 0) break;
                            got += n;
                        }
                        if (got != contentLength)
                        {
                            SendJson(stream, 400, "{\"error\":\"Incomplete upload received\"}");
                            return;
                        }
                        string err;
                        var snap = StartUploadUpdate(rawBytes, headerSha256, out err);
                        if (err != null)
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = err }));
                        else
                            SendJson(stream, 200, JsonSerializer.Serialize(snap));
                        return;
                    }

                    string body = "";
                    if (method == "POST")
                    {
                        if (contentLength > MaxPostBody) { SendJson(stream, 413, "{\"error\":\"Payload too large\"}"); return; }
                        if (contentLength > 0)
                        {
                            byte[] buf = new byte[contentLength];
                            int got = 0;
                            while (got < contentLength)
                            {
                                int n = stream.Read(buf, got, contentLength - got);
                                if (n <= 0) break;
                                got += n;
                            }
                            body = Encoding.UTF8.GetString(buf, 0, got);
                        }
                    }

                    if (method == "OPTIONS")
                    {
                        WriteAscii(stream, "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, X-SHA256\r\nConnection: close\r\n\r\n");
                        return;
                    }

                    if (method == "GET" && (path == "tv" || ((path == "" || path == "ui" || path == "index.html") && IsTvDashboardQuery(query))))
                    {
                        SendHtml(stream, 200, _tvDashboardHtml);
                        return;
                    }

                    if (method == "GET" && (path == "" || path == "ui" || path == "index.html"))
                    {
                        SendHtml(stream, 200, _panelHtml);
                        return;
                    }

                    if (method == "GET" && path == "health")
                    {
                        bool running;
                        lock (_workerLock) running = IsWorkerAliveUnlocked();
                        string tvIp = ResolveLocalLanIp();
                        string webUrl = !string.IsNullOrEmpty(tvIp) ? ("http://" + tvIp + ":" + _port + "/") : "";
                        var h = new Dictionary<string, object>
                        {
                            ["ok"] = true,
                            ["app"] = "ambilight-tv",
                            ["version"] = AppVersion,
                            ["runtime"] = _inProcessCapture ? "dotnet-tizen-service" : "dotnet-standalone",
                            ["port"] = _port,
                            ["tvIp"] = tvIp,
                            ["webUrl"] = webUrl,
                            ["running"] = running,
                            ["captureState"] = _captureState,
                            ["isRoot"] = _isRoot,
                            ["rootSource"] = _rootSource,
                            ["target"] = GetStringCfg("Wled", ""),
                            ["hdr"] = _hdrActive,
                            ["tvPower"] = _tvPowerOn,
                            ["wledReachable"] = _wledReachable,
                            ["wledName"] = _wledName,
                            ["stdout"] = ReadRateStatus(),
                            ["uptimeSec"] = (long)(DateTime.UtcNow - _startedUtc).TotalSeconds
                        };
                        SendJson(stream, 200, JsonSerializer.Serialize(h));
                        return;
                    }

                    if (method == "GET" && path == "settings")
                    {
                        string valsJson = JsonSerializer.Serialize(GetPublicValuesSnapshot());
                        string payload = "{\"fields\":" + _controlsJson + ",\"values\":" + valsJson + ",\"version\":\"" + AppVersion + "\",\"isRoot\":" + (_isRoot ? "true" : "false") + ",\"rootSource\":" + JsonSerializer.Serialize(_rootSource) + "}";
                        SendJson(stream, 200, payload);
                        return;
                    }

                    if (method == "POST" && path == "settings")
                    {
                        try
                        {
                            string prevWled = GetStringCfg("Wled", "");
                            using (var doc = JsonDocument.Parse(body))
                            {
                                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                                {
                                    SendJson(stream, 400, "{\"error\":\"Invalid settings\"}");
                                    return;
                                }
                                var incoming = new Dictionary<string, object>(StringComparer.Ordinal);
                                foreach (var prop in doc.RootElement.EnumerateObject())
                                {
                                    string k = ToPascalKey(prop.Name);
                                    if (!_fieldMap.TryGetValue(k, out var field)) continue;
                                    object rawVal = ConvertJsonElement(prop.Value);
                                    if (!TryNormalizeValue(field, rawVal, out object norm))
                                    {
                                        SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = "Invalid value for " + k }));
                                        return;
                                    }
                                    incoming[k] = norm;
                                }

                                string nextWled = incoming.TryGetValue("Wled", out object wv) ? (wv?.ToString() ?? "") : prevWled;
                                bool switchedController = nextWled != prevWled;

                                lock (_cfgLock)
                                {
                                    if (switchedController)
                                    {
                                        SaveStripLayoutForIpUnlocked(prevWled);
                                        RestoreStripLayoutForIpUnlocked(nextWled);
                                    }
                                    foreach (var kv in incoming)
                                        _config[kv.Key] = kv.Value;
                                    ClampNonRootConfigUnlocked();
                                    RecalcLedsUnlocked();
                                    if (!string.IsNullOrEmpty(nextWled))
                                        SaveStripLayoutForIpUnlocked(nextWled);
                                    SaveConfigUnlocked();
                                }

                                if (switchedController)
                                {
                                    StopWorker();
                                    lock (_workerLock) _wledTurnedOffByPower = false;
                                    lock (_healthLock) ResetHealthIfChangedUnlocked(nextWled);
                                }
                            }
                            UpdatePreviewFpsFile();
                            string valsJson = JsonSerializer.Serialize(GetPublicValuesSnapshot());
                            SendJson(stream, 200, "{\"values\":" + valsJson + "}");
                        }
                        catch (Exception ex)
                        {
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = ex.Message }));
                        }
                        return;
                    }

                    if (method == "GET" && path == "live")
                    {
                        string target = GetStringCfg("Wled", "");
                        bool syncOn = GetBoolCfg("Sync", true);
                        string gameRec;
                        bool gameBusy;
                        lock (_gameLock) { gameRec = _gameRecovery; gameBusy = _gameBusy; }

                        var live = new Dictionary<string, object>
                        {
                            ["state"] = _captureState,
                            ["stdout"] = ReadRateStatus(),
                            ["gameRecovery"] = gameRec,
                            ["gameBusy"] = gameBusy,
                            ["tvHdr"] = _tvHdrKnown ? (object)_hdrActive : null,
                            ["mqtt"] = null,
                            ["health"] = BuildHealthSnapshot(target),
                            ["controls"] = new Dictionary<string, object> { ["Sync"] = syncOn },
                            ["isRoot"] = _isRoot,
                            ["rootSource"] = _rootSource,
                            ["port"] = _port,
                            ["version"] = AppVersion
                        };
                        SendJson(stream, 200, JsonSerializer.Serialize(live));
                        return;
                    }

                    if (method == "GET" && path == "preview")
                    {
                        SendJson(stream, 200, JsonSerializer.Serialize(ReadPreviewSnapshot()));
                        return;
                    }

                    if (method == "GET" && path == "screen-frame")
                    {
                        HandleScreenFrame(stream);
                        return;
                    }

                    if (method == "GET" && path == "interruptions")
                    {
                        SendJson(stream, 200, JsonSerializer.Serialize(new Dictionary<string, object> { ["events"] = ReadInterruptions() }));
                        return;
                    }

                    if (method == "POST" && path == "discover")
                    {
                        var devices = DiscoverWled(2500);
                        SendJson(stream, 200, JsonSerializer.Serialize(new Dictionary<string, object> { ["devices"] = devices }));
                        return;
                    }

                    if (method == "POST" && path == "wled-probe")
                    {
                        try
                        {
                            string addr = null;
                            using (var doc = JsonDocument.Parse(body))
                            {
                                if (doc.RootElement.TryGetProperty("address", out var a)) addr = a.GetString();
                            }
                            if (!Tuning.IsPrivateTarget(addr))
                            {
                                SendJson(stream, 400, "{\"error\":\"Enter a private IPv4 address for WLED\"}");
                                return;
                            }
                            var info = ProbeWled(addr);
                            SendJson(stream, 200, JsonSerializer.Serialize(info));
                        }
                        catch (Exception ex)
                        {
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = ex.Message }));
                        }
                        return;
                    }

                    if (method == "POST" && path == "capture-action")
                    {
                        string action = "";
                        try
                        {
                            using (var doc = JsonDocument.Parse(body))
                                if (doc.RootElement.TryGetProperty("action", out var a)) action = a.GetString() ?? "";
                        }
                        catch { }

                        if (action == "stop")
                        {
                            _manualStop = true;
                            StopWorker();
                            _captureState = "stopped";
                            SendJson(stream, 200, "{\"ok\":true,\"state\":\"stopped\"}");
                            return;
                        }
                        if (action == "start" || action == "restart")
                        {
                            if (action == "restart")
                            {
                                long until = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 8000;
                                try { File.WriteAllText(Path.Combine(_dataDir, "picture-recovery-until"), until.ToString(CultureInfo.InvariantCulture)); } catch { }
                            }
                            _manualStop = false;
                            StopWorker();
                            _captureState = "starting";
                            SendJson(stream, 200, "{\"ok\":true,\"state\":\"starting\"}");
                            return;
                        }
                        if (action == "restore")
                        {
                            bool busy;
                            lock (_gameLock) busy = _gameBusy;
                            if (busy)
                            {
                                SendJson(stream, 400, "{\"error\":\"Recovery already in progress\"}");
                                return;
                            }
                            RunGameModeRecoveryAsync();
                            SendJson(stream, 200, "{\"ok\":true,\"state\":\"recovering\"}");
                            return;
                        }
                        SendJson(stream, 400, "{\"error\":\"Unknown capture action\"}");
                        return;
                    }

                    if (method == "POST" && path == "calibrate")
                    {
                        try
                        {
                            using (var doc = JsonDocument.Parse(body))
                            {
                                var r = doc.RootElement;
                                if (!r.TryGetProperty("step", out var stepEl) || !stepEl.TryGetInt32(out int step))
                                {
                                    SendJson(stream, 400, "{\"error\":\"Invalid calibration\"}");
                                    return;
                                }
                                string calPath = Path.Combine(_runtimeDir, "calibration");
                                if (step == 0)
                                {
                                    if (File.Exists(calPath)) File.Delete(calPath);
                                    SendJson(stream, 200, "{\"ok\":true}");
                                    return;
                                }
                                var vals = new List<int>();
                                if (step == 9 || step == 10)
                                {
                                    vals.AddRange(new[] { 100, 100, 100, 100, 100 });
                                }
                                else if (r.TryGetProperty("values", out var vArr) && vArr.ValueKind == JsonValueKind.Array)
                                {
                                    foreach (var item in vArr.EnumerateArray())
                                        if (item.TryGetInt32(out int n)) vals.Add(n);
                                }
                                if (r.TryGetProperty("layout", out var lArr) && lArr.ValueKind == JsonValueKind.Array)
                                {
                                    foreach (var item in lArr.EnumerateArray())
                                        if (item.TryGetInt32(out int n)) vals.Add(n);
                                }
                                long expiry = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + (step >= 9 ? 60000 : 15000);
                                var partsList = new List<string> { expiry.ToString(CultureInfo.InvariantCulture), step.ToString(CultureInfo.InvariantCulture) };
                                foreach (int n in vals) partsList.Add(n.ToString(CultureInfo.InvariantCulture));
                                File.WriteAllText(calPath, string.Join(" ", partsList), Encoding.UTF8);

                                bool wantRef = r.TryGetProperty("reference", out var refEl) && refEl.ValueKind == JsonValueKind.True;
                                if (step >= 9 && wantRef)
                                {
                                    bool refOk = false;
                                    try
                                    {
                                        string dotnet = File.Exists("/usr/bin/dotnet") ? "/usr/bin/dotnet" : "dotnet";
                                        var psi = new ProcessStartInfo
                                        {
                                            FileName = "/usr/bin/env",
                                            Arguments = string.Format("XDG_RUNTIME_DIR=/run/user/5001 WAYLAND_DISPLAY=wayland-0 {0} \"{1}\" --reference \"{2}\"",
                                                dotnet, _selfDll, calPath),
                                            UseShellExecute = false,
                                            CreateNoWindow = true
                                        };
                                        Process.Start(psi);
                                        refOk = true;
                                    }
                                    catch { }
                                    SendJson(stream, 200, JsonSerializer.Serialize(new Dictionary<string, object> { ["ok"] = true, ["reference"] = refOk }));
                                    return;
                                }
                                SendJson(stream, 200, "{\"ok\":true}");
                                return;
                            }
                        }
                        catch (Exception ex)
                        {
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = ex.Message }));
                            return;
                        }
                    }

                    if (method == "GET" && path == "update/status")
                    {
                        SendJson(stream, 200, JsonSerializer.Serialize(GetUpdateStatusSnapshot()));
                        return;
                    }

                    if (method == "POST" && path == "update/config")
                    {
                        try
                        {
                            using (var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body))
                            {
                                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                                {
                                    SendJson(stream, 400, "{\"error\":\"Invalid update config\"}");
                                    return;
                                }
                                string nextToken = null;
                                bool hasTokenField = false;
                                bool clearToken = false;

                                if (doc.RootElement.TryGetProperty("repo", out _))
                                {
                                    SendJson(stream, 400, "{\"error\":\"The update repository is fixed.\"}");
                                    return;
                                }
                                if (doc.RootElement.TryGetProperty("clearToken", out var ctEl) && ctEl.ValueKind == JsonValueKind.True)
                                    clearToken = true;
                                if (doc.RootElement.TryGetProperty("token", out var tEl) && tEl.ValueKind == JsonValueKind.String)
                                {
                                    hasTokenField = true;
                                    nextToken = (tEl.GetString() ?? "").Trim();
                                }

                                lock (_updateLock)
                                {
                                    if (_updateBusy)
                                    {
                                        SendJson(stream, 409, "{\"error\":\"Updater busy. Try again shortly.\"}");
                                        return;
                                    }
                                    lock (_cfgLock)
                                    {
                                        if (clearToken)
                                            _config.Remove("UpdateToken");
                                        else if (hasTokenField && !string.IsNullOrEmpty(nextToken))
                                            _config["UpdateToken"] = nextToken;
                                        SaveConfigUnlocked();
                                    }
                                }
                            }
                            SendJson(stream, 200, JsonSerializer.Serialize(GetUpdateStatusSnapshot()));
                        }
                        catch (Exception ex)
                        {
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = ex.Message }));
                        }
                        return;
                    }

                    if (method == "POST" && path == "update/check")
                    {
                        var snap = CheckForUpdate();
                        SendJson(stream, 200, JsonSerializer.Serialize(snap));
                        return;
                    }

                    if (method == "POST" && path == "update/apply")
                    {
                        string err;
                        var snap = StartApplyUpdate(out err);
                        if (err != null)
                            SendJson(stream, 400, JsonSerializer.Serialize(new Dictionary<string, string> { ["error"] = err }));
                        else
                            SendJson(stream, 200, JsonSerializer.Serialize(snap));
                        return;
                    }

                    SendJson(stream, 404, "{\"error\":\"Not found\"}");
                }
            }
            catch { }
        }
    }

    private static void HandleSse(NetworkStream stream)
    {
        WriteAscii(stream,
            "HTTP/1.1 200 OK\r\n" +
            "Content-Type: text/event-stream\r\n" +
            "Cache-Control: no-store, no-transform\r\n" +
            "Connection: keep-alive\r\n" +
            "X-Accel-Buffering: no\r\n\r\n" +
            ": connected\n\n");
        stream.Flush();

        lock (_sseLock) _sseClients++;
        UpdatePreviewFpsFile();

        try
        {
            string lastPayload = "";
            var keepalive = Stopwatch.StartNew();
            while (true)
            {
                string payload = JsonSerializer.Serialize(ReadPreviewSnapshot());
                if (payload != lastPayload)
                {
                    byte[] msg = Encoding.UTF8.GetBytes("data: " + payload + "\n\n");
                    stream.Write(msg, 0, msg.Length);
                    stream.Flush();
                    lastPayload = payload;
                    keepalive.Restart();
                }
                else if (keepalive.ElapsedMilliseconds >= 4500)
                {
                    WriteAscii(stream, ": keepalive\n\n");
                    stream.Flush();
                    keepalive.Restart();
                }
                int hz = Math.Max(1, Math.Min(60, GetIntCfg("SendHz", 60)));
                Thread.Sleep(Math.Max(16, 1000 / hz));
            }
        }
        catch { }
        finally
        {
            lock (_sseLock) _sseClients = Math.Max(0, _sseClients - 1);
            UpdatePreviewFpsFile();
        }
    }

    private static string ReadLine(Stream s)
    {
        var sb = new StringBuilder();
        while (true)
        {
            int b = s.ReadByte();
            if (b == -1) return sb.Length > 0 ? sb.ToString() : null;
            if (b == '\n') break;
            if (b != '\r') sb.Append((char)b);
        }
        return sb.ToString();
    }

    private static void WriteAscii(Stream s, string text)
    {
        byte[] b = Encoding.ASCII.GetBytes(text);
        s.Write(b, 0, b.Length);
    }

    private static void SendHtml(Stream s, int code, string body)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(body);
        WriteAscii(s, string.Format(
            "HTTP/1.1 {0} OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {1}\r\nConnection: close\r\n\r\n",
            code, bytes.Length));
        s.Write(bytes, 0, bytes.Length);
        s.Flush();
    }

    private static bool IsTvDashboardQuery(string query)
    {
        if (string.IsNullOrEmpty(query)) return false;
        bool isTv = false;
        bool isFull = false;
        foreach (string part in query.Split('&'))
        {
            if (string.Equals(part, "tv=1", StringComparison.OrdinalIgnoreCase)) isTv = true;
            else if (string.Equals(part, "full=1", StringComparison.OrdinalIgnoreCase)) isFull = true;
        }
        return isTv && !isFull;
    }

    private static string ResolveLocalLanIp()
    {
        try
        {
            using (var sock = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp))
            {
                sock.Connect("192.0.2.1", 65530);
                if (sock.LocalEndPoint is IPEndPoint ep && ep.Address != null && !IPAddress.IsLoopback(ep.Address))
                    return ep.Address.ToString();
            }
        }
        catch { }
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ua.Address))
                        return ua.Address.ToString();
                }
            }
        }
        catch { }
        return "";
    }

    private static void SendJson(Stream s, int code, string body)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(body);
        WriteAscii(s, string.Format(
            "HTTP/1.1 {0} {1}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nContent-Length: {2}\r\nConnection: close\r\n\r\n",
            code, code == 200 ? "OK" : "Error", bytes.Length));
        s.Write(bytes, 0, bytes.Length);
        s.Flush();
    }

    private static void SendBytes(Stream s, int code, string contentType, byte[] bytes)
    {
        WriteAscii(s, string.Format(
            "HTTP/1.1 {0} {1}\r\nContent-Type: {2}\r\nCache-Control: no-store\r\nContent-Length: {3}\r\nConnection: close\r\n\r\n",
            code, code == 200 ? "OK" : "Error", contentType, bytes.Length));
        s.Write(bytes, 0, bytes.Length);
        s.Flush();
    }

    private static void HandleScreenFrame(Stream stream)
    {
        try
        {
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            long prev = Interlocked.Read(ref _lastScreenTouchMs);
            if (nowMs - prev >= 1000 && Interlocked.CompareExchange(ref _lastScreenTouchMs, nowMs, prev) == prev)
            {
                try { File.WriteAllText(Path.Combine(_runtimeDir, "screen-preview"), nowMs.ToString(CultureInfo.InvariantCulture)); } catch { }
            }
            string framePath = Path.Combine(_runtimeDir, "screen.rgb");
            var fi = new FileInfo(framePath);
            if (fi.Exists && fi.Length >= 4 && (DateTime.UtcNow - fi.LastWriteTimeUtc).TotalSeconds <= 2.5)
            {
                byte[] data = File.ReadAllBytes(framePath);
                if (data.Length >= 4)
                {
                    SendBytes(stream, 200, "application/octet-stream", data);
                    return;
                }
            }
        }
        catch { }
        WriteAscii(stream, "HTTP/1.1 204 No Content\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
        stream.Flush();
    }

    private static int CompareVersions(string a, string b)
    {
        int[] pa = ParseVersionParts(a);
        int[] pb = ParseVersionParts(b);
        int len = Math.Max(pa.Length, pb.Length);
        for (int i = 0; i < len; i++)
        {
            int va = i < pa.Length ? pa[i] : 0;
            int vb = i < pb.Length ? pb[i] : 0;
            if (va != vb) return va.CompareTo(vb);
        }
        return 0;
    }

    private static int[] ParseVersionParts(string ver)
    {
        if (string.IsNullOrWhiteSpace(ver)) return new[] { 0 };
        string s = ver.Trim();
        if (s.StartsWith("v", StringComparison.OrdinalIgnoreCase)) s = s.Substring(1);
        int dash = s.IndexOf('-');
        if (dash >= 0) s = s.Substring(0, dash);
        int plus = s.IndexOf('+');
        if (plus >= 0) s = s.Substring(0, plus);
        string[] segs = s.Split('.');
        var nums = new List<int>(segs.Length);
        foreach (string seg in segs)
        {
            if (int.TryParse(seg, NumberStyles.Integer, CultureInfo.InvariantCulture, out int n))
                nums.Add(n);
            else
                nums.Add(0);
        }
        return nums.Count > 0 ? nums.ToArray() : new[] { 0 };
    }

    private static Dictionary<string, object> GetUpdateStatusSnapshot()
    {
        bool hasToken = !string.IsNullOrWhiteSpace(GetStringCfg("UpdateToken", ""));
        lock (_updateLock)
        {
            return new Dictionary<string, object>
            {
                ["repo"] = UpdateRepository,
                ["hasToken"] = hasToken,
                ["currentVersion"] = AppVersion,
                ["state"] = _updateState,
                ["message"] = _updateMessage,
                ["error"] = _updateError,
                ["latestVersion"] = _updateLatestVersion,
                ["releaseName"] = _updateReleaseName,
                ["releaseNotes"] = _updateReleaseNotes,
                ["releaseUrl"] = _updateReleaseUrl,
                ["publishedAt"] = _updatePublishedAt,
                ["assetName"] = _updateAssetName,
                ["assetSize"] = _updateAssetSize,
                ["updateAvailable"] = _updateAvailable,
                ["checkedAt"] = _updateCheckedAt > 0 ? (object)_updateCheckedAt : null,
                ["busy"] = _updateBusy
            };
        }
    }

    private static HttpRequestMessage CreateGitHubRequest(HttpMethod method, string url, string accept, string token)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.UserAgent.Add(new ProductInfoHeaderValue("AmbilightTV", AppVersion));
        if (!string.IsNullOrEmpty(accept))
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(accept));
        if (!string.IsNullOrWhiteSpace(token))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Trim());
        return req;
    }

    // Desktop and TV releases share a repository but have independent version streams.
    internal static JsonElement SelectTvRelease(JsonElement releases)
    {
        JsonElement best = default;
        string version = null;
        foreach (var release in releases.EnumerateArray())
        {
            if (!release.TryGetProperty("tag_name", out var tag) || tag.ValueKind != JsonValueKind.String ||
                (release.TryGetProperty("draft", out var draft) && draft.ValueKind == JsonValueKind.True) ||
                (release.TryGetProperty("prerelease", out var preview) && preview.ValueKind == JsonValueKind.True)) continue;
            var match = Regex.Match(tag.GetString(), @"^tizen-v([0-9]+[.][0-9]+[.][0-9]+)$");
            if (!match.Success) continue;
            string candidate = match.Groups[1].Value;
            if (version == null || CompareVersions(candidate, version) > 0)
            {
                version = candidate;
                best = release;
            }
        }
        return best;
    }

    private static Dictionary<string, object> CheckForUpdate()
    {
        string token;
        lock (_updateLock)
        {
            if (_updateBusy) return GetUpdateStatusSnapshot();
            token = GetStringCfg("UpdateToken", "").Trim();
            _updateBusy = true;
            _updateState = "checking";
            _updateError = "";
            _updateMessage = "Checking GitHub Releases…";
        }

        try
        {
            string apiUrl = "https://api.github.com/repos/" + UpdateRepository + "/releases?per_page=100";
            using (var req = CreateGitHubRequest(HttpMethod.Get, apiUrl, "application/vnd.github+json", token))
            using (var resp = _updateHttp.SendAsync(req).GetAwaiter().GetResult())
            {
                string body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                if (!resp.IsSuccessStatusCode)
                {
                    string detail = "GitHub API returned HTTP " + (int)resp.StatusCode;
                    if ((int)resp.StatusCode == 404)
                        detail = "No releases have been published yet.";
                    else if ((int)resp.StatusCode == 401 || (int)resp.StatusCode == 403)
                        detail = "GitHub API access denied (HTTP " + (int)resp.StatusCode + "). Check token or rate limit.";
                    throw new InvalidOperationException(detail);
                }

                using (var doc = JsonDocument.Parse(body))
                {
                    var root = SelectTvRelease(doc.RootElement);
                    if (root.ValueKind == JsonValueKind.Undefined)
                    {
                        lock (_updateLock)
                        {
                            _updateBusy = _updateAvailable = false;
                            _updateState = "up-to-date";
                            _updateMessage = "No Tizen releases have been published yet.";
                            _updateLatestVersion = _updateReleaseName = _updateReleaseNotes = _updateReleaseUrl = "";
                            _updateAssetName = _updatePublishedAt = _updateAssetApiUrl = _updateAssetBrowserUrl = "";
                            _updateShaApiUrl = _updateShaBrowserUrl = "";
                            _updateAssetSize = 0;
                            _updateCheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        }
                        return GetUpdateStatusSnapshot();
                    }
                    string tag = root.GetProperty("tag_name").GetString();
                    string cleanVer = tag.Substring("tizen-v".Length);
                    string name = root.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? tag) : tag;
                    string notes = root.TryGetProperty("body", out var bEl) ? (bEl.GetString() ?? "") : "";
                    if (notes.Length > 4000) notes = notes.Substring(0, 4000) + "…";
                    string htmlUrl = root.TryGetProperty("html_url", out var uEl) ? (uEl.GetString() ?? "") : "";
                    string pubAt = root.TryGetProperty("published_at", out var pEl) ? (pEl.GetString() ?? "") : "";

                    string dllName = "";
                    long dllSize = 0;
                    string dllApiUrl = "";
                    string dllBrowserUrl = "";
                    string shaApiUrl = "";
                    string shaBrowserUrl = "";

                    if (root.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var a in assets.EnumerateArray())
                        {
                            string aname = a.TryGetProperty("name", out var anEl) ? (anEl.GetString() ?? "") : "";
                            string aurl = a.TryGetProperty("url", out var auEl) ? (auEl.GetString() ?? "") : "";
                            string burl = a.TryGetProperty("browser_download_url", out var abEl) ? (abEl.GetString() ?? "") : "";
                            long asize = a.TryGetProperty("size", out var asEl) && asEl.TryGetInt64(out long sz) ? sz : 0;
                            if (string.Equals(aname, "AmbilightTV.dll", StringComparison.OrdinalIgnoreCase))
                            {
                                dllName = aname;
                                dllSize = asize;
                                dllApiUrl = aurl;
                                dllBrowserUrl = burl;
                            }
                            else if (string.Equals(aname, "AmbilightTV.dll.sha256", StringComparison.OrdinalIgnoreCase))
                            {
                                shaApiUrl = aurl;
                                shaBrowserUrl = burl;
                            }
                        }
                    }

                    bool hasAsset = !string.IsNullOrEmpty(dllApiUrl) || !string.IsNullOrEmpty(dllBrowserUrl);
                    bool newer = !string.IsNullOrEmpty(cleanVer) && CompareVersions(cleanVer, AppVersion) > 0;

                    lock (_updateLock)
                    {
                        _updateLatestVersion = cleanVer;
                        _updateReleaseName = name;
                        _updateReleaseNotes = notes;
                        _updateReleaseUrl = htmlUrl;
                        _updatePublishedAt = pubAt;
                        _updateAssetName = dllName;
                        _updateAssetSize = dllSize;
                        _updateAssetApiUrl = dllApiUrl;
                        _updateAssetBrowserUrl = dllBrowserUrl;
                        _updateShaApiUrl = shaApiUrl;
                        _updateShaBrowserUrl = shaBrowserUrl;
                        _updateCheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        _updateAvailable = newer && hasAsset;
                        _updateBusy = false;
                        if (!hasAsset)
                        {
                            _updateState = "error";
                            _updateError = "Release " + tag + " does not contain an AmbilightTV.dll asset.";
                            _updateMessage = "";
                        }
                        else if (newer)
                        {
                            _updateState = "available";
                            _updateError = "";
                            _updateMessage = "Update v" + cleanVer + " is available.";
                        }
                        else
                        {
                            _updateState = "up-to-date";
                            _updateError = "";
                            _updateMessage = "Running the latest version (v" + AppVersion + ").";
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            lock (_updateLock)
            {
                _updateBusy = false;
                _updateState = "error";
                _updateError = ex.Message;
                _updateMessage = "";
                _updateCheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
        }
        return GetUpdateStatusSnapshot();
    }

    private static Dictionary<string, object> StartApplyUpdate(out string error)
    {
        error = null;
        if (_inProcessCapture)
        {
            error = "Updates are disabled for the Tizen service package. Install an updated TPK.";
            return null;
        }
        if (string.IsNullOrEmpty(_selfDll) || !File.Exists(_selfDll))
        {
            error = "Cannot determine installed AmbilightTV.dll path.";
            return null;
        }

        string dllApiUrl, dllBrowserUrl, shaApiUrl, shaBrowserUrl, targetVer;
        lock (_updateLock)
        {
            if (_updateBusy)
            {
                error = "An update operation is already in progress.";
                return null;
            }
            if (string.IsNullOrEmpty(_updateAssetApiUrl) && string.IsNullOrEmpty(_updateAssetBrowserUrl))
            {
                error = "Check for updates first before installing.";
                return null;
            }
            dllApiUrl = _updateAssetApiUrl;
            dllBrowserUrl = _updateAssetBrowserUrl;
            shaApiUrl = _updateShaApiUrl;
            shaBrowserUrl = _updateShaBrowserUrl;
            targetVer = _updateLatestVersion;
            _updateBusy = true;
            _updateState = "downloading";
            _updateError = "";
            _updateMessage = "Downloading AmbilightTV.dll" + (string.IsNullOrEmpty(targetVer) ? "…" : " (v" + targetVer + ")…");
        }

        string token = GetStringCfg("UpdateToken", "").Trim();
        ThreadPool.QueueUserWorkItem(_ => ApplyUpdateWorker(dllApiUrl, dllBrowserUrl, shaApiUrl, shaBrowserUrl, token, targetVer));
        return GetUpdateStatusSnapshot();
    }

    private static byte[] DownloadGitHubAsset(string apiUrl, string browserUrl, string token)
    {
        bool useApi = !string.IsNullOrWhiteSpace(token) && !string.IsNullOrEmpty(apiUrl);
        string url = useApi ? apiUrl : (!string.IsNullOrEmpty(browserUrl) ? browserUrl : apiUrl);
        string accept = useApi ? "application/octet-stream" : "*/*";
        using (var req = CreateGitHubRequest(HttpMethod.Get, url, accept, useApi ? token : null))
        using (var resp = _updateHttp.SendAsync(req).GetAwaiter().GetResult())
        {
            if (!resp.IsSuccessStatusCode)
                throw new InvalidOperationException("Asset download failed (HTTP " + (int)resp.StatusCode + ").");
            return resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
        }
    }

    private static Dictionary<string, object> StartUploadUpdate(byte[] dllBytes, string expectedSha, out string error)
    {
        error = null;
        if (_inProcessCapture)
        {
            error = "DLL uploads are disabled for the Tizen service package. Install an updated TPK.";
            return null;
        }
        if (string.IsNullOrEmpty(_selfDll) || !File.Exists(_selfDll))
        {
            error = "Cannot determine installed AmbilightTV.dll path.";
            return null;
        }
        if (dllBytes == null || dllBytes.Length < 65536 || dllBytes[0] != (byte)'M' || dllBytes[1] != (byte)'Z')
        {
            error = "Uploaded file is not a valid AmbilightTV.dll assembly.";
            return null;
        }
        string cleanSha = null;
        if (!string.IsNullOrWhiteSpace(expectedSha))
        {
            var m = Regex.Match(expectedSha.Trim(), @"^([0-9a-fA-F]{64})$");
            if (!m.Success)
            {
                error = "Invalid X-SHA256 header format.";
                return null;
            }
            cleanSha = m.Groups[1].Value.ToLowerInvariant();
        }
        lock (_updateLock)
        {
            if (_updateBusy)
            {
                error = "An update operation is already in progress.";
                return null;
            }
            _updateBusy = true;
            _updateState = "verifying";
            _updateError = "";
            _updateMessage = "Verifying uploaded AmbilightTV.dll…";
        }
        ThreadPool.QueueUserWorkItem(_ => VerifyAndInstallDll(dllBytes, cleanSha, "uploaded build"));
        return GetUpdateStatusSnapshot();
    }

    private static void ApplyUpdateWorker(string dllApiUrl, string dllBrowserUrl, string shaApiUrl, string shaBrowserUrl, string token, string targetVer)
    {
        try
        {
            byte[] dllBytes = DownloadGitHubAsset(dllApiUrl, dllBrowserUrl, token);
            string expectedSha = null;
            if (!string.IsNullOrEmpty(shaApiUrl) || !string.IsNullOrEmpty(shaBrowserUrl))
            {
                byte[] shaBytes = DownloadGitHubAsset(shaApiUrl, shaBrowserUrl, token);
                string shaText = Encoding.UTF8.GetString(shaBytes).Trim();
                var m = Regex.Match(shaText, @"\b([0-9a-fA-F]{64})\b");
                if (!m.Success)
                    throw new InvalidOperationException("Invalid AmbilightTV.dll.sha256 format.");
                expectedSha = m.Groups[1].Value.ToLowerInvariant();
            }
            VerifyAndInstallDll(dllBytes, expectedSha, string.IsNullOrEmpty(targetVer) ? "latest release" : "v" + targetVer);
        }
        catch (Exception ex)
        {
            lock (_updateLock)
            {
                _updateBusy = false;
                _updateState = "error";
                _updateError = ex.Message;
                _updateMessage = "";
            }
        }
    }

    private static void VerifyAndInstallDll(byte[] dllBytes, string expectedSha, string targetLabel)
    {
        string selfDir = Path.GetDirectoryName(_selfDll) ?? ".";
        string stageDir = Path.Combine(selfDir, ".update-stage");
        string newPath = Path.Combine(stageDir, Path.GetFileName(_selfDll));
        string bakPath = _selfDll + ".bak";
        string runtimeCfg = Path.Combine(selfDir, "AmbilightTV.runtimeconfig.json");
        string depsFile = Path.Combine(selfDir, "AmbilightTV.deps.json");
        try
        {
            if (dllBytes == null || dllBytes.Length < 65536 || dllBytes[0] != (byte)'M' || dllBytes[1] != (byte)'Z')
                throw new InvalidOperationException("File is not a valid AmbilightTV.dll assembly.");

            lock (_updateLock)
            {
                _updateState = "verifying";
                _updateMessage = "Verifying checksum and self-test…";
            }

            if (!string.IsNullOrEmpty(expectedSha))
            {
                using (var sha = SHA256.Create())
                {
                    byte[] hash = sha.ComputeHash(dllBytes);
                    var sb = new StringBuilder(64);
                    foreach (byte b in hash) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
                    string actualSha = sb.ToString();
                    if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("SHA-256 checksum mismatch.");
                }
            }

            Directory.CreateDirectory(stageDir);
            if (File.Exists(runtimeCfg)) File.Copy(runtimeCfg, Path.Combine(stageDir, "AmbilightTV.runtimeconfig.json"), true);
            if (File.Exists(depsFile)) File.Copy(depsFile, Path.Combine(stageDir, "AmbilightTV.deps.json"), true);
            File.WriteAllBytes(newPath, dllBytes);

            string dotnet = File.Exists("/usr/bin/dotnet") ? "/usr/bin/dotnet" : "dotnet";
            var psi = new ProcessStartInfo
            {
                FileName = dotnet,
                Arguments = string.Format("\"{0}\" --check-output", newPath),
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            using (var p = Process.Start(psi))
            {
                if (p == null || !p.WaitForExit(20000) || p.ExitCode != 0)
                {
                    string errOut = p != null ? p.StandardError.ReadToEnd().Trim() : "";
                    throw new InvalidOperationException("Self-test failed for new DLL" + (string.IsNullOrEmpty(errOut) ? "." : ": " + errOut));
                }
            }

            lock (_updateLock)
            {
                _updateState = "installing";
                _updateMessage = "Installing update…";
            }

            try { File.Copy(_selfDll, bakPath, true); } catch { }
            File.Move(newPath, _selfDll, true);
            try { Directory.Delete(stageDir, true); } catch { }

            lock (_updateLock)
            {
                _updateState = "restarting";
                _updateMessage = "Installed " + targetLabel + ". Restarting service…";
                _updateAvailable = false;
            }

            Console.WriteLine("Ambilight TV updated ({0}); exiting with code 42 for service restart.", targetLabel);
            Thread.Sleep(600);
            StopWorker();
            Environment.Exit(42);
        }
        catch (Exception ex)
        {
            try { if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true); } catch { }
            lock (_updateLock)
            {
                _updateBusy = false;
                _updateState = "error";
                _updateError = ex.Message;
                _updateMessage = "";
            }
        }
    }
}
