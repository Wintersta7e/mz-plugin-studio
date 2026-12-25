// The stdio relay of MZ Plugin Studio: lets a client that can only start a program use the app's
// MCP server. Each line of stdin is one message, sent on to the server as it is; each answer is
// one line of stdout. It listens on nothing, keeps nothing, and writes the access key nowhere.
// Compiled by scripts/compile-relay.mjs with the C# 5 compiler that Windows has; ASCII only.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

// No version: the app's own is in package.json, and a second one here would drift from it
[assembly: AssemblyTitle("MZ Plugin Studio MCP relay")]
[assembly: AssemblyProduct("MZ Plugin Studio MCP relay")]
[assembly: AssemblyCopyright("Copyright (c) 2026 MZ Plugin Studio Contributors, MIT License")]

namespace MzPluginStudio.McpRelay
{
    /// <summary>Why a message has no answer, in words for the client</summary>
    internal sealed class RelayException : Exception
    {
        public RelayException(string reason)
            : base(reason)
        {
        }
    }

    internal static class Program
    {
        private const string DataFolder = "mz-plugin-studio";
        private const string DataFolderOption = "--data-dir";

        private static int Main(string[] arguments)
        {
            string folder = FolderOf(arguments);
            if (folder == null)
            {
                Console.Error.WriteLine("Usage: mz-plugin-studio-mcp-relay [" + DataFolderOption + " <folder>]");
                return 2;
            }
            // Else each message is held back until the server asks for its body
            ServicePointManager.Expect100Continue = false;
            using (Stream input = Console.OpenStandardInput())
            using (Stream output = Console.OpenStandardOutput())
            {
                var relay = new Relay(folder, output);
                foreach (byte[] line in LinesOf(input)) relay.Take(line);
            }
            return 0;
        }

        /// <summary>The app's data folder, or null when the arguments are wrong</summary>
        private static string FolderOf(string[] arguments)
        {
            if (arguments.Length == 0)
            {
                string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                return Path.Combine(roaming, DataFolder);
            }
            bool isFolderGiven = arguments.Length == 2 && arguments[0] == DataFolderOption
                && arguments[1].Length > 0
                && arguments[1].IndexOfAny(Path.GetInvalidPathChars()) < 0;
            return isFolderGiven ? arguments[1] : null;
        }

        private static IEnumerable<byte[]> LinesOf(Stream input)
        {
            var chunk = new byte[65536];
            var line = new MemoryStream();
            int count;
            while ((count = input.Read(chunk, 0, chunk.Length)) > 0)
            {
                int start = 0;
                int end;
                while ((end = Array.IndexOf(chunk, (byte)'\n', start, count - start)) >= 0)
                {
                    line.Write(chunk, start, end - start);
                    yield return line.ToArray();
                    line.SetLength(0);
                    start = end + 1;
                }
                line.Write(chunk, start, count - start);
            }
            if (line.Length > 0) yield return line.ToArray();
        }
    }

    /// <summary>Sends each message to the server, one at a time, and writes what comes back</summary>
    internal sealed class Relay
    {
        private const string ServerPath = "/mcp";
        private const string BodyType = "application/json; charset=utf-8";
        private const string AnswerTypes = "application/json, text/event-stream";
        // Longer than the app lets a call wait for its turn and then run
        private const int TimeLimitMs = 100000;
        // The app refuses a larger message with an answer of its own. Only for the words when the
        // connection is lost before that is read: an app that takes more is sent more.
        private const int LargestMessage = 1048576;

        private const string Unreachable =
            "MZ Plugin Studio could not be reached. Nothing was sent. Start the app and turn on its MCP server in Settings.";
        private const string Lost =
            "The connection to MZ Plugin Studio ended before its answer came. It may have done what was asked, so look before you ask again.";
        private const string TooLarge =
            "The message is larger than MZ Plugin Studio takes, so nothing was done. Send less in one call.";
        private const string TooLate =
            "MZ Plugin Studio did not answer in time. It may still do what was asked, so look before you ask again.";

        private static readonly Regex ProtocolVersion = new Regex(@"\A[0-9A-Za-z.-]{1,64}\z");

        private readonly string folder;
        private readonly Stream output;
        private string version;

        public Relay(string folder, Stream output)
        {
            this.folder = folder;
            this.output = output;
        }

