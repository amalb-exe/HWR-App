using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("HWR App Updater")]
[assembly: AssemblyProduct("HWR App")]
[assembly: AssemblyDescription("Direktes Update für die HWR App ohne Setup-Datei")]
[assembly: AssemblyCompany("unimanager")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace HwrAppUpdater
{
    internal static class Program
    {
        private const int ATTACH_PARENT_PROCESS = -1;

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AttachConsole(int dwProcessId);

        [STAThread]
        private static int Main(string[] args)
        {
            UpdaterOptions options;
            string parseError;
            if (!UpdaterOptions.TryParse(args, out options, out parseError))
            {
                TryAttachConsole();
                Console.Error.WriteLine(parseError);
                PrintUsage();
                return 1;
            }

            if (options.Help)
            {
                TryAttachConsole();
                PrintUsage();
                return 0;
            }

            if (options.CheckOnly || options.Silent)
            {
                TryAttachConsole();
                return RunHeadless(options);
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var form = new UpdaterForm(options))
            {
                Application.Run(form);
                return form.ExitCode;
            }
        }

        private static void TryAttachConsole()
        {
            try
            {
                AttachConsole(ATTACH_PARENT_PROCESS);
            }
            catch
            {
                // Ignore when launched without a parent console.
            }
        }

        private static void PrintUsage()
        {
            Console.WriteLine("HWR App Updater - Direktes Update ohne Setup-Datei");
            Console.WriteLine();
            Console.WriteLine("Verwendung: HWR-App-Updater.exe [Optionen]");
            Console.WriteLine("  --target <Pfad>   Pfad zu hwr-app.exe oder Zielordner");
            Console.WriteLine("  --repo <o/r>      GitHub-Repository (Standard: philipptiendatnguyen/HWR-App)");
            Console.WriteLine("  --check           Nur prüfen (Exit 0 = aktuell, 10 = Update verfügbar, 1 = Fehler)");
            Console.WriteLine("  --silent          Ohne Fenster aktualisieren (Exit 0 = Erfolg, 1 = Fehler)");
            Console.WriteLine("  --auto            Mit Fenster öffnen und Update automatisch starten");
            Console.WriteLine("  --force           Auch bei gleicher oder neuerer lokaler Version installieren");
            Console.WriteLine("  --no-launch       HWR App nach dem Update nicht starten");
            Console.WriteLine("  --help, -h        Diese Hilfe anzeigen");
        }

        private static int RunHeadless(UpdaterOptions options)
        {
            try
            {
                string targetExe = UpdaterCore.ResolveTargetPath(options.TargetPath);
                string installed = UpdaterCore.GetInstalledVersion(targetExe);

                Console.WriteLine(string.Format("Ziel: {0}", targetExe));
                Console.WriteLine(string.Format("Installiert: {0}", installed ?? "Nicht installiert"));

                ReleaseInfo release = UpdaterCore.FetchLatestReleaseAsync(options.Repo, CancellationToken.None).GetAwaiter().GetResult();
                Console.WriteLine(string.Format("Neueste Version: {0}", release.Version));

                bool updateAvailable = string.IsNullOrEmpty(installed) || UpdaterCore.CompareVersions(release.Version, installed) > 0;
                if (options.CheckOnly)
                {
                    if (updateAvailable)
                    {
                        Console.WriteLine(string.Format("Update verfügbar: {0} -> {1}", installed ?? "Keine", release.Version));
                        return 10;
                    }
                    Console.WriteLine("Die HWR App ist auf dem neuesten Stand.");
                    return 0;
                }

                if (!updateAvailable && !options.Force)
                {
                    Console.WriteLine("Die HWR App ist bereits auf dem neuesten Stand.");
                    return 0;
                }

                Console.WriteLine(string.Format("Lade {0} ...", release.Asset.Name));
                int lastPercent = -1;
                var progress = new Progress<DownloadProgress>(delegate(DownloadProgress p)
                {
                    if (p.TotalBytes > 0)
                    {
                        int pct = (int)((p.BytesReceived * 100L) / p.TotalBytes);
                        if (pct >= lastPercent + 10 || pct == 100)
                        {
                            lastPercent = pct;
                            Console.WriteLine(string.Format("  {0}% ({1})", pct, UpdaterCore.FormatBytes(p.BytesReceived)));
                        }
                    }
                });

                var status = new Progress<string>(delegate(string msg)
                {
                    Console.WriteLine(msg);
                });

                UpdaterCore.DownloadAndInstallAsync(options.Repo, release, targetExe, progress, status, CancellationToken.None).GetAwaiter().GetResult();
                Console.WriteLine(string.Format("Erfolgreich auf Version {0} aktualisiert.", release.Version));

                if (!options.NoLaunch)
                {
                    UpdaterCore.LaunchTarget(targetExe);
                }

                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(string.Format("Fehler: {0}", ex.Message));
                return 1;
            }
        }
    }

    internal sealed class UpdaterOptions
    {
        public string TargetPath { get; private set; }
        public string Repo { get; private set; }
        public bool CheckOnly { get; private set; }
        public bool Silent { get; private set; }
        public bool Auto { get; private set; }
        public bool Force { get; private set; }
        public bool NoLaunch { get; private set; }
        public bool Help { get; private set; }

        private UpdaterOptions()
        {
            Repo = UpdaterCore.DefaultRepo;
        }

        public static bool TryParse(string[] args, out UpdaterOptions options, out string error)
        {
            options = new UpdaterOptions();
            error = null;

            if (args == null)
            {
                return true;
            }

            for (int i = 0; i < args.Length; i++)
            {
                string arg = (args[i] ?? string.Empty).Trim();
                if (arg.Length == 0)
                {
                    continue;
                }

                if (arg == "--help" || arg == "-h" || arg == "/?")
                {
                    options.Help = true;
                }
                else if (arg == "--check")
                {
                    options.CheckOnly = true;
                }
                else if (arg == "--silent")
                {
                    options.Silent = true;
                }
                else if (arg == "--auto")
                {
                    options.Auto = true;
                }
                else if (arg == "--force")
                {
                    options.Force = true;
                }
                else if (arg == "--no-launch")
                {
                    options.NoLaunch = true;
                }
                else if (arg == "--target")
                {
                    if (i + 1 >= args.Length)
                    {
                        error = "Fehlender Pfad nach --target.";
                        return false;
                    }
                    options.TargetPath = args[++i];
                }
                else if (arg.StartsWith("--target=", StringComparison.OrdinalIgnoreCase))
                {
                    options.TargetPath = arg.Substring("--target=".Length);
                }
                else if (arg == "--repo")
                {
                    if (i + 1 >= args.Length)
                    {
                        error = "Fehlender Wert nach --repo.";
                        return false;
                    }
                    options.Repo = args[++i];
                }
                else if (arg.StartsWith("--repo=", StringComparison.OrdinalIgnoreCase))
                {
                    options.Repo = arg.Substring("--repo=".Length);
                }
                else
                {
                    error = string.Format("Unbekannte Option: {0}", arg);
                    return false;
                }
            }

            if (!Regex.IsMatch(options.Repo ?? string.Empty, @"^[^/\s]+/[^/\s]+$"))
            {
                error = "Ungültiges Repository-Format. Erwartet: <owner>/<repo>.";
                return false;
            }

            return true;
        }
    }

    internal sealed class ReleaseAsset
    {
        public string Name { get; set; }
        public string DownloadUrl { get; set; }
        public long Size { get; set; }
        public string Digest { get; set; }
    }

    internal sealed class ReleaseInfo
    {
        public string TagName { get; set; }
        public string Version { get; set; }
        public string HtmlUrl { get; set; }
        public string Notes { get; set; }
        public DateTime? PublishedAt { get; set; }
        public ReleaseAsset Asset { get; set; }
        public bool FromFallback { get; set; }
    }

    internal sealed class DownloadProgress
    {
        public long BytesReceived { get; set; }
        public long TotalBytes { get; set; }
        public double BytesPerSecond { get; set; }
    }

    internal static class UpdaterCore
    {
        public const string DefaultRepo = "philipptiendatnguyen/HWR-App";
        private const string UninstallSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\HWR App";
        private const string Wow64UninstallSubKey = @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\HWR App";
        private const long MinUpdateBytes = 512L * 1024L;
        private const long MaxUpdateBytes = 300L * 1024L * 1024L;
        private const int MaxRedirects = 8;
        private const string UserAgentValue = "HWR-App-Updater/1.0";

        private static readonly Regex PortableAssetRegex = new Regex(@"portable.*\.exe$", RegexOptions.IgnoreCase);

        static UpdaterCore()
        {
            ConfigureTls();
        }

        private static void ConfigureTls()
        {
            try
            {
                // TLS 1.2 (3072) | TLS 1.3 (12288) on supported Windows versions.
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072 | (SecurityProtocolType)12288;
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
                }
                catch
                {
                    // Keep system default if explicitly unavailable.
                }
            }
        }

        public static string ResolveTargetPath(string explicitTarget)
        {
            if (!string.IsNullOrWhiteSpace(explicitTarget))
            {
                string cleaned = Environment.ExpandEnvironmentVariables(explicitTarget.Trim().Trim('"'));
                bool endsWithSeparator = cleaned.EndsWith("\\") || cleaned.EndsWith("/");
                string full = Path.GetFullPath(cleaned);
                if (Directory.Exists(full) || endsWithSeparator)
                {
                    return Path.Combine(full, "hwr-app.exe");
                }
                return full;
            }

            string selfExe = GetCurrentExecutablePath();
            string selfDir = Path.GetDirectoryName(selfExe);
            if (!string.IsNullOrEmpty(selfDir) && Directory.Exists(selfDir))
            {
                string localMain = Path.Combine(selfDir, "hwr-app.exe");
                if (File.Exists(localMain))
                {
                    return localMain;
                }

                try
                {
                    string[] portables = Directory.GetFiles(selfDir, "HWR-App*portable*.exe");
                    for (int i = 0; i < portables.Length; i++)
                    {
                        string candidate = Path.GetFullPath(portables[i]);
                        if (!string.Equals(candidate, selfExe, StringComparison.OrdinalIgnoreCase))
                        {
                            return candidate;
                        }
                    }
                }
                catch
                {
                    // Ignore directory enumeration issues and fall through.
                }
            }

            string registryTarget = FindRegistryTargetPath();
            if (!string.IsNullOrEmpty(registryTarget))
            {
                return registryTarget;
            }

            return GetDefaultInstallExePath();
        }

        public static string GetDefaultInstallDir()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HWR App");
        }

        public static string GetDefaultInstallExePath()
        {
            return Path.Combine(GetDefaultInstallDir(), "hwr-app.exe");
        }

        private static string GetCurrentExecutablePath()
        {
            try
            {
                return Path.GetFullPath(Application.ExecutablePath);
            }
            catch
            {
                try
                {
                    return Path.GetFullPath(Process.GetCurrentProcess().MainModule.FileName);
                }
                catch
                {
                    return Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                }
            }
        }

        private static string FindRegistryTargetPath()
        {
            string fallback = null;
            RegistryKey[] roots = new RegistryKey[]
            {
                OpenSubKeySafe(RegistryHive.CurrentUser, RegistryView.Default, UninstallSubKey),
                OpenSubKeySafe(RegistryHive.LocalMachine, RegistryView.Registry64, UninstallSubKey),
                OpenSubKeySafe(RegistryHive.LocalMachine, RegistryView.Registry32, UninstallSubKey),
                OpenSubKeySafe(RegistryHive.LocalMachine, RegistryView.Default, Wow64UninstallSubKey)
            };

            for (int i = 0; i < roots.Length; i++)
            {
                RegistryKey key = roots[i];
                if (key == null)
                {
                    continue;
                }

                using (key)
                {
                    string locRaw = key.GetValue("InstallLocation") as string;
                    if (string.IsNullOrWhiteSpace(locRaw))
                    {
                        continue;
                    }
                    string loc = locRaw.Trim().Trim('"');
                    if (loc.Length == 0)
                    {
                        continue;
                    }

                    string mainBinRaw = key.GetValue("MainBinaryName") as string;
                    string mainBin = string.IsNullOrWhiteSpace(mainBinRaw) ? "hwr-app.exe" : mainBinRaw.Trim().Trim('"');
                    string candidate = Path.Combine(loc, mainBin);
                    if (File.Exists(candidate))
                    {
                        return candidate;
                    }
                    if (fallback == null && Directory.Exists(loc))
                    {
                        fallback = candidate;
                    }
                }
            }

            return fallback;
        }

        private static RegistryKey OpenSubKeySafe(RegistryHive hive, RegistryView view, string subKey)
        {
            try
            {
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, view))
                {
                    return baseKey.OpenSubKey(subKey, false);
                }
            }
            catch
            {
                return null;
            }
        }

        public static string GetInstalledVersion(string targetExe)
        {
            if (string.IsNullOrWhiteSpace(targetExe) || !File.Exists(targetExe))
            {
                return null;
            }

            try
            {
                FileVersionInfo info = FileVersionInfo.GetVersionInfo(targetExe);
                string normalized = NormalizeVersionString(info.FileVersion);
                if (string.IsNullOrEmpty(normalized))
                {
                    normalized = NormalizeVersionString(info.ProductVersion);
                }
                if (string.IsNullOrEmpty(normalized) && (info.FileMajorPart > 0 || info.FileMinorPart > 0 || info.FileBuildPart > 0))
                {
                    normalized = string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}", info.FileMajorPart, info.FileMinorPart, info.FileBuildPart);
                }
                if (!string.IsNullOrEmpty(normalized))
                {
                    return normalized;
                }
            }
            catch
            {
                // Fall back to registry version if FileVersionInfo cannot be read.
            }

            return GetRegistryVersionForPath(targetExe);
        }

        private static string GetRegistryVersionForPath(string targetExe)
        {
            try
            {
                string targetDir = NormalizeDir(Path.GetDirectoryName(targetExe));
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UninstallSubKey, false))
                {
                    if (key == null)
                    {
                        return null;
                    }
                    string loc = key.GetValue("InstallLocation") as string;
                    if (string.IsNullOrWhiteSpace(loc))
                    {
                        return null;
                    }
                    if (!string.Equals(NormalizeDir(loc.Trim().Trim('"')), targetDir, StringComparison.OrdinalIgnoreCase))
                    {
                        return null;
                    }
                    return NormalizeVersionString(key.GetValue("DisplayVersion") as string);
                }
            }
            catch
            {
                return null;
            }
        }

        private static string NormalizeVersionString(string raw)
        {
            int[] parts;
            if (!TryParseVersion(raw, out parts))
            {
                return null;
            }
            return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}", parts[0], parts[1], parts[2]);
        }

        public static bool TryParseVersion(string raw, out int[] parts)
        {
            parts = new int[3];
            if (string.IsNullOrWhiteSpace(raw))
            {
                return false;
            }

            string clean = raw.Trim();
            if (clean.StartsWith("v", StringComparison.OrdinalIgnoreCase))
            {
                clean = clean.Substring(1);
            }

            string[] tokens = clean.Split(new char[] { '.', '+', '-', ',', ' ' }, StringSplitOptions.RemoveEmptyEntries);
            bool anyParsed = false;
            for (int i = 0; i < 3 && i < tokens.Length; i++)
            {
                int val;
                if (int.TryParse(tokens[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out val))
                {
                    parts[i] = val;
                    anyParsed = true;
                }
            }
            return anyParsed;
        }

        public static int CompareVersions(string a, string b)
        {
            int[] pa;
            int[] pb;
            bool okA = TryParseVersion(a, out pa);
            bool okB = TryParseVersion(b, out pb);
            if (!okA && !okB) return 0;
            if (!okA) return -1;
            if (!okB) return 1;

            for (int i = 0; i < 3; i++)
            {
                if (pa[i] != pb[i])
                {
                    return pa[i] > pb[i] ? 1 : -1;
                }
            }
            return 0;
        }

        public static async Task<ReleaseInfo> FetchLatestReleaseAsync(string repo, CancellationToken ct)
        {
            string apiUrl = string.Format("https://api.github.com/repos/{0}/releases/latest", repo);
            using (var handler = new HttpClientHandler())
            {
                handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                using (var client = new HttpClient(handler))
                {
                    client.Timeout = TimeSpan.FromSeconds(30);
                    using (var req = new HttpRequestMessage(HttpMethod.Get, apiUrl))
                    {
                        req.Headers.UserAgent.ParseAdd(UserAgentValue);
                        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));

                        using (HttpResponseMessage res = await client.SendAsync(req, ct).ConfigureAwait(false))
                        {
                            if (res.StatusCode == HttpStatusCode.Forbidden || (int)res.StatusCode == 429)
                            {
                                return await FetchLatestReleaseViaRedirectFallbackAsync(repo, ct).ConfigureAwait(false);
                            }

                            if (!res.IsSuccessStatusCode)
                            {
                                throw new HttpRequestException(string.Format("GitHub API antwortete mit HTTP {0} ({1}).", (int)res.StatusCode, res.ReasonPhrase));
                            }

                            string json = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                            return ParseReleaseJson(repo, json);
                        }
                    }
                }
            }
        }

        private static ReleaseInfo ParseReleaseJson(string repo, string json)
        {
            var serializer = new JavaScriptSerializer();
            var root = serializer.DeserializeObject(json) as Dictionary<string, object>;
            if (root == null)
            {
                throw new InvalidDataException("Ungültige Antwort von GitHub Releases.");
            }

            string tag = GetString(root, "tag_name");
            if (string.IsNullOrWhiteSpace(tag))
            {
                throw new InvalidDataException("Release enthält kein tag_name.");
            }

            string version = NormalizeVersionString(tag) ?? tag.Trim().TrimStart('v', 'V');
            string htmlUrl = GetString(root, "html_url") ?? string.Format("https://github.com/{0}/releases/latest", repo);
            string body = GetString(root, "body") ?? string.Empty;
            DateTime? publishedAt = ParseUtcDate(GetString(root, "published_at"));

            ReleaseAsset picked = null;
            object assetsObj;
            if (root.TryGetValue("assets", out assetsObj) && assetsObj is IEnumerable)
            {
                foreach (object item in (IEnumerable)assetsObj)
                {
                    var dict = item as Dictionary<string, object>;
                    if (dict == null)
                    {
                        continue;
                    }
                    string name = GetString(dict, "name");
                    string url = GetString(dict, "browser_download_url");
                    if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(url))
                    {
                        continue;
                    }
                    if (!PortableAssetRegex.IsMatch(name))
                    {
                        continue;
                    }

                    long size = 0;
                    object sizeObj;
                    if (dict.TryGetValue("size", out sizeObj) && sizeObj != null)
                    {
                        try
                        {
                            size = Convert.ToInt64(sizeObj, CultureInfo.InvariantCulture);
                        }
                        catch
                        {
                            size = 0;
                        }
                    }

                    picked = new ReleaseAsset
                    {
                        Name = name,
                        DownloadUrl = url,
                        Size = size,
                        Digest = GetString(dict, "digest")
                    };
                    break;
                }
            }

            if (picked == null)
            {
                throw new InvalidDataException(string.Format("Im Release {0} wurde keine portable Windows-EXE gefunden.", tag));
            }

            if (!IsAllowedReleaseDownloadUrl(picked.DownloadUrl, repo))
            {
                throw new InvalidDataException("Die Download-URL verweist nicht auf ein gültiges GitHub-Release dieses Repositories.");
            }

            return new ReleaseInfo
            {
                TagName = tag,
                Version = version,
                HtmlUrl = htmlUrl,
                Notes = body,
                PublishedAt = publishedAt,
                Asset = picked,
                FromFallback = false
            };
        }

        private static async Task<ReleaseInfo> FetchLatestReleaseViaRedirectFallbackAsync(string repo, CancellationToken ct)
        {
            string latestPage = string.Format("https://github.com/{0}/releases/latest", repo);
            using (var handler = new HttpClientHandler())
            {
                handler.AllowAutoRedirect = false;
                handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                using (var client = new HttpClient(handler))
                {
                    client.Timeout = TimeSpan.FromSeconds(30);
                    string locationUrl = null;

                    using (var req = new HttpRequestMessage(HttpMethod.Get, latestPage))
                    {
                        req.Headers.UserAgent.ParseAdd(UserAgentValue);
                        using (HttpResponseMessage res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false))
                        {
                            int code = (int)res.StatusCode;
                            if (code >= 300 && code < 400 && res.Headers.Location != null)
                            {
                                Uri resolved = res.Headers.Location.IsAbsoluteUri
                                    ? res.Headers.Location
                                    : new Uri(new Uri("https://github.com/"), res.Headers.Location);
                                locationUrl = resolved.AbsoluteUri;
                            }
                        }
                    }

                    if (string.IsNullOrEmpty(locationUrl))
                    {
                        throw new HttpRequestException("GitHub API-Limit erreicht und Weiterleitung auf das neueste Release fehlgeschlagen.");
                    }

                    int idx = locationUrl.IndexOf("/releases/tag/", StringComparison.OrdinalIgnoreCase);
                    if (idx < 0)
                    {
                        throw new InvalidDataException("Unerwartete Release-Weiterleitungsadresse von GitHub.");
                    }

                    string tag = locationUrl.Substring(idx + "/releases/tag/".Length).Trim('/');
                    int qIdx = tag.IndexOf('?');
                    if (qIdx >= 0) tag = tag.Substring(0, qIdx);

                    string version = NormalizeVersionString(tag) ?? tag.TrimStart('v', 'V');
                    string assetName = string.Format("HWR-App_{0}_x64_portable.exe", version);
                    string downloadUrl = string.Format("https://github.com/{0}/releases/download/{1}/{2}", repo, tag, assetName);

                    if (!IsAllowedReleaseDownloadUrl(downloadUrl, repo))
                    {
                        throw new InvalidDataException("Ungültige Release-Download-URL im Fallback.");
                    }

                    long headSize = 0;
                    using (HttpResponseMessage headRes = await SendWithSafeRedirectsAsync(client, HttpMethod.Head, downloadUrl, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false))
                    {
                        if (!headRes.IsSuccessStatusCode)
                        {
                            throw new HttpRequestException(string.Format("Release-Datei {0} konnte nicht geprüft werden (HTTP {1}).", assetName, (int)headRes.StatusCode));
                        }
                        if (headRes.Content != null && headRes.Content.Headers.ContentLength.HasValue)
                        {
                            headSize = headRes.Content.Headers.ContentLength.Value;
                        }
                    }

                    return new ReleaseInfo
                    {
                        TagName = tag,
                        Version = version,
                        HtmlUrl = locationUrl,
                        Notes = "Hinweis: GitHub API-Limit erreicht – Versionshinweise konnten nicht geladen werden. Das Update funktioniert trotzdem normal.",
                        PublishedAt = null,
                        FromFallback = true,
                        Asset = new ReleaseAsset
                        {
                            Name = assetName,
                            DownloadUrl = downloadUrl,
                            Size = headSize,
                            Digest = null
                        }
                    };
                }
            }
        }

        private static bool IsAllowedReleaseDownloadUrl(string url, string repo)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return false;
            }
            if (url.Contains("..") || url.Contains("?"))
            {
                return false;
            }
            string expectedPrefix = string.Format("https://github.com/{0}/releases/download/", repo);
            return url.StartsWith(expectedPrefix, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAllowedRedirectUri(Uri uri)
        {
            if (uri == null || !string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            string host = (uri.Host ?? string.Empty).ToLowerInvariant();
            return host == "github.com" || host.EndsWith(".githubusercontent.com");
        }

        private static async Task<HttpResponseMessage> SendWithSafeRedirectsAsync(
            HttpClient client,
            HttpMethod method,
            string initialUrl,
            HttpCompletionOption completionOption,
            CancellationToken ct)
        {
            Uri currentUri = new Uri(initialUrl, UriKind.Absolute);
            for (int hop = 0; hop <= MaxRedirects; hop++)
            {
                if (!IsAllowedRedirectUri(currentUri))
                {
                    throw new InvalidOperationException(string.Format("Weiterleitung zu nicht vertrauenswürdigem Host blockiert: {0}", currentUri.Host));
                }

                HttpResponseMessage response;
                using (var req = new HttpRequestMessage(method, currentUri))
                {
                    req.Headers.UserAgent.ParseAdd(UserAgentValue);
                    response = await client.SendAsync(req, completionOption, ct).ConfigureAwait(false);
                }

                int code = (int)response.StatusCode;
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)
                {
                    Uri location = response.Headers.Location;
                    response.Dispose();
                    if (location == null)
                    {
                        throw new HttpRequestException("Weiterleitung ohne Zieladresse erhalten.");
                    }
                    currentUri = location.IsAbsoluteUri ? location : new Uri(currentUri, location);
                    continue;
                }

                return response;
            }

            throw new HttpRequestException("Zu viele Weiterleitungen beim Herunterladen der Update-Datei.");
        }

        public static async Task DownloadAndInstallAsync(
            string repo,
            ReleaseInfo release,
            string targetExe,
            IProgress<DownloadProgress> progress,
            IProgress<string> status,
            CancellationToken ct)
        {
            if (release == null || release.Asset == null)
            {
                throw new ArgumentNullException("release");
            }
            if (!IsAllowedReleaseDownloadUrl(release.Asset.DownloadUrl, repo))
            {
                throw new InvalidOperationException("Nur Release-Dateien der HWR App von GitHub sind erlaubt.");
            }

            string fullTarget = Path.GetFullPath(targetExe);
            string targetDir = Path.GetDirectoryName(fullTarget);
            if (string.IsNullOrEmpty(targetDir))
            {
                throw new InvalidOperationException("Ungültiger Zielpfad.");
            }

            bool existedBefore = File.Exists(fullTarget);
            Directory.CreateDirectory(targetDir);

            string tempFile = fullTarget + ".download.tmp";
            string backupFile = fullTarget + ".old";
            long finalSize = 0;

            try
            {
                if (File.Exists(tempFile))
                {
                    File.Delete(tempFile);
                }

                if (status != null)
                {
                    status.Report(string.Format("Lade {0} herunter …", release.Asset.Name));
                }

                string computedSha256;
                using (var handler = new HttpClientHandler())
                {
                    handler.AllowAutoRedirect = false;
                    handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                    using (var client = new HttpClient(handler))
                    {
                        client.Timeout = TimeSpan.FromMinutes(15);
                        using (HttpResponseMessage res = await SendWithSafeRedirectsAsync(
                            client,
                            HttpMethod.Get,
                            release.Asset.DownloadUrl,
                            HttpCompletionOption.ResponseHeadersRead,
                            ct).ConfigureAwait(false))
                        {
                            if (!res.IsSuccessStatusCode)
                            {
                                throw new HttpRequestException(string.Format("Download fehlgeschlagen (HTTP {0}).", (int)res.StatusCode));
                            }

                            long totalBytes = release.Asset.Size;
                            if (res.Content != null && res.Content.Headers.ContentLength.HasValue && res.Content.Headers.ContentLength.Value > 0)
                            {
                                totalBytes = res.Content.Headers.ContentLength.Value;
                            }
                            if (totalBytes > MaxUpdateBytes)
                            {
                                throw new InvalidDataException("Die Update-Datei ist unerwartet groß (> 300 MB).");
                            }

                            using (Stream netStream = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
                            using (var fs = new FileStream(tempFile, FileMode.Create, FileAccess.Write, FileShare.None, 65536, useAsync: true))
                            using (SHA256 sha = SHA256.Create())
                            {
                                byte[] buffer = new byte[65536];
                                long totalRead = 0;
                                Stopwatch sw = Stopwatch.StartNew();
                                long lastReportMs = 0;

                                while (true)
                                {
                                    ct.ThrowIfCancellationRequested();
                                    int read = await netStream.ReadAsync(buffer, 0, buffer.Length, ct).ConfigureAwait(false);
                                    if (read <= 0)
                                    {
                                        break;
                                    }

                                    totalRead += read;
                                    if (totalRead > MaxUpdateBytes)
                                    {
                                        throw new InvalidDataException("Die Update-Datei überschreitet die maximale Größe von 300 MB.");
                                    }

                                    sha.TransformBlock(buffer, 0, read, null, 0);
                                    await fs.WriteAsync(buffer, 0, read, ct).ConfigureAwait(false);

                                    long elapsedMs = sw.ElapsedMilliseconds;
                                    if (progress != null && (elapsedMs - lastReportMs >= 60 || (totalBytes > 0 && totalRead == totalBytes)))
                                    {
                                        lastReportMs = elapsedMs;
                                        double speed = elapsedMs > 150 ? (totalRead * 1000.0) / elapsedMs : 0;
                                        progress.Report(new DownloadProgress
                                        {
                                            BytesReceived = totalRead,
                                            TotalBytes = totalBytes,
                                            BytesPerSecond = speed
                                        });
                                    }
                                }

                                sha.TransformFinalBlock(new byte[0], 0, 0);
                                await fs.FlushAsync(ct).ConfigureAwait(false);
                                finalSize = totalRead;
                                computedSha256 = BitConverter.ToString(sha.Hash).Replace("-", string.Empty).ToLowerInvariant();
                            }
                        }
                    }
                }

                if (progress != null)
                {
                    progress.Report(new DownloadProgress
                    {
                        BytesReceived = finalSize,
                        TotalBytes = finalSize,
                        BytesPerSecond = 0
                    });
                }

                if (status != null)
                {
                    status.Report("Prüfe heruntergeladene Datei …");
                }

                if (finalSize < MinUpdateBytes || finalSize > MaxUpdateBytes)
                {
                    throw new InvalidDataException(string.Format("Unerwartete Dateigröße ({0}).", FormatBytes(finalSize)));
                }
                if (release.Asset.Size > 0 && finalSize != release.Asset.Size)
                {
                    throw new InvalidDataException(string.Format("Dateigröße stimmt nicht überein (erwartet {0}, erhalten {1}).", FormatBytes(release.Asset.Size), FormatBytes(finalSize)));
                }
                if (!HasPeMagicBytes(tempFile))
                {
                    throw new InvalidDataException("Die heruntergeladene Datei ist keine gültige Windows-Anwendung (.exe).");
                }
                if (!string.IsNullOrWhiteSpace(release.Asset.Digest) &&
                    release.Asset.Digest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
                {
                    string expectedHash = release.Asset.Digest.Substring(7).Trim().ToLowerInvariant();
                    if (!string.Equals(computedSha256, expectedHash, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidDataException("SHA-256-Prüfsumme der heruntergeladenen Datei stimmt nicht überein.");
                    }
                }

                // Point of no cancellation: closing running app and swapping binary atomically.
                if (status != null)
                {
                    status.Report("Beende laufende HWR App …");
                }
                StopRunningInstances(fullTarget);

                if (status != null)
                {
                    status.Report("Ersetze Anwendung …");
                }
                ReplaceBinaryWithRollback(tempFile, fullTarget, backupFile);

                UpdateUninstallMetadata(targetDir, release.Version, finalSize);

                if (!existedBefore && string.Equals(NormalizeDir(targetDir), NormalizeDir(GetDefaultInstallDir()), StringComparison.OrdinalIgnoreCase))
                {
                    TryCreateStartMenuShortcut(fullTarget);
                }
            }
            finally
            {
                TryDeleteFile(tempFile);
            }
        }

        private static bool HasPeMagicBytes(string path)
        {
            byte[] header = new byte[2];
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                int read = fs.Read(header, 0, 2);
                return read == 2 && header[0] == 0x4D && header[1] == 0x5A;
            }
        }

        private static void StopRunningInstances(string fullTarget)
        {
            int selfPid = Process.GetCurrentProcess().Id;
            Process[] all = Process.GetProcesses();
            for (int i = 0; i < all.Length; i++)
            {
                Process proc = all[i];
                try
                {
                    if (proc.Id == selfPid)
                    {
                        continue;
                    }

                    string procPath = null;
                    try
                    {
                        if (proc.MainModule != null)
                        {
                            procPath = Path.GetFullPath(proc.MainModule.FileName);
                        }
                    }
                    catch
                    {
                        procPath = null;
                    }

                    if (string.IsNullOrEmpty(procPath) || !string.Equals(procPath, fullTarget, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    try
                    {
                        if (proc.CloseMainWindow())
                        {
                            proc.WaitForExit(4000);
                        }
                    }
                    catch
                    {
                        // Ignore CloseMainWindow failure and fall back to Kill.
                    }

                    if (!proc.HasExited)
                    {
                        proc.Kill();
                        proc.WaitForExit(5000);
                    }
                }
                catch
                {
                    // Ignore processes that already exited or cannot be inspected.
                }
                finally
                {
                    proc.Dispose();
                }
            }
        }

        private static void ReplaceBinaryWithRollback(string tempFile, string fullTarget, string backupFile)
        {
            const int maxAttempts = 5;
            Exception lastError = null;

            for (int attempt = 1; attempt <= maxAttempts; attempt++)
            {
                bool movedOld = false;
                try
                {
                    TryDeleteFile(backupFile);
                    if (File.Exists(fullTarget))
                    {
                        File.Move(fullTarget, backupFile);
                        movedOld = true;
                    }

                    File.Move(tempFile, fullTarget);
                    TryDeleteFile(backupFile);
                    return;
                }
                catch (Exception ex)
                {
                    lastError = ex;
                    if (movedOld)
                    {
                        try
                        {
                            if (!File.Exists(fullTarget) && File.Exists(backupFile))
                            {
                                File.Move(backupFile, fullTarget);
                            }
                        }
                        catch
                        {
                            // Keep backup file intact if rollback move fails.
                        }
                    }

                    if (attempt < maxAttempts && (ex is IOException || ex is UnauthorizedAccessException))
                    {
                        Thread.Sleep(300);
                        continue;
                    }
                    break;
                }
            }

            throw new IOException(
                string.Format("Die Datei '{0}' konnte nicht ersetzt werden. Bitte stelle sicher, dass die HWR App geschlossen ist. ({1})",
                    fullTarget,
                    lastError != null ? lastError.Message : "Unbekannter Fehler"),
                lastError);
        }

        private static void TryDeleteFile(string path)
        {
            try
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // Best-effort cleanup.
            }
        }

        private static void UpdateUninstallMetadata(string targetDir, string newVersion, long sizeBytes)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UninstallSubKey, true))
                {
                    if (key == null)
                    {
                        return;
                    }

                    string loc = key.GetValue("InstallLocation") as string;
                    if (string.IsNullOrWhiteSpace(loc))
                    {
                        return;
                    }

                    if (!string.Equals(NormalizeDir(loc.Trim().Trim('"')), NormalizeDir(targetDir), StringComparison.OrdinalIgnoreCase))
                    {
                        return;
                    }

                    key.SetValue("DisplayVersion", newVersion, RegistryValueKind.String);
                    int sizeKb = (int)Math.Max(1L, Math.Min(int.MaxValue, sizeBytes / 1024L));
                    key.SetValue("EstimatedSize", sizeKb, RegistryValueKind.DWord);
                }
            }
            catch
            {
                // Registry metadata update is optional.
            }
        }

        private static void TryCreateStartMenuShortcut(string targetExe)
        {
            try
            {
                string programsDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs");
                if (!Directory.Exists(programsDir))
                {
                    return;
                }
                string shortcutPath = Path.Combine(programsDir, "HWR App.lnk");
                if (File.Exists(shortcutPath))
                {
                    return;
                }

                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null)
                {
                    return;
                }
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { Path.GetDirectoryName(targetExe) });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "HWR App – Studienorganizer für die HWR Berlin (FB2)" });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            catch
            {
                // Best-effort shortcut creation.
            }
        }

        public static void LaunchTarget(string targetExe)
        {
            if (string.IsNullOrWhiteSpace(targetExe) || !File.Exists(targetExe))
            {
                return;
            }

            var psi = new ProcessStartInfo
            {
                FileName = targetExe,
                WorkingDirectory = Path.GetDirectoryName(targetExe),
                UseShellExecute = true
            };
            Process.Start(psi);
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 1024L)
            {
                return string.Format(CultureInfo.InvariantCulture, "{0} B", bytes);
            }
            double kb = bytes / 1024.0;
            if (kb < 1024.0)
            {
                return string.Format(CultureInfo.GetCultureInfo("de-DE"), "{0:F0} KB", kb);
            }
            double mb = kb / 1024.0;
            return string.Format(CultureInfo.GetCultureInfo("de-DE"), "{0:F1} MB", mb);
        }

        private static string NormalizeDir(string dir)
        {
            if (string.IsNullOrWhiteSpace(dir))
            {
                return string.Empty;
            }
            return Path.GetFullPath(dir.Trim()).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return val as string ?? val.ToString();
            }
            return null;
        }

        private static DateTime? ParseUtcDate(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return null;
            }
            DateTime dt;
            if (DateTime.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out dt))
            {
                return dt.ToLocalTime();
            }
            return null;
        }
    }

    internal sealed class UiTheme
    {
        public bool IsDark { get; private set; }
        public Color Bg { get; private set; }
        public Color Card { get; private set; }
        public Color Raised { get; private set; }
        public Color RaisedHover { get; private set; }
        public Color Border { get; private set; }
        public Color TextPrimary { get; private set; }
        public Color TextSecondary { get; private set; }
        public Color TextMuted { get; private set; }
        public Color AccentBg { get; private set; }
        public Color AccentHover { get; private set; }
        public Color AccentPress { get; private set; }
        public Color AccentText { get; private set; }
        public Color AccentInk { get; private set; }
        public Color DisabledBg { get; private set; }
        public Color DisabledText { get; private set; }
        public Color Success { get; private set; }
        public Color Error { get; private set; }
        public Color Track { get; private set; }
        public Color FocusRing { get; private set; }

        public static UiTheme Detect()
        {
            bool dark = false;
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", false))
                {
                    if (key != null)
                    {
                        object val = key.GetValue("AppsUseLightTheme");
                        if (val is int && (int)val == 0)
                        {
                            dark = true;
                        }
                    }
                }
            }
            catch
            {
                dark = false;
            }

            return dark ? CreateDark() : CreateLight();
        }

        private static UiTheme CreateLight()
        {
            return new UiTheme
            {
                IsDark = false,
                Bg = Color.FromArgb(247, 246, 243),
                Card = Color.FromArgb(255, 255, 255),
                Raised = Color.FromArgb(239, 237, 232),
                RaisedHover = Color.FromArgb(230, 227, 220),
                Border = Color.FromArgb(228, 225, 218),
                TextPrimary = Color.FromArgb(23, 22, 20),
                TextSecondary = Color.FromArgb(87, 83, 78),
                TextMuted = Color.FromArgb(120, 113, 108),
                AccentBg = Color.FromArgb(29, 78, 216),
                AccentHover = Color.FromArgb(30, 64, 175),
                AccentPress = Color.FromArgb(30, 58, 138),
                AccentText = Color.White,
                AccentInk = Color.FromArgb(29, 78, 216),
                DisabledBg = Color.FromArgb(214, 211, 205),
                DisabledText = Color.FromArgb(138, 132, 124),
                Success = Color.FromArgb(21, 128, 61),
                Error = Color.FromArgb(185, 28, 28),
                Track = Color.FromArgb(231, 229, 224),
                FocusRing = Color.FromArgb(29, 78, 216)
            };
        }

        private static UiTheme CreateDark()
        {
            return new UiTheme
            {
                IsDark = true,
                Bg = Color.FromArgb(20, 20, 19),
                Card = Color.FromArgb(28, 27, 26),
                Raised = Color.FromArgb(38, 37, 35),
                RaisedHover = Color.FromArgb(48, 46, 43),
                Border = Color.FromArgb(46, 44, 41),
                TextPrimary = Color.FromArgb(239, 236, 230),
                TextSecondary = Color.FromArgb(168, 162, 158),
                TextMuted = Color.FromArgb(126, 120, 114),
                AccentBg = Color.FromArgb(239, 236, 230),
                AccentHover = Color.FromArgb(255, 255, 255),
                AccentPress = Color.FromArgb(214, 211, 205),
                AccentText = Color.FromArgb(20, 20, 19),
                AccentInk = Color.FromArgb(96, 165, 250),
                DisabledBg = Color.FromArgb(42, 41, 39),
                DisabledText = Color.FromArgb(107, 102, 96),
                Success = Color.FromArgb(76, 195, 138),
                Error = Color.FromArgb(229, 72, 77),
                Track = Color.FromArgb(43, 42, 39),
                FocusRing = Color.FromArgb(96, 165, 250)
            };
        }
    }

    internal static class UiDraw
    {
        public static GraphicsPath CreateRoundedRect(RectangleF bounds, float radius)
        {
            var path = new GraphicsPath();
            if (radius <= 0.5f || bounds.Width <= 1f || bounds.Height <= 1f)
            {
                path.AddRectangle(bounds);
                return path;
            }

            float d = Math.Min(radius * 2f, Math.Min(bounds.Width, bounds.Height));
            path.AddArc(bounds.X, bounds.Y, d, d, 180f, 90f);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270f, 90f);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0f, 90f);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90f, 90f);
            path.CloseFigure();
            return path;
        }
    }

    internal sealed class RoundedPanel : Panel
    {
        public int CornerRadius { get; set; }
        public Color SurfaceColor { get; set; }
        public Color BorderColor { get; set; }

        public RoundedPanel()
        {
            CornerRadius = 12;
            SurfaceColor = Color.White;
            BorderColor = Color.LightGray;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            DoubleBuffered = true;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Color parentBg = Parent != null ? Parent.BackColor : BackColor;
            using (var clearBrush = new SolidBrush(parentBg))
            {
                e.Graphics.FillRectangle(clearBrush, ClientRectangle);
            }

            var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
            using (GraphicsPath path = UiDraw.CreateRoundedRect(rect, CornerRadius))
            using (var fill = new SolidBrush(SurfaceColor))
            using (var pen = new Pen(BorderColor, 1f))
            {
                e.Graphics.FillPath(fill, path);
                e.Graphics.DrawPath(pen, path);
            }
        }
    }

    internal enum RoundedButtonKind
    {
        Primary,
        Secondary,
        Quiet
    }

    internal sealed class RoundedButton : Control
    {
        private readonly UiTheme _theme;
        private readonly RoundedButtonKind _kind;
        private bool _hovered;
        private bool _pressed;

        public int CornerRadius { get; set; }

        public RoundedButton(UiTheme theme, RoundedButtonKind kind)
        {
            _theme = theme;
            _kind = kind;
            CornerRadius = kind == RoundedButtonKind.Quiet ? 6 : 8;
            Cursor = Cursors.Hand;
            TabStop = true;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable | ControlStyles.StandardClick, true);
            DoubleBuffered = true;
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            _hovered = true;
            Invalidate();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            _hovered = false;
            _pressed = false;
            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left && Enabled)
            {
                Focus();
                _pressed = true;
                Invalidate();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (_pressed)
            {
                _pressed = false;
                Invalidate();
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (Enabled && (e.KeyCode == Keys.Space || e.KeyCode == Keys.Enter))
            {
                OnClick(EventArgs.Empty);
                e.Handled = true;
            }
        }

        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            Cursor = Enabled ? Cursors.Hand : Cursors.Default;
            if (!Enabled)
            {
                _hovered = false;
                _pressed = false;
            }
            Invalidate();
        }

        protected override void OnGotFocus(EventArgs e)
        {
            base.OnGotFocus(e);
            Invalidate();
        }

        protected override void OnLostFocus(EventArgs e)
        {
            base.OnLostFocus(e);
            Invalidate();
        }

        protected override void OnTextChanged(EventArgs e)
        {
            base.OnTextChanged(e);
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Color parentBg = Parent != null ? Parent.BackColor : _theme.Bg;
            using (var clearBrush = new SolidBrush(parentBg))
            {
                e.Graphics.FillRectangle(clearBrush, ClientRectangle);
            }

            Color fill;
            Color text;
            Color border = Color.Empty;

            if (!Enabled)
            {
                fill = _kind == RoundedButtonKind.Quiet ? parentBg : _theme.DisabledBg;
                text = _theme.DisabledText;
                if (_kind != RoundedButtonKind.Primary)
                {
                    border = _theme.Border;
                }
            }
            else if (_kind == RoundedButtonKind.Primary)
            {
                fill = _pressed ? _theme.AccentPress : (_hovered ? _theme.AccentHover : _theme.AccentBg);
                text = _theme.AccentText;
            }
            else if (_kind == RoundedButtonKind.Secondary)
            {
                fill = _pressed ? _theme.Border : (_hovered ? _theme.RaisedHover : _theme.Raised);
                text = _theme.TextPrimary;
                border = _theme.Border;
            }
            else
            {
                fill = _pressed ? _theme.RaisedHover : (_hovered ? _theme.Raised : _theme.Card);
                text = _theme.TextSecondary;
                border = _theme.Border;
            }

            var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
            using (GraphicsPath path = UiDraw.CreateRoundedRect(rect, CornerRadius))
            using (var brush = new SolidBrush(fill))
            {
                e.Graphics.FillPath(brush, path);
                if (border != Color.Empty)
                {
                    using (var pen = new Pen(border, 1f))
                    {
                        e.Graphics.DrawPath(pen, path);
                    }
                }
                if (Focused && ShowFocusCues)
                {
                    var focusRect = new RectangleF(2f, 2f, Width - 4.5f, Height - 4.5f);
                    using (GraphicsPath focusPath = UiDraw.CreateRoundedRect(focusRect, Math.Max(2f, CornerRadius - 2f)))
                    using (var focusPen = new Pen(_theme.FocusRing, 1.5f))
                    {
                        e.Graphics.DrawPath(focusPen, focusPath);
                    }
                }
            }

            TextRenderer.DrawText(
                e.Graphics,
                Text,
                Font,
                ClientRectangle,
                text,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
        }
    }

    internal sealed class SmoothProgressBar : Control
    {
        private readonly UiTheme _theme;
        private readonly System.Windows.Forms.Timer _timer;
        private int _value;
        private bool _indeterminate;
        private bool _completed;
        private float _phase;

        public int Value
        {
            get { return _value; }
            set
            {
                int clamped = Math.Max(0, Math.Min(100, value));
                if (_value != clamped)
                {
                    _value = clamped;
                    Invalidate();
                }
            }
        }

        public bool Indeterminate
        {
            get { return _indeterminate; }
            set
            {
                if (_indeterminate != value)
                {
                    _indeterminate = value;
                    if (_indeterminate)
                    {
                        _phase = 0f;
                        _timer.Start();
                    }
                    else
                    {
                        _timer.Stop();
                    }
                    Invalidate();
                }
            }
        }

        public bool Completed
        {
            get { return _completed; }
            set
            {
                if (_completed != value)
                {
                    _completed = value;
                    Invalidate();
                }
            }
        }

        public SmoothProgressBar(UiTheme theme)
        {
            _theme = theme;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            DoubleBuffered = true;
            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 24;
            _timer.Tick += delegate
            {
                _phase += 0.025f;
                if (_phase > 1.35f)
                {
                    _phase = -0.35f;
                }
                Invalidate();
            };
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _timer.Stop();
                _timer.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Color parentBg = Parent != null ? Parent.BackColor : _theme.Bg;
            using (var clearBrush = new SolidBrush(parentBg))
            {
                e.Graphics.FillRectangle(clearBrush, ClientRectangle);
            }

            float radius = Height / 2f;
            var trackRect = new RectangleF(0f, 0f, Width - 0.5f, Height - 0.5f);
            using (GraphicsPath trackPath = UiDraw.CreateRoundedRect(trackRect, radius))
            using (var trackBrush = new SolidBrush(_theme.Track))
            {
                e.Graphics.FillPath(trackBrush, trackPath);
                e.Graphics.SetClip(trackPath);

                Color fillColor = _completed ? _theme.Success : _theme.AccentInk;
                using (var fillBrush = new SolidBrush(fillColor))
                {
                    if (_indeterminate)
                    {
                        float barWidth = Math.Max(40f, Width * 0.28f);
                        float x = _phase * Width;
                        var barRect = new RectangleF(x, 0f, barWidth, Height);
                        using (GraphicsPath barPath = UiDraw.CreateRoundedRect(barRect, radius))
                        {
                            e.Graphics.FillPath(fillBrush, barPath);
                        }
                    }
                    else if (_value > 0)
                    {
                        float fillWidth = Math.Max(Height, (Width * _value) / 100f);
                        var barRect = new RectangleF(0f, 0f, Math.Min(Width, fillWidth), Height);
                        using (GraphicsPath barPath = UiDraw.CreateRoundedRect(barRect, radius))
                        {
                            e.Graphics.FillPath(fillBrush, barPath);
                        }
                    }
                }
                e.Graphics.ResetClip();
            }
        }
    }

    internal sealed class VersionTransitionPanel : Control
    {
        private readonly UiTheme _theme;
        private readonly Font _fontBadge;
        private readonly Font _fontMeta;
        private readonly Font _fontVersion;
        private readonly Font _fontVersionTarget;

        public string StatusLabel { get; set; }
        public Color DotColor { get; set; }
        public string MetaText { get; set; }
        public string FromVersion { get; set; }
        public string ToVersion { get; set; }
        public bool HighlightTarget { get; set; }

        public VersionTransitionPanel(UiTheme theme)
        {
            _theme = theme;
            StatusLabel = "Prüfe GitHub Releases";
            DotColor = theme.TextMuted;
            MetaText = string.Empty;
            FromVersion = string.Empty;
            ToVersion = string.Empty;
            _fontBadge = new Font("Segoe UI Semibold", 8.75f, FontStyle.Regular, GraphicsUnit.Point);
            _fontMeta = new Font("Consolas", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
            _fontVersion = new Font("Consolas", 13.5f, FontStyle.Regular, GraphicsUnit.Point);
            _fontVersionTarget = new Font("Consolas", 13.5f, FontStyle.Bold, GraphicsUnit.Point);
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            DoubleBuffered = true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _fontBadge.Dispose();
                _fontMeta.Dispose();
                _fontVersion.Dispose();
                _fontVersionTarget.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            using (var bg = new SolidBrush(_theme.Card))
            {
                g.FillRectangle(bg, ClientRectangle);
            }

            // Row 1: live status dot + status label + right-aligned meta
            int padX = 16;
            int dotSize = 8;
            using (var dotBrush = new SolidBrush(DotColor))
            {
                g.FillEllipse(dotBrush, padX, 16, dotSize, dotSize);
            }

            TextRenderer.DrawText(
                g,
                StatusLabel ?? string.Empty,
                _fontBadge,
                new Point(padX + dotSize + 8, 12),
                _theme.TextSecondary,
                TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);

            if (!string.IsNullOrEmpty(MetaText))
            {
                var metaRect = new Rectangle(padX + 140, 13, Width - (padX * 2) - 140, 18);
                TextRenderer.DrawText(
                    g,
                    MetaText,
                    _fontMeta,
                    metaRect,
                    _theme.TextMuted,
                    TextFormatFlags.Right | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
            }

            // Row 2: version transition (e.g. v2.1.4 -> v2.2.0)
            int yVer = 36;
            string fromText = string.IsNullOrEmpty(FromVersion) ? "Nicht installiert" : ("v" + FromVersion);
            string toText = string.IsNullOrEmpty(ToVersion) ? string.Empty : ("v" + ToVersion);

            if (string.IsNullOrEmpty(toText) || string.Equals(FromVersion, ToVersion, StringComparison.OrdinalIgnoreCase))
            {
                Color singleColor = string.IsNullOrEmpty(FromVersion) ? _theme.TextMuted : _theme.TextPrimary;
                TextRenderer.DrawText(
                    g,
                    fromText,
                    string.IsNullOrEmpty(FromVersion) ? _fontVersion : _fontVersionTarget,
                    new Point(padX, yVer),
                    singleColor,
                    TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
            }
            else
            {
                Size fromSize = TextRenderer.MeasureText(g, fromText, _fontVersion, Size.Empty, TextFormatFlags.NoPadding);
                TextRenderer.DrawText(
                    g,
                    fromText,
                    _fontVersion,
                    new Point(padX, yVer),
                    _theme.TextMuted,
                    TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);

                int arrowX = padX + fromSize.Width + 12;
                int arrowY = yVer + (fromSize.Height / 2);
                using (var arrowPen = new Pen(_theme.TextMuted, 1.5f))
                {
                    arrowPen.StartCap = LineCap.Round;
                    arrowPen.EndCap = LineCap.Round;
                    arrowPen.LineJoin = LineJoin.Round;
                    g.DrawLine(arrowPen, arrowX, arrowY, arrowX + 16, arrowY);
                    g.DrawLine(arrowPen, arrowX + 11, arrowY - 4, arrowX + 16, arrowY);
                    g.DrawLine(arrowPen, arrowX + 11, arrowY + 4, arrowX + 16, arrowY);
                }

                TextRenderer.DrawText(
                    g,
                    toText,
                    _fontVersionTarget,
                    new Point(arrowX + 28, yVer),
                    HighlightTarget ? _theme.AccentInk : _theme.TextPrimary,
                    TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
            }

            // Bottom hairline separating version strip from target path row
            using (var pen = new Pen(_theme.Border, 1f))
            {
                g.DrawLine(pen, padX, Height - 1, Width - padX, Height - 1);
            }
        }
    }

    internal sealed class UpdaterForm : Form
    {
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private readonly UpdaterOptions _options;
        private readonly UiTheme _theme;
        private string _targetExe;
        private string _installedVersion;
        private ReleaseInfo _latestRelease;
        private bool _checking;
        private bool _downloading;
        private bool _isSwapping;
        private bool _updateCompleted;
        private bool _autoTriggered;
        private CancellationTokenSource _cts;

        private PictureBox _picIcon;
        private VersionTransitionPanel _versionPanel;
        private Label _lblTargetValue;
        private RoundedButton _btnBrowse;
        private TextBox _txtNotes;
        private Label _lblStatus;
        private Label _lblMeta;
        private SmoothProgressBar _progressBar;
        private CheckBox _chkLaunch;
        private RoundedButton _btnSecondary;
        private RoundedButton _btnPrimary;
        private ToolTip _toolTip;

        public int ExitCode { get; private set; }

        public UpdaterForm(UpdaterOptions options)
        {
            _options = options;
            _theme = UiTheme.Detect();
            _targetExe = UpdaterCore.ResolveTargetPath(options.TargetPath);
            _installedVersion = UpdaterCore.GetInstalledVersion(_targetExe);
            InitializeUi();
            RefreshTargetLabels();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyNativeTitlebarTheme();
        }

        private void ApplyNativeTitlebarTheme()
        {
            if (!_theme.IsDark)
            {
                return;
            }
            try
            {
                int dark = 1;
                if (DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
                }
            }
            catch
            {
                // Ignore on older Windows versions without DWM dark titlebar support.
            }
        }

        private void InitializeUi()
        {
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = "HWR App Updater";
            ClientSize = new Size(544, 464);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = _theme.Bg;
            ForeColor = _theme.TextPrimary;
            Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point);

            _toolTip = new ToolTip();

            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (appIcon != null)
                {
                    Icon = appIcon;
                }
            }
            catch
            {
                // Ignore if icon cannot be extracted.
            }

            // Header (72px, 4px grid)
            var headerPanel = new Panel
            {
                Dock = DockStyle.Top,
                Height = 72,
                BackColor = _theme.Bg
            };

            _picIcon = new PictureBox
            {
                Location = new Point(24, 18),
                Size = new Size(36, 36),
                SizeMode = PictureBoxSizeMode.Zoom,
                BackColor = _theme.Bg
            };
            if (appIcon != null)
            {
                _picIcon.Image = appIcon.ToBitmap();
            }

            var lblTitle = new Label
            {
                Text = "HWR App Updater",
                Location = new Point(72, 16),
                AutoSize = true,
                Font = new Font("Segoe UI Semibold", 12.5f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextPrimary,
                BackColor = _theme.Bg
            };

            var lblSubtitle = new Label
            {
                Text = "HWR Berlin (FB2) · Direkt-Update ohne Setup",
                Location = new Point(72, 40),
                AutoSize = true,
                Font = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextMuted,
                BackColor = _theme.Bg
            };

            headerPanel.Controls.Add(_picIcon);
            headerPanel.Controls.Add(lblTitle);
            headerPanel.Controls.Add(lblSubtitle);

            // Footer (64px, 4px grid)
            var footerPanel = new Panel
            {
                Dock = DockStyle.Bottom,
                Height = 64,
                BackColor = _theme.Bg
            };
            footerPanel.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(_theme.Border, 1f))
                {
                    e.Graphics.DrawLine(pen, 24, 0, footerPanel.Width - 24, 0);
                }
            };

            _chkLaunch = new CheckBox
            {
                Text = "Nach Update starten",
                Checked = !_options.NoLaunch,
                AutoSize = true,
                Location = new Point(24, 22),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextSecondary,
                BackColor = _theme.Bg
            };

            _btnSecondary = new RoundedButton(_theme, RoundedButtonKind.Secondary)
            {
                Text = "Erneut prüfen",
                Size = new Size(116, 36),
                Location = new Point(252, 14),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point)
            };
            _btnSecondary.Click += OnSecondaryClick;

            _btnPrimary = new RoundedButton(_theme, RoundedButtonKind.Primary)
            {
                Text = "Aktualisieren",
                Size = new Size(144, 36),
                Location = new Point(376, 14),
                Font = new Font("Segoe UI Semibold", 9f, FontStyle.Regular, GraphicsUnit.Point),
                Enabled = false
            };
            _btnPrimary.Click += OnPrimaryClick;

            footerPanel.Controls.Add(_chkLaunch);
            footerPanel.Controls.Add(_btnSecondary);
            footerPanel.Controls.Add(_btnPrimary);

            // Body (328px tall)
            var bodyPanel = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = _theme.Bg
            };

            var infoCard = new RoundedPanel
            {
                Location = new Point(24, 4),
                Size = new Size(496, 116),
                CornerRadius = 12,
                SurfaceColor = _theme.Card,
                BorderColor = _theme.Border,
                BackColor = _theme.Card
            };

            _versionPanel = new VersionTransitionPanel(_theme)
            {
                Location = new Point(1, 1),
                Size = new Size(494, 71),
                BackColor = _theme.Card
            };

            var lblTargetKey = new Label
            {
                Text = "Ziel",
                Location = new Point(16, 84),
                Size = new Size(36, 20),
                Font = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextMuted,
                BackColor = _theme.Card
            };

            _lblTargetValue = new Label
            {
                Location = new Point(56, 85),
                Size = new Size(348, 20),
                AutoEllipsis = true,
                Font = new Font("Consolas", 8.5f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextSecondary,
                BackColor = _theme.Card
            };

            _btnBrowse = new RoundedButton(_theme, RoundedButtonKind.Quiet)
            {
                Text = "Ändern",
                Location = new Point(412, 80),
                Size = new Size(68, 28),
                Font = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point)
            };
            _btnBrowse.Click += OnBrowseTargetClick;

            infoCard.Controls.Add(_versionPanel);
            infoCard.Controls.Add(lblTargetKey);
            infoCard.Controls.Add(_lblTargetValue);
            infoCard.Controls.Add(_btnBrowse);

            var lblNotesHeader = new Label
            {
                Text = "Änderungen",
                Location = new Point(24, 136),
                AutoSize = true,
                Font = new Font("Segoe UI Semibold", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextSecondary,
                BackColor = _theme.Bg
            };

            var notesCard = new RoundedPanel
            {
                Location = new Point(24, 160),
                Size = new Size(496, 112),
                CornerRadius = 12,
                SurfaceColor = _theme.Card,
                BorderColor = _theme.Border,
                BackColor = _theme.Card,
                Padding = new Padding(12)
            };

            _txtNotes = new TextBox
            {
                Dock = DockStyle.Fill,
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                BorderStyle = BorderStyle.None,
                BackColor = _theme.Card,
                ForeColor = _theme.TextSecondary,
                Font = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point),
                Text = "Lade Release-Hinweise …"
            };
            notesCard.Controls.Add(_txtNotes);

            _lblStatus = new Label
            {
                Text = "Verbinde mit GitHub Releases",
                Location = new Point(24, 288),
                Size = new Size(348, 20),
                AutoEllipsis = true,
                Font = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextSecondary,
                BackColor = _theme.Bg
            };

            _lblMeta = new Label
            {
                Text = string.Empty,
                Location = new Point(376, 289),
                Size = new Size(144, 20),
                TextAlign = ContentAlignment.TopRight,
                Font = new Font("Consolas", 8.5f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = _theme.TextMuted,
                BackColor = _theme.Bg
            };

            _progressBar = new SmoothProgressBar(_theme)
            {
                Location = new Point(24, 312),
                Size = new Size(496, 8),
                Value = 0
            };

            bodyPanel.Controls.Add(infoCard);
            bodyPanel.Controls.Add(lblNotesHeader);
            bodyPanel.Controls.Add(notesCard);
            bodyPanel.Controls.Add(_lblStatus);
            bodyPanel.Controls.Add(_lblMeta);
            bodyPanel.Controls.Add(_progressBar);

            Controls.Add(bodyPanel);
            Controls.Add(footerPanel);
            Controls.Add(headerPanel);

            Shown += OnFormShown;
            FormClosing += OnFormClosing;
        }

        private void OnFormShown(object sender, EventArgs e)
        {
            BeginCheckAsync();
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_isSwapping)
            {
                e.Cancel = true;
                return;
            }

            if (_cts != null)
            {
                _cts.Cancel();
            }
        }

        private void RefreshTargetLabels()
        {
            _installedVersion = UpdaterCore.GetInstalledVersion(_targetExe);
            _versionPanel.FromVersion = _installedVersion ?? string.Empty;
            _versionPanel.Invalidate();
            _lblTargetValue.Text = _targetExe;
            _toolTip.SetToolTip(_lblTargetValue, _targetExe);
        }

        private void OnBrowseTargetClick(object sender, EventArgs e)
        {
            if (_downloading || _checking)
            {
                return;
            }

            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "Ziel-Programm (hwr-app.exe) auswählen";
                dlg.Filter = "Ausführbare Dateien (*.exe)|*.exe|Alle Dateien (*.*)|*.*";
                dlg.CheckFileExists = false;
                dlg.FileName = Path.GetFileName(_targetExe);
                string dir = Path.GetDirectoryName(_targetExe);
                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                {
                    dlg.InitialDirectory = dir;
                }

                if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.FileName))
                {
                    _targetExe = Path.GetFullPath(dlg.FileName);
                    _updateCompleted = false;
                    RefreshTargetLabels();
                    UpdateUiState();
                }
            }
        }

        private async void BeginCheckAsync()
        {
            if (_checking || _downloading)
            {
                return;
            }

            _checking = true;
            _updateCompleted = false;
            _latestRelease = null;

            _versionPanel.StatusLabel = "Prüfe GitHub Releases";
            _versionPanel.DotColor = _theme.TextMuted;
            _versionPanel.MetaText = string.Empty;
            _versionPanel.ToVersion = string.Empty;
            _versionPanel.HighlightTarget = false;
            _versionPanel.Invalidate();

            _lblStatus.Text = "Suche nach neuem Release";
            _lblStatus.ForeColor = _theme.TextSecondary;
            _lblMeta.Text = string.Empty;
            _progressBar.Completed = false;
            _progressBar.Indeterminate = true;
            _btnBrowse.Enabled = false;
            _btnSecondary.Enabled = false;
            _btnPrimary.Enabled = false;

            if (_cts != null)
            {
                _cts.Dispose();
            }
            _cts = new CancellationTokenSource();

            try
            {
                ReleaseInfo release = await UpdaterCore.FetchLatestReleaseAsync(_options.Repo, _cts.Token);
                _latestRelease = release;

                string meta = BuildReleaseMeta(release);
                _versionPanel.MetaText = meta;
                _versionPanel.ToVersion = release.Version;

                string notes = NormalizeNotes(release.Notes);
                _txtNotes.Text = string.IsNullOrWhiteSpace(notes)
                    ? "Keine Versionshinweise im Release hinterlegt"
                    : notes;

                UpdateUiState();

                if (_options.Auto && !_autoTriggered && IsUpdateAvailableOrMissing())
                {
                    _autoTriggered = true;
                    _checking = false;
                    BeginDownloadAsync();
                    return;
                }
            }
            catch (OperationCanceledException)
            {
                _versionPanel.StatusLabel = "Prüfung abgebrochen";
                _versionPanel.DotColor = _theme.TextMuted;
                _versionPanel.Invalidate();
                _lblStatus.Text = "Prüfung abgebrochen";
                _lblStatus.ForeColor = _theme.TextMuted;
            }
            catch (Exception ex)
            {
                ExitCode = 1;
                _versionPanel.StatusLabel = "Prüfung fehlgeschlagen";
                _versionPanel.DotColor = _theme.Error;
                _versionPanel.Invalidate();
                _txtNotes.Text = ex.Message;
                _lblStatus.Text = ex.Message;
                _lblStatus.ForeColor = _theme.Error;
            }
            finally
            {
                _checking = false;
                if (!_downloading)
                {
                    _progressBar.Indeterminate = false;
                    _progressBar.Value = _updateCompleted ? 100 : 0;
                    _btnBrowse.Enabled = true;
                    _btnSecondary.Enabled = true;
                    if (_latestRelease == null)
                    {
                        _btnSecondary.Text = "Erneut prüfen";
                        _btnPrimary.Enabled = File.Exists(_targetExe);
                        _btnPrimary.Text = "HWR App starten";
                    }
                }
            }
        }

        private static string BuildReleaseMeta(ReleaseInfo release)
        {
            var parts = new List<string>();
            if (release.PublishedAt.HasValue)
            {
                parts.Add(release.PublishedAt.Value.ToString("dd.MM.yyyy", CultureInfo.GetCultureInfo("de-DE")));
            }
            if (release.Asset != null && release.Asset.Size > 0)
            {
                parts.Add(UpdaterCore.FormatBytes(release.Asset.Size));
            }
            if (release.Asset != null && !string.IsNullOrWhiteSpace(release.Asset.Digest))
            {
                parts.Add("SHA-256");
            }
            return string.Join(" · ", parts.ToArray());
        }

        private bool IsUpdateAvailableOrMissing()
        {
            if (_latestRelease == null)
            {
                return false;
            }
            if (_options.Force || string.IsNullOrEmpty(_installedVersion))
            {
                return true;
            }
            return UpdaterCore.CompareVersions(_latestRelease.Version, _installedVersion) > 0;
        }

        private void UpdateUiState()
        {
            if (_latestRelease == null)
            {
                return;
            }

            bool missing = string.IsNullOrEmpty(_installedVersion);
            bool newer = !missing && UpdaterCore.CompareVersions(_latestRelease.Version, _installedVersion) > 0;

            _progressBar.Indeterminate = false;
            _progressBar.Completed = _updateCompleted;
            _progressBar.Value = _updateCompleted ? 100 : 0;
            _btnBrowse.Enabled = true;
            _btnSecondary.Enabled = true;
            _lblMeta.Text = string.Empty;

            if (_updateCompleted)
            {
                _versionPanel.StatusLabel = "Aktualisiert";
                _versionPanel.DotColor = _theme.Success;
                _versionPanel.FromVersion = _latestRelease.Version;
                _versionPanel.ToVersion = _latestRelease.Version;
                _versionPanel.HighlightTarget = false;
                _versionPanel.Invalidate();

                _lblStatus.Text = string.Format("Version {0} installiert", _latestRelease.Version);
                _lblStatus.ForeColor = _theme.Success;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "HWR App starten";
                _btnPrimary.Enabled = File.Exists(_targetExe);
                return;
            }

            if (missing)
            {
                _versionPanel.StatusLabel = "Bereit zur Installation";
                _versionPanel.DotColor = _theme.AccentInk;
                _versionPanel.FromVersion = string.Empty;
                _versionPanel.ToVersion = _latestRelease.Version;
                _versionPanel.HighlightTarget = true;
                _versionPanel.Invalidate();

                _lblStatus.Text = "Lädt direkt in den Zielordner ohne Setup";
                _lblStatus.ForeColor = _theme.TextSecondary;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "Installieren";
                _btnPrimary.Enabled = true;
            }
            else if (newer || _options.Force)
            {
                _versionPanel.StatusLabel = "Update verfügbar";
                _versionPanel.DotColor = _theme.AccentInk;
                _versionPanel.FromVersion = _installedVersion;
                _versionPanel.ToVersion = _latestRelease.Version;
                _versionPanel.HighlightTarget = true;
                _versionPanel.Invalidate();

                _lblStatus.Text = "Ersetzt hwr-app.exe direkt vor Ort";
                _lblStatus.ForeColor = _theme.TextSecondary;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "Aktualisieren";
                _btnPrimary.Enabled = true;
            }
            else
            {
                _versionPanel.StatusLabel = "Aktuell";
                _versionPanel.DotColor = _theme.Success;
                _versionPanel.FromVersion = _installedVersion;
                _versionPanel.ToVersion = _installedVersion;
                _versionPanel.HighlightTarget = false;
                _versionPanel.Invalidate();

                _lblStatus.Text = string.Format("HWR App {0} ist auf dem neuesten Stand", _installedVersion);
                _lblStatus.ForeColor = _theme.Success;
                _btnSecondary.Text = "Neu installieren";
                _btnPrimary.Text = "HWR App starten";
                _btnPrimary.Enabled = true;
            }
        }

        private async void BeginDownloadAsync()
        {
            if (_downloading || _latestRelease == null)
            {
                return;
            }

            _downloading = true;
            _updateCompleted = false;
            _btnBrowse.Enabled = false;
            _btnPrimary.Enabled = false;
            _btnSecondary.Enabled = true;
            _btnSecondary.Text = "Abbrechen";

            _versionPanel.StatusLabel = "Wird aktualisiert";
            _versionPanel.DotColor = _theme.AccentInk;
            _versionPanel.Invalidate();

            _progressBar.Completed = false;
            _progressBar.Indeterminate = false;
            _progressBar.Value = 0;
            _lblStatus.ForeColor = _theme.TextPrimary;
            _lblStatus.Text = "Starte Download";
            _lblMeta.Text = "0%";

            if (_cts != null)
            {
                _cts.Dispose();
            }
            _cts = new CancellationTokenSource();

            var progress = new Progress<DownloadProgress>(delegate(DownloadProgress p)
            {
                if (p.TotalBytes > 0)
                {
                    int pct = (int)Math.Max(0, Math.Min(100, (p.BytesReceived * 100L) / p.TotalBytes));
                    _progressBar.Value = pct;
                    string speedPart = p.BytesPerSecond > 1024
                        ? string.Format(" · {0}/s", UpdaterCore.FormatBytes((long)p.BytesPerSecond))
                        : string.Empty;
                    _lblStatus.Text = string.Format("Lade {0} / {1}{2}",
                        UpdaterCore.FormatBytes(p.BytesReceived),
                        UpdaterCore.FormatBytes(p.TotalBytes),
                        speedPart);
                    _lblMeta.Text = string.Format("{0}%", pct);
                }
                else
                {
                    _lblStatus.Text = string.Format("Lade {0}", UpdaterCore.FormatBytes(p.BytesReceived));
                    _lblMeta.Text = string.Empty;
                }
            });

            var status = new Progress<string>(delegate(string msg)
            {
                _lblStatus.Text = msg.TrimEnd(' ', '…', '.');
                if (msg.StartsWith("Beende", StringComparison.Ordinal) || msg.StartsWith("Ersetze", StringComparison.Ordinal))
                {
                    _isSwapping = true;
                    _btnSecondary.Enabled = false;
                    _lblMeta.Text = string.Empty;
                    _progressBar.Indeterminate = true;
                }
            });

            try
            {
                await UpdaterCore.DownloadAndInstallAsync(_options.Repo, _latestRelease, _targetExe, progress, status, _cts.Token);

                _isSwapping = false;
                _downloading = false;
                _updateCompleted = true;
                ExitCode = 0;

                RefreshTargetLabels();
                UpdateUiState();

                if (_chkLaunch.Checked)
                {
                    UpdaterCore.LaunchTarget(_targetExe);
                    Close();
                }
            }
            catch (OperationCanceledException)
            {
                _isSwapping = false;
                _downloading = false;
                _progressBar.Indeterminate = false;
                _progressBar.Value = 0;
                UpdateUiState();
                _lblStatus.Text = "Update abgebrochen";
                _lblStatus.ForeColor = _theme.TextMuted;
            }
            catch (Exception ex)
            {
                _isSwapping = false;
                _downloading = false;
                ExitCode = 1;
                _progressBar.Indeterminate = false;
                _progressBar.Completed = false;
                _progressBar.Value = 0;
                _lblMeta.Text = string.Empty;
                _versionPanel.StatusLabel = "Update fehlgeschlagen";
                _versionPanel.DotColor = _theme.Error;
                _versionPanel.Invalidate();
                _btnBrowse.Enabled = true;
                _btnSecondary.Enabled = true;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Enabled = true;
                _btnPrimary.Text = "Erneut versuchen";
                _lblStatus.Text = ex.Message;
                _lblStatus.ForeColor = _theme.Error;
            }
        }

        private void OnPrimaryClick(object sender, EventArgs e)
        {
            if (_downloading || _checking)
            {
                return;
            }

            if (_latestRelease == null)
            {
                if (File.Exists(_targetExe))
                {
                    UpdaterCore.LaunchTarget(_targetExe);
                    Close();
                }
                return;
            }

            if (_updateCompleted || (!IsUpdateAvailableOrMissing() && File.Exists(_targetExe)))
            {
                UpdaterCore.LaunchTarget(_targetExe);
                Close();
                return;
            }

            BeginDownloadAsync();
        }

        private void OnSecondaryClick(object sender, EventArgs e)
        {
            if (_downloading)
            {
                if (!_isSwapping && _cts != null)
                {
                    _btnSecondary.Enabled = false;
                    _lblStatus.Text = "Breche ab";
                    _cts.Cancel();
                }
                return;
            }

            if (_latestRelease != null && !IsUpdateAvailableOrMissing() && !_updateCompleted && string.Equals(_btnSecondary.Text, "Neu installieren", StringComparison.Ordinal))
            {
                BeginDownloadAsync();
                return;
            }

            BeginCheckAsync();
        }

        private static string NormalizeNotes(string notes)
        {
            if (string.IsNullOrWhiteSpace(notes))
            {
                return string.Empty;
            }
            return notes.Replace("\r\n", "\n").Replace("\r", "\n").Replace("\n", Environment.NewLine).Trim();
        }
    }
}
