using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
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

    internal sealed class UpdaterForm : Form
    {
        private static readonly Color ColorBg = Color.White;
        private static readonly Color ColorCard = Color.FromArgb(248, 250, 252);
        private static readonly Color ColorBorder = Color.FromArgb(226, 232, 240);
        private static readonly Color ColorText = Color.FromArgb(15, 23, 42);
        private static readonly Color ColorMuted = Color.FromArgb(100, 116, 139);
        private static readonly Color ColorAccent = Color.FromArgb(37, 99, 235);
        private static readonly Color ColorAccentHover = Color.FromArgb(29, 78, 216);
        private static readonly Color ColorSuccess = Color.FromArgb(22, 163, 74);
        private static readonly Color ColorError = Color.FromArgb(220, 38, 38);

        private readonly UpdaterOptions _options;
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
        private Label _lblInstalledValue;
        private Label _lblLatestValue;
        private Label _lblTargetValue;
        private Button _btnBrowse;
        private TextBox _txtNotes;
        private Label _lblStatus;
        private ProgressBar _progressBar;
        private CheckBox _chkLaunch;
        private Button _btnSecondary;
        private Button _btnPrimary;
        private ToolTip _toolTip;

        public int ExitCode { get; private set; }

        public UpdaterForm(UpdaterOptions options)
        {
            _options = options;
            _targetExe = UpdaterCore.ResolveTargetPath(options.TargetPath);
            _installedVersion = UpdaterCore.GetInstalledVersion(_targetExe);
            InitializeUi();
            RefreshTargetLabels();
        }

        private void InitializeUi()
        {
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = "HWR App Updater";
            ClientSize = new Size(520, 440);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = ColorBg;
            ForeColor = ColorText;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point);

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

            // Header
            var headerPanel = new Panel
            {
                Dock = DockStyle.Top,
                Height = 76,
                BackColor = ColorBg,
                Padding = new Padding(20, 16, 20, 12)
            };
            headerPanel.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(ColorBorder, 1))
                {
                    e.Graphics.DrawLine(pen, 0, headerPanel.Height - 1, headerPanel.Width, headerPanel.Height - 1);
                }
            };

            _picIcon = new PictureBox
            {
                Location = new Point(20, 18),
                Size = new Size(40, 40),
                SizeMode = PictureBoxSizeMode.Zoom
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
                Font = new Font("Segoe UI", 13.5f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = ColorText
            };

            var lblSubtitle = new Label
            {
                Text = "Aktualisiert die HWR App direkt – ohne Setup-Datei",
                Location = new Point(73, 43),
                AutoSize = true,
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorMuted
            };

            headerPanel.Controls.Add(_picIcon);
            headerPanel.Controls.Add(lblTitle);
            headerPanel.Controls.Add(lblSubtitle);

            // Footer
            var footerPanel = new Panel
            {
                Dock = DockStyle.Bottom,
                Height = 58,
                BackColor = ColorCard
            };
            footerPanel.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(ColorBorder, 1))
                {
                    e.Graphics.DrawLine(pen, 0, 0, footerPanel.Width, 0);
                }
            };

            _chkLaunch = new CheckBox
            {
                Text = "HWR App nach Update starten",
                Checked = !_options.NoLaunch,
                AutoSize = true,
                Location = new Point(20, 19),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorText
            };

            _btnSecondary = new Button
            {
                Text = "Erneut prüfen",
                Size = new Size(112, 32),
                Location = new Point(244, 13),
                FlatStyle = FlatStyle.Flat,
                BackColor = ColorBg,
                ForeColor = Color.FromArgb(51, 65, 85),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                Cursor = Cursors.Hand
            };
            _btnSecondary.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
            _btnSecondary.FlatAppearance.BorderSize = 1;
            _btnSecondary.FlatAppearance.MouseOverBackColor = Color.FromArgb(241, 245, 249);
            _btnSecondary.Click += OnSecondaryClick;

            _btnPrimary = new Button
            {
                Text = "Jetzt aktualisieren",
                Size = new Size(138, 32),
                Location = new Point(362, 13),
                FlatStyle = FlatStyle.Flat,
                BackColor = ColorAccent,
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold, GraphicsUnit.Point),
                Cursor = Cursors.Hand,
                Enabled = false
            };
            _btnPrimary.FlatAppearance.BorderSize = 0;
            _btnPrimary.FlatAppearance.MouseOverBackColor = ColorAccentHover;
            _btnPrimary.Click += OnPrimaryClick;
            _btnPrimary.EnabledChanged += delegate
            {
                _btnPrimary.BackColor = _btnPrimary.Enabled ? ColorAccent : Color.FromArgb(148, 163, 184);
            };

            footerPanel.Controls.Add(_chkLaunch);
            footerPanel.Controls.Add(_btnSecondary);
            footerPanel.Controls.Add(_btnPrimary);

            // Body
            var bodyPanel = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = ColorBg,
                Padding = new Padding(20, 14, 20, 12)
            };

            var infoCard = new Panel
            {
                Location = new Point(20, 14),
                Size = new Size(480, 96),
                BackColor = ColorCard
            };
            infoCard.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(ColorBorder, 1))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, infoCard.Width - 1, infoCard.Height - 1);
                }
            };

            var lblInstalledKey = new Label
            {
                Text = "Installiert:",
                Location = new Point(14, 12),
                Size = new Size(116, 20),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorMuted
            };
            _lblInstalledValue = new Label
            {
                Location = new Point(132, 12),
                Size = new Size(334, 20),
                Font = new Font("Segoe UI", 9f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = ColorText
            };

            var lblLatestKey = new Label
            {
                Text = "Neueste Version:",
                Location = new Point(14, 38),
                Size = new Size(116, 20),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorMuted
            };
            _lblLatestValue = new Label
            {
                Text = "Wird geprüft …",
                Location = new Point(132, 38),
                Size = new Size(334, 20),
                Font = new Font("Segoe UI", 9f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = ColorText
            };

            var lblTargetKey = new Label
            {
                Text = "Ziel:",
                Location = new Point(14, 64),
                Size = new Size(116, 20),
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorMuted
            };
            _lblTargetValue = new Label
            {
                Location = new Point(132, 64),
                Size = new Size(254, 20),
                AutoEllipsis = true,
                Font = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorText
            };

            _btnBrowse = new Button
            {
                Text = "Ändern…",
                Location = new Point(392, 60),
                Size = new Size(76, 26),
                FlatStyle = FlatStyle.Flat,
                BackColor = ColorBg,
                ForeColor = Color.FromArgb(51, 65, 85),
                Font = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point),
                Cursor = Cursors.Hand
            };
            _btnBrowse.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
            _btnBrowse.FlatAppearance.BorderSize = 1;
            _btnBrowse.FlatAppearance.MouseOverBackColor = Color.FromArgb(241, 245, 249);
            _btnBrowse.Click += OnBrowseTargetClick;

            infoCard.Controls.Add(lblInstalledKey);
            infoCard.Controls.Add(_lblInstalledValue);
            infoCard.Controls.Add(lblLatestKey);
            infoCard.Controls.Add(_lblLatestValue);
            infoCard.Controls.Add(lblTargetKey);
            infoCard.Controls.Add(_lblTargetValue);
            infoCard.Controls.Add(_btnBrowse);

            var lblNotesHeader = new Label
            {
                Text = "Änderungen in dieser Version",
                Location = new Point(20, 120),
                AutoSize = true,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(71, 85, 105)
            };

            _txtNotes = new TextBox
            {
                Location = new Point(20, 142),
                Size = new Size(480, 106),
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                BorderStyle = BorderStyle.FixedSingle,
                BackColor = ColorCard,
                ForeColor = ColorText,
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                Text = "Suche nach dem neuesten Release auf GitHub …"
            };

            _lblStatus = new Label
            {
                Text = "Verbinde mit GitHub Releases …",
                Location = new Point(20, 258),
                Size = new Size(480, 20),
                AutoEllipsis = true,
                Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = ColorMuted
            };

            _progressBar = new ProgressBar
            {
                Location = new Point(20, 281),
                Size = new Size(480, 16),
                Style = ProgressBarStyle.Continuous,
                Minimum = 0,
                Maximum = 100,
                Value = 0
            };

            bodyPanel.Controls.Add(infoCard);
            bodyPanel.Controls.Add(lblNotesHeader);
            bodyPanel.Controls.Add(_txtNotes);
            bodyPanel.Controls.Add(_lblStatus);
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
            _lblInstalledValue.Text = string.IsNullOrEmpty(_installedVersion)
                ? "Nicht installiert"
                : _installedVersion;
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
            _lblLatestValue.Text = "Wird geprüft …";
            _lblLatestValue.ForeColor = ColorText;
            _lblStatus.Text = "Suche nach neuer Version auf GitHub …";
            _lblStatus.ForeColor = ColorMuted;
            _progressBar.Style = ProgressBarStyle.Marquee;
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

                string dateText = release.PublishedAt.HasValue
                    ? string.Format(" ({0})", release.PublishedAt.Value.ToString("dd.MM.yyyy", CultureInfo.GetCultureInfo("de-DE")))
                    : string.Empty;
                string sizeText = release.Asset != null && release.Asset.Size > 0
                    ? string.Format(" · {0}", UpdaterCore.FormatBytes(release.Asset.Size))
                    : string.Empty;

                _lblLatestValue.Text = string.Format("{0}{1}{2}", release.Version, dateText, sizeText);

                string notes = NormalizeNotes(release.Notes);
                _txtNotes.Text = string.IsNullOrWhiteSpace(notes)
                    ? "Keine Versionshinweise angegeben."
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
                _lblStatus.Text = "Prüfung abgebrochen.";
                _lblStatus.ForeColor = ColorMuted;
            }
            catch (Exception ex)
            {
                ExitCode = 1;
                _lblLatestValue.Text = "Fehler beim Prüfen";
                _lblLatestValue.ForeColor = ColorError;
                _txtNotes.Text = ex.Message;
                _lblStatus.Text = string.Format("Prüfung fehlgeschlagen: {0}", ex.Message);
                _lblStatus.ForeColor = ColorError;
            }
            finally
            {
                _checking = false;
                if (!_downloading)
                {
                    _progressBar.Style = ProgressBarStyle.Continuous;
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

            _progressBar.Style = ProgressBarStyle.Continuous;
            _progressBar.Value = _updateCompleted ? 100 : 0;
            _btnBrowse.Enabled = true;
            _btnSecondary.Enabled = true;

            if (_updateCompleted)
            {
                _lblStatus.Text = string.Format("Version {0} ist installiert.", _latestRelease.Version);
                _lblStatus.ForeColor = ColorSuccess;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "HWR App starten";
                _btnPrimary.Enabled = File.Exists(_targetExe);
                return;
            }

            if (missing)
            {
                _lblStatus.Text = string.Format("Version {0} kann direkt in den Zielordner installiert werden.", _latestRelease.Version);
                _lblStatus.ForeColor = ColorText;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "Installieren";
                _btnPrimary.Enabled = true;
            }
            else if (newer || _options.Force)
            {
                _lblStatus.Text = string.Format("Update verfügbar: {0} -> {1}", _installedVersion, _latestRelease.Version);
                _lblStatus.ForeColor = ColorAccent;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Text = "Jetzt aktualisieren";
                _btnPrimary.Enabled = true;
            }
            else
            {
                _lblStatus.Text = string.Format("Die HWR App ist aktuell (Version {0}).", _installedVersion);
                _lblStatus.ForeColor = ColorSuccess;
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
            _progressBar.Style = ProgressBarStyle.Continuous;
            _progressBar.Value = 0;
            _lblStatus.ForeColor = ColorText;
            _lblStatus.Text = "Starte Download …";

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
                    _lblStatus.Text = string.Format("Lade Update … {0} / {1} ({2}%){3}",
                        UpdaterCore.FormatBytes(p.BytesReceived),
                        UpdaterCore.FormatBytes(p.TotalBytes),
                        pct,
                        speedPart);
                }
                else
                {
                    _lblStatus.Text = string.Format("Lade Update … {0}", UpdaterCore.FormatBytes(p.BytesReceived));
                }
            });

            var status = new Progress<string>(delegate(string msg)
            {
                _lblStatus.Text = msg;
                if (msg.StartsWith("Beende", StringComparison.Ordinal) || msg.StartsWith("Ersetze", StringComparison.Ordinal))
                {
                    _isSwapping = true;
                    _btnSecondary.Enabled = false;
                    _progressBar.Style = ProgressBarStyle.Marquee;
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
                _progressBar.Style = ProgressBarStyle.Continuous;
                _progressBar.Value = 0;
                UpdateUiState();
                _lblStatus.Text = "Update abgebrochen.";
                _lblStatus.ForeColor = ColorMuted;
            }
            catch (Exception ex)
            {
                _isSwapping = false;
                _downloading = false;
                ExitCode = 1;
                _progressBar.Style = ProgressBarStyle.Continuous;
                _progressBar.Value = 0;
                _btnBrowse.Enabled = true;
                _btnSecondary.Enabled = true;
                _btnSecondary.Text = "Erneut prüfen";
                _btnPrimary.Enabled = true;
                _btnPrimary.Text = "Erneut versuchen";
                _lblStatus.Text = string.Format("Fehler: {0}", ex.Message);
                _lblStatus.ForeColor = ColorError;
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
                    _lblStatus.Text = "Breche ab …";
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