        /// <summary>Takes one line; a request always gets one line back, so no client waits for ever</summary>
        public void Take(byte[] line)
        {
            if (Array.TrueForAll(line, IsSpace)) return;
            Dictionary<string, string> message = Json.MembersOf(Utf8.TextOf(line));
            string reason;
            try
            {
                byte[] answer = AnswerTo(line, message);
                if (answer != null) WriteLine(answer);
                return;
            }
            catch (RelayException refusal)
            {
                reason = refusal.Message;
            }
            catch (Exception error)
            {
                // The type alone: a message of the system's may quote what was sent
                reason = "The relay failed: " + error.GetType().Name;
            }
            Console.Error.WriteLine(reason);
            if (message != null && !message.ContainsKey("id")) return;
            WriteLine(Utf8.BytesOf(ErrorLine(IdOf(message), reason)));
        }

        private static bool IsSpace(byte value)
        {
            return value == ' ' || value == '\t' || value == '\r';
        }

        /// <summary>The body of the server's answer, or null when it took the message without one</summary>
        private byte[] AnswerTo(byte[] line, Dictionary<string, string> message)
        {
            bool isFirst = message != null && Json.StringOf(Json.At(message, "method")) == "initialize";
            HttpWebRequest request = RequestTo(ServerSettings.Read(folder));
            // The client and the server agree on a version in the answer to the first message
            if (version != null && !isFirst) request.Headers["MCP-Protocol-Version"] = version;
            try
            {
                request.ContentLength = line.Length;
                using (Stream body = request.GetRequestStream()) body.Write(line, 0, line.Length);
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode == HttpStatusCode.Accepted) return null;
                    if (response.StatusCode != HttpStatusCode.OK) throw RefusalOf(response);
                    byte[] answer = BodyOf(response);
                    if (answer.Length == 0) throw new RelayException(Lost);
                    if (isFirst) KeepVersion(answer);
                    return answer;
                }
            }
            catch (WebException error)
            {
                using (var response = error.Response as HttpWebResponse)
                {
                    if (response != null) throw RefusalOf(response);
                }
                if (error.Status == WebExceptionStatus.ConnectFailure) throw new RelayException(Unreachable);
                if (error.Status == WebExceptionStatus.Timeout) throw new RelayException(TooLate);
                throw new RelayException(line.Length > LargestMessage ? TooLarge : Lost);
            }
            catch (IOException)
            {
                throw new RelayException(line.Length > LargestMessage ? TooLarge : Lost);
            }
        }

        private static HttpWebRequest RequestTo(ServerSettings settings)
        {
            // Another program may have the port by now, and would be handed the key
            PortOwner.Check(settings);
            string address = "http://127.0.0.1:" + settings.Port.ToString(CultureInfo.InvariantCulture) + ServerPath;
            var request = (HttpWebRequest)WebRequest.Create(address);
            request.Method = "POST";
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            // A connection kept from the last message is one whose other end was not checked for
            // this one, and a message lost on it could be sent, and done, twice
            request.KeepAlive = false;
            request.Timeout = TimeLimitMs;
            request.ReadWriteTimeout = TimeLimitMs;
            request.ContentType = BodyType;
            request.Accept = AnswerTypes;
            request.Headers[HttpRequestHeader.Authorization] = "Bearer " + settings.Key;
            return request;
        }

        private static byte[] BodyOf(HttpWebResponse response)
        {
            var body = new MemoryStream();
            using (Stream stream = response.GetResponseStream()) stream.CopyTo(body);
            // An answer cut short is no answer
            if (response.ContentLength > body.Length) throw new IOException();
            return body.ToArray();
        }

        private static RelayException RefusalOf(HttpWebResponse response)
        {
            string reason = null;
            try
            {
                string body = Utf8.TextOf(BodyOf(response));
                reason = Json.StringOf(Json.At(Json.MembersOf(body), "error", "message"));
            }
            catch (IOException)
            {
                // The status says enough
            }
            catch (WebException)
            {
                // The same
            }
            string status = ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture);
            return new RelayException("MZ Plugin Studio refused the message (HTTP " + status + ")"
                + (reason == null ? "." : ": " + reason));
        }

        private void KeepVersion(byte[] answer)
        {
            string agreed = Json.StringOf(
                Json.At(Json.MembersOf(Utf8.TextOf(answer)), "result", "protocolVersion"));
            if (agreed != null && ProtocolVersion.IsMatch(agreed)) version = agreed;
        }

        /// <summary>The id as the client wrote it, or null when it is none that can be answered</summary>
        private static string IdOf(Dictionary<string, string> message)
        {
            string id = Json.At(message, "id");
            bool isUsable = id != null && (id[0] == '"' || id[0] == '-' || char.IsDigit(id[0]));
            return isUsable ? id : null;
        }

        private static string ErrorLine(string id, string reason)
        {
            return "{\"jsonrpc\":\"2.0\"," + (id == null ? "" : "\"id\":" + id + ",")
                + "\"error\":{\"code\":-32000,\"message\":" + Json.Quoted(reason) + "}}";
        }

        private void WriteLine(byte[] body)
        {
            var line = new byte[body.Length + 1];
            // JSON has a line break only where a space does as well
            for (int at = 0; at < body.Length; at++)
            {
                line[at] = body[at] == '\n' || body[at] == '\r' ? (byte)' ' : body[at];
            }
            line[body.Length] = (byte)'\n';
            output.Write(line, 0, line.Length);
            output.Flush();
        }
    }

    /// <summary>What the app's settings file says of its server, read again for each message</summary>
    internal sealed class ServerSettings
    {
        private const string SettingsFile = "mcp-server.json";
        private const string EnabledField = "enabled";
        private const string PortField = "port";
        private const string KeyField = "key";
        private const string PidField = "pid";
        private const string PidCreatedAtField = "pidCreatedAt";

        private const string Missing =
            "The MCP server of MZ Plugin Studio has never been turned on, or the app's data folder is another one. Turn the server on in the app's Settings, then use its Copy Connection for the command that starts this program.";
        private const string Unreadable =
            "The MCP settings of MZ Plugin Studio cannot be read. Turn its MCP server off and on again in the app's Settings.";
        private const string Off =
            "The MCP server of MZ Plugin Studio is off. Turn it on in the app's Settings.";

        private static readonly Regex AccessKey = new Regex(@"\A[0-9a-f]{64}\z");

        public string Key { get; private set; }

        public int Port { get; private set; }

        public uint Pid { get; private set; }

        /// <summary>When that process was created, in milliseconds since 1970; 0 when the file does not say</summary>
        public long PidCreatedAt { get; private set; }

        public static ServerSettings Read(string folder)
        {
            Dictionary<string, string> fields = Json.MembersOf(Utf8.TextOf(BytesOf(folder)));
            string enabled = Json.At(fields, EnabledField);
            string key = Json.StringOf(Json.At(fields, KeyField));
            bool isWhole = (enabled == "true" || enabled == "false") && key != null && AccessKey.IsMatch(key);
            if (!isWhole) throw new RelayException(Unreadable);
            if (enabled == "false") throw new RelayException(Off);
            long port = NumberOf(fields, PortField);
            long pid = NumberOf(fields, PidField);
            if (port > IPEndPoint.MaxPort || pid > uint.MaxValue) throw new RelayException(Unreadable);
            // The app names both while it listens, and takes the process out when it stops
            if (port == 0 || pid == 0) throw new RelayException(PortOwner.NotListening);
            return new ServerSettings
            {
                Key = key,
                Port = (int)port,
                Pid = (uint)pid,
                PidCreatedAt = NumberOf(fields, PidCreatedAtField)
            };
        }

        /// <summary>A field's whole number, or 0 when the file does not have the field</summary>
        private static long NumberOf(Dictionary<string, string> fields, string name)
        {
            string text = Json.At(fields, name);
            long number = 0;
            bool isRead = text == null
                || long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out number);
            if (!isRead) throw new RelayException(Unreadable);
            return number;
        }

        private static byte[] BytesOf(string folder)
        {
            try
            {
                // Shared in every way, so that the app can replace the file meanwhile
                const FileShare Shared = FileShare.ReadWrite | FileShare.Delete;
                string file = Path.Combine(folder, SettingsFile);
                using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, Shared))
                {
                    var bytes = new MemoryStream();
                    stream.CopyTo(bytes);
                    return bytes.ToArray();
                }
            }
            catch (FileNotFoundException)
            {
                throw new RelayException(Missing);
            }
            catch (DirectoryNotFoundException)
            {
                throw new RelayException(Missing);
            }
            catch (IOException)
            {
                throw new RelayException(Unreadable);
            }
            catch (UnauthorizedAccessException)
            {
                throw new RelayException(Unreadable);
            }
        }
    }

    /// <summary>Which process answers on a port of this computer, asked of the system</summary>
    internal static class PortOwner
    {
        public const string NotListening =
            "MZ Plugin Studio is not running, or its MCP server is not listening. Start the app; if it runs, turn its MCP server off and on again in Settings.";
        private const string Stranger =
            "Another program has the port of MZ Plugin Studio's MCP server, so nothing was sent to it. Start the app again; if its Settings then say that the port is not available, choose New Port there.";
        private const string Unknown =
            "It is not certain that the program on the port of MZ Plugin Studio's MCP server is the app, so nothing was sent to it.";

        private const int InterNetwork = 2;
        private const int ListenersWithOwner = 3;
        private const uint BufferTooSmall = 122;
        private const int RowBytes = 24;
        private const uint QueryLimitedInformation = 0x1000;
        // Windows counts in units of 100 nanoseconds, from 1601
        private const long UnitsPerMillisecond = 10000;
        private const long UnitsBefore1970 = 116444736000000000;

        /// <summary>Refuses unless the app's process, and no other, listens on its port of 127.0.0.1</summary>
        public static void Check(ServerSettings settings)
        {
            // Open until the end, as Windows gives the number of an open process to no other one
            IntPtr process = OpenProcess(QueryLimitedInformation, false, settings.Pid);
            try
            {
                CheckListener(settings.Port, settings.Pid);
                // An app that ended leaves its number in the file, and another program may have it now
                long createdAt = CreatedAt(process);
                if (createdAt == 0 || settings.PidCreatedAt == 0) throw new RelayException(Unknown);
                if (createdAt != settings.PidCreatedAt) throw new RelayException(Stranger);
            }
            finally
            {
                if (process != IntPtr.Zero) CloseHandle(process);
            }
        }

        /// <summary>When a process was created, as the app writes it, or 0 when Windows does not say</summary>
        private static long CreatedAt(IntPtr process)
        {
            long created;
            long exited;
            long inKernel;
            long inUser;
            if (process == IntPtr.Zero) return 0;
            if (!GetProcessTimes(process, out created, out exited, out inKernel, out inUser)) return 0;
            return (created - UnitsBefore1970) / UnitsPerMillisecond;
        }

        private static void CheckListener(int port, uint pid)
        {
            byte[] table = Listeners();
            int rows = BitConverter.ToInt32(table, 0);
            bool isFound = false;
            for (int row = 0; row < rows; row++)
            {
                // Its state, local address, local port, remote address, remote port and owner
                int at = 4 + row * RowBytes;
                bool isLoopback = new IPAddress(BitConverter.ToUInt32(table, at + 4)).Equals(IPAddress.Loopback);
                // The port is in network order
                if (!isLoopback || (table[at + 8] << 8 | table[at + 9]) != port) continue;
                if (BitConverter.ToUInt32(table, at + 20) != pid) throw new RelayException(Stranger);
                isFound = true;
            }
            if (!isFound) throw new RelayException(NotListening);
        }

        private static byte[] Listeners()
        {
            int size = 0;
            byte[] table = null;
            uint result;
            do
            {
                // The table may grow between the call that asks for its size and the next
                result = GetExtendedTcpTable(table, ref size, false, InterNetwork, ListenersWithOwner, 0);
                if (result == BufferTooSmall) table = new byte[size];
            }
            while (result == BufferTooSmall);
            if (result != 0 || table == null) throw new RelayException(Unknown);
            return table;
        }

        [DllImport("iphlpapi.dll")]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern uint GetExtendedTcpTable(
            byte[] table, ref int size, bool isSorted, int family, int tableClass, uint reserved);

        [DllImport("kernel32.dll")]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern IntPtr OpenProcess(uint access, bool isInherited, uint pid);

        [DllImport("kernel32.dll")]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern bool GetProcessTimes(
            IntPtr process, out long created, out long exited, out long inKernel, out long inUser);

        [DllImport("kernel32.dll")]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern bool CloseHandle(IntPtr handle);
    }

    internal static class Utf8
    {
        private static readonly UTF8Encoding Strict = new UTF8Encoding(false, true);

        /// <summary>The text of `bytes`, or null when they are not UTF-8</summary>
        public static string TextOf(byte[] bytes)
        {
            try
            {
                return Strict.GetString(bytes);
            }
            catch (DecoderFallbackException)
            {
                return null;
            }
        }

        public static byte[] BytesOf(string text)
        {
            return Encoding.UTF8.GetBytes(text);
        }
    }

    /// <summary>
    /// Reads the members of a JSON object, each value left as the text it was. No reader that
    /// Windows has keeps both `id` and `ID`. It never calls itself, so no depth of nesting ends
    /// the program.
    /// </summary>
    internal sealed class Json
    {
        private static readonly Regex Scalar =
            new Regex(@"\G(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)");

        private readonly string text;
        private int at;

        private Json(string text)
        {
            this.text = text;
        }

        /// <summary>
        /// The object's members, the last of each name as in JavaScript; null when `text` is null
        /// or not one JSON object
        /// </summary>
        public static Dictionary<string, string> MembersOf(string text)
        {
            if (text == null) return null;
            try
            {
                return new Json(text).ReadObject();
            }
            catch (FormatException)
            {
                return null;
            }
        }

        /// <summary>The text of the value under these names, one inside the other, or null</summary>
        public static string At(Dictionary<string, string> members, params string[] names)
        {
            string value = null;
            for (int depth = 0; depth < names.Length; depth++)
            {
                if (depth > 0) members = MembersOf(value);
                if (members == null || !members.TryGetValue(names[depth], out value)) return null;
            }
            return value;
        }

        /// <summary>The string a value is, or null when it is none</summary>
        public static string StringOf(string value)
        {
            return value != null && value[0] == '"' ? new Json(value).ReadString() : null;
        }

        public static string Quoted(string value)
        {
            var quoted = new StringBuilder("\"");
            foreach (char letter in value)
            {
                if (letter == '"' || letter == '\\') quoted.Append('\\').Append(letter);
                else if (letter < ' ') quoted.Append("\\u").Append(((int)letter).ToString("x4", CultureInfo.InvariantCulture));
                else quoted.Append(letter);
            }
            return quoted.Append('"').ToString();
        }

        private Dictionary<string, string> ReadObject()
        {
            var members = new Dictionary<string, string>(StringComparer.Ordinal);
            Expect('{');
            if (!TryTake('}'))
            {
                do
                {
                    string name = ReadName();
                    SkipSpace();
                    int start = at;
                    SkipValue();
                    members[name] = text.Substring(start, at - start);
                }
                while (TryTake(','));
                Expect('}');
            }
            SkipSpace();
            if (at != text.Length) throw new FormatException();
            return members;
        }

        private void SkipValue()
        {
            var closers = new Stack<char>();
            do
            {
                // A value starts here
                if (TryTake('{'))
                {
                    closers.Push('}');
                    if (!TryClose(closers))
                    {
                        ReadName();
                        continue;
                    }
                }
                else if (TryTake('['))
                {
                    closers.Push(']');
                    if (!TryClose(closers)) continue;
                }
                else if (at < text.Length && text[at] == '"')
                {
                    ReadString();
                }
                else
                {
                    Match scalar = Scalar.Match(text, at);
                    if (!scalar.Success) throw new FormatException();
                    at += scalar.Length;
                }
                // It ended, and with it each object and array it was the last value of
                while (closers.Count > 0 && TryClose(closers))
                {
                }
                if (closers.Count == 0) return;
                Expect(',');
                if (closers.Peek() == '}') ReadName();
            }
            while (true);
        }

        private bool TryClose(Stack<char> closers)
        {
            if (!TryTake(closers.Peek())) return false;
            closers.Pop();
            return true;
        }

        private string ReadName()
        {
            SkipSpace();
            string name = ReadString();
            Expect(':');
            return name;
        }

        private string ReadString()
        {
            var value = new StringBuilder();
            if (Next() != '"') throw new FormatException();
            for (char letter = Next(); letter != '"'; letter = Next())
            {
                if (letter < ' ') throw new FormatException();
                value.Append(letter == '\\' ? ReadEscape() : letter);
            }
            return value.ToString();
        }

        private char ReadEscape()
        {
            const string Marks = "\"\\/bfnrt";
            const string Letters = "\"\\/\b\f\n\r\t";
            char mark = Next();
            int known = Marks.IndexOf(mark);
            if (known >= 0) return Letters[known];
            ushort code = 0;
            bool isRead = mark == 'u' && at + 4 <= text.Length
                && ushort.TryParse(text.Substring(at, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code);
            if (!isRead) throw new FormatException();
            at += 4;
            return (char)code;
        }

        private char Next()
        {
            if (at >= text.Length) throw new FormatException();
            return text[at++];
        }

        private void Expect(char mark)
        {
            if (!TryTake(mark)) throw new FormatException();
        }

        private bool TryTake(char mark)
        {
            SkipSpace();
            if (at >= text.Length || text[at] != mark) return false;
            at++;
            return true;
        }

        private void SkipSpace()
        {
            while (at < text.Length && " \t\r\n".IndexOf(text[at]) >= 0) at++;
        }
    }
}
