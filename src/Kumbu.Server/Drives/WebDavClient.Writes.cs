// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace Kumbu.Server.Drives;

/// <summary>What a PUT or DELETE was answered. <see cref="Status"/> null: no answer came, and whether the write was made
/// is unknown. <see cref="ETag"/>: a strong one the answer gave the file written. Nothing here says a write wasn't made; only looking at the file does (writing to drives design §4).</summary>
public readonly record struct DavWrite(int? Status, string? ETag = null)
{
    public bool Succeeded => Status is 200 or 201 or 204;
}

/// <summary>A file as <see cref="WebDavClient.GetForKeepingAsync"/> alone gives it: the content of <see cref="State"/>, whole or refused as it
/// is read, with a strong ETag that a write can rest on. Only this can be kept.</summary>
public sealed class WholeFile : IAsyncDisposable
{
    private readonly DavFile _file;

    internal WholeFile(Uri address, DavEntry state, DavFile file) => (Address, State, _file) = (address, state, file);

    public Uri Address { get; }

    public DavEntry State { get; }

    public Stream Content => _file.Content;

    public ValueTask DisposeAsync() => _file.DisposeAsync();
}

/// <summary>What the check of a server's conditions found (writing to drives design §6). <see cref="Failed"/>: the step
/// that went wrong, null when all held. <see cref="LeftBehind"/>: the test file could not be removed again.</summary>
public sealed record ConditionCheck(string? Failed, bool LeftBehind)
{
    /// <summary>The folder takes no new file: another may.</summary>
    public const string NotCreated = "not-created";

    public const string NoStrongETag = "no-strong-etag";

    /// <summary>The time a file was changed isn't by the clock the server tells: a fresh change can't be told from an old one
    /// (<see cref="WebDavClient.FreshlyChanged"/>).</summary>
    public const string ClocksDiffer = "clocks-differ";

    public const string CreateOverwrites = "create-overwrites";
    public const string ReplaceRefused = "replace-refused";
    public const string ETagStays = "etag-stays";
    public const string ReplaceIgnoresETag = "replace-ignores-etag";
    public const string DeleteIgnoresETag = "delete-ignores-etag";
    public const string WritesAnyway = "writes-anyway";
    public const string DeleteRefused = "delete-refused";

    public bool Passed => Failed is null;
}

/// <summary>
/// The writes (writing to drives design §3, ADR 0209). Each carries a condition, and the types say which: a new file goes
/// with <c>If-None-Match: *</c>, a replacement or deletion with the ETag inside a <see cref="KeptVersion"/>. The one request
/// that takes an ETag as text is private, for these three and the check of a server's conditions. Only
/// <c>DriveWriter</c> may call them (a test holds that).
/// </summary>
public sealed partial class WebDavClient
{
    /// <summary>A written body must move at least this often, and the answer may take <see cref="WriteAnswer"/> after its
    /// last byte: a server stores a large file before it answers.</summary>
    public static readonly TimeSpan WriteStall = TimeSpan.FromSeconds(30), WriteAnswer = TimeSpan.FromMinutes(2);

    /// <summary>A file being kept is read within this in all: the chunks of a version without its head are swept away after
    /// a day.</summary>
    public static readonly TimeSpan KeepDeadline = TimeSpan.FromHours(2);

    /// <summary>A write that rests on a kept version ends within this in all, broken off if need be before its last part went:
    /// after <see cref="KeptVersions.Busy"/> the version could be deleted.</summary>
    public static readonly TimeSpan KeptWrite = TimeSpan.FromMinutes(8);

    /// <summary>The tests' way to shorter waits.</summary>
    internal TimeSpan WriteStallTimeout { get; init; } = WriteStall;

    /// <inheritdoc cref="WriteStallTimeout"/>
    internal TimeSpan WriteAnswerTimeout { get; init; } = WriteAnswer;

    /// <inheritdoc cref="WriteStallTimeout"/>
    internal TimeSpan KeptWriteTimeout { get; init; } = KeptWrite;

    /// <summary>A file changed less than this before it is read may change again without a new ETag, as an ETag may be made of
    /// the size and the time in whole seconds: it is no proof yet of what a later write meets (RFC 9110 §8.8.2.2).</summary>
    public static readonly TimeSpan FreshlyChanged = TimeSpan.FromSeconds(2);

    private static readonly TimeSpan Second = TimeSpan.FromSeconds(1);

    /// <summary>How long is waited, once, for the ETag of a freshly changed file to hold (<see cref="FreshlyChanged"/>), and
    /// by the check for a weak one to become strong, as Apache's does within a second.</summary>
    internal TimeSpan ETagSettles { get; init; } = TimeSpan.FromSeconds(3);

    /// <summary>The file or folder at <paramref name="path"/> as the server has it now; null: it has none, though the drive's
    /// address still answers. Where that answers 404 too, nothing is known of the file.</summary>
    public async Task<DavEntry?> StateAsync(Uri address, DriveCredentials c, string path, CancellationToken ct, bool folder = false)
    {
        var (url, own) = Target(address, path, folder);
        try
        {
            return (await PropfindAsync(address, url, c, "0", ct)).FirstOrDefault(e => e.Path == own) ?? throw NotWebDav();
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            await PropfindAsync(address, Target(address, "/", folder: true).Url, c, "0", ct);
            return null;
        }
    }

    /// <summary>The file of <paramref name="state"/>, to be kept before it is replaced or deleted. It is that file whole or a
    /// refusal: only a 200 with that very ETag will do, and a body of another length than the state's is refused, at the
    /// latest when it ends. A file changed a moment ago is read again after <see cref="ETagSettles"/>, so that any change
    /// after this one has another ETag; without the server's own times that can't be told, and the file stays read-only.</summary>
    public async Task<WholeFile> GetForKeepingAsync(Uri address, DriveCredentials c, DavEntry state, long maxBytes, CancellationToken ct)
    {
        for (var again = false; ; again = true)
        {
            var (file, date, modified) = await ReadWholeAsync(address, c, state, maxBytes, ct);
            // One clock tells both (the check saw to that), so a time ahead of it was set by a client and is no fresh change.
            if (date is { } d && modified is { } m && (d - m).Duration() >= FreshlyChanged) return new WholeFile(address, state, file);
            await file.DisposeAsync();
            if (date is null || modified is null) throw NotWritable();
            if (again) throw Changed();
            await Task.Delay(ETagSettles, ct);
        }
    }

    private async Task<(DavFile File, DateTimeOffset? Date, DateTimeOffset? Modified)> ReadWholeAsync(Uri address, DriveCredentials c, DavEntry state, long maxBytes, CancellationToken ct)
    {
        if (state is not { IsFolder: false, StrongETag: { } etag, Size: { } size and >= 0 }) throw NotWritable();
        if (size > maxBytes) throw FileTooLarge(maxBytes);
        var (url, _) = Target(address, state.Path, folder: false);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        var response = await SendAsync(request, c, ct);
        try
        {
            // Another success (a part, a proxy's rewrite) isn't the file as it is.
            if (response is { IsSuccessStatusCode: true, StatusCode: not HttpStatusCode.OK }) throw NotWritable();
            if (response.StatusCode != HttpStatusCode.OK) throw Failed((int)response.StatusCode);
            var sent = SentETag(response);
            if (Strong(sent) is null) throw NotWritable();
            var length = response.Content.Headers.ContentLength;
            if (sent != etag || (length is not null && length != size)) throw Changed();
            var file = new DavFile(response, new DriveStream(await response.Content.ReadAsStreamAsync(ct), size, Timeout, Changed, KeepDeadline, exact: size))
            {
                ETag = etag,
                StrongETag = etag,
                Length = size,
                ContentType = response.Content.Headers.ContentType?.MediaType,
            };
            return (file, response.Headers.Date, response.Content.Headers.LastModified);
        }
        catch
        {
            response.Dispose();
            throw;
        }
    }

    /// <summary>Makes a new file of <paramref name="length"/> bytes, never over an existing one.</summary>
    public Task<DavWrite> CreateFileAsync(Uri address, DriveCredentials c, string path, Stream content, long length, CancellationToken ct) =>
        WriteAsync(HttpMethod.Put, address, c, path, Condition.New, content, length, ct);

    /// <summary>Replaces the file <paramref name="kept"/> holds, if it is still that one.</summary>
    public Task<DavWrite> ReplaceFileAsync(DriveCredentials c, KeptVersion kept, ReadOnlyMemory<byte> content, CancellationToken ct) =>
        PutAsync(kept.Address, c, kept.Path, Condition.Still(kept.Take()), content, ct, KeptWriteTimeout);

    /// <summary>Deletes the file <paramref name="kept"/> holds, if it is still that one.</summary>
    public Task<DavWrite> DeleteFileAsync(DriveCredentials c, KeptVersion kept, CancellationToken ct) =>
        DeleteAsync(kept.Address, c, kept.Path, Condition.Still(kept.Take()), ct, KeptWriteTimeout);

    /// <summary>
    /// Tries, on a file of its own in <paramref name="folder"/>, whether the server honours the conditions the writes rest on
    /// (writing to drives design §6, ADR 0210): a write with a wrong one must be answered 412 and change nothing. The file's
    /// name is random and goes to <paramref name="named"/> before the file is made, so it can be found after a crash. It is
    /// touched only if the server said it made it. A server that stops answering, or answers that it can't just now, is a
    /// <see cref="DriveException"/> and no verdict; after any exception the file may be left behind.
    /// </summary>
    public async Task<ConditionCheck> CheckConditionsAsync(Uri address, DriveCredentials c, string folder, Func<string, Task> named, CancellationToken ct)
    {
        var path = $"{(folder == "/" ? "" : folder)}/kumbu-check-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8))}.txt";
        // The first two are of one length, so an ETag made of a size and a time in whole seconds shows itself.
        byte[] first = Encoding.UTF8.GetBytes("Kumbu² checks whether this server takes changes safely. You can delete this file. 1\n"),
            second = Encoding.UTF8.GetBytes("Kumbu² checks whether this server takes changes safely. You can delete this file. 2\n"),
            third = [.. second, .. "This must never be stored.\n"u8];

        await named(path);
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        if (Answered(await PutAsync(address, c, path, Condition.New, first, ct)).Status is var made and not 201)
            // Accepted for later (202), it may still come.
            return new ConditionCheck(ConditionCheck.NotCreated, LeftBehind: await StateAsync(address, c, path, ct) is not null || made == 202);

        string? failed;
        var timely = false;
        try
        {
            failed = await StepsAsync();
        }
        catch
        {
            await RemovedAsync();
            throw;
        }

        return new ConditionCheck(failed, LeftBehind: !await RemovedAsync());

        async Task<string?> StepsAsync()
        {
            if (await SettledAsync() is not { } old) return ConditionCheck.NoStrongETag;
            if (!timely) return ConditionCheck.ClocksDiffer;
            if (!Refused(await PutAsync(address, c, path, Condition.New, third, ct))) return ConditionCheck.CreateOverwrites;
            if (!Answered(await PutAsync(address, c, path, Condition.Still(old), second, ct)).Succeeded) return ConditionCheck.ReplaceRefused;
            if (await SettledAsync() is not { } current) return ConditionCheck.NoStrongETag;
            if (current == old) return ConditionCheck.ETagStays;
            if (!Refused(await PutAsync(address, c, path, Condition.Still(old), third, ct))) return ConditionCheck.ReplaceIgnoresETag;
            if (!Refused(await DeleteAsync(address, c, path, Condition.Still(old), ct))) return ConditionCheck.DeleteIgnoresETag;
            if (await StateAsync(address, c, path, ct) is not { } state || state.StrongETag != current || state.Size != second.Length) return ConditionCheck.WritesAnyway;
            await using (var file = (await ReadWholeAsync(address, c, state, second.Length, ct)).File)
            {
                var stored = new MemoryStream();
                await file.Content.CopyToAsync(stored, ct);
                if (!stored.ToArray().AsSpan().SequenceEqual(second)) return ConditionCheck.WritesAnyway;
            }

            return Answered(await DeleteAsync(address, c, path, Condition.Still(current), ct)).Succeeded && await StateAsync(address, c, path, ct) is null
                ? null : ConditionCheck.DeleteRefused;
        }

        // The file's strong ETag, the same in a listing and with the file itself, as keeping needs it.
        async Task<string?> SettledAsync()
        {
            for (var again = false; ; again = true)
            {
                if (await StateAsync(address, c, path, ct) is { StrongETag: { } etag, Size: not null } state)
                {
                    try
                    {
                        var (file, date, modified) = await ReadWholeAsync(address, c, state, MaxListingBytes, ct);
                        await file.DisposeAsync();
                        // Changed since the check began, give or take the whole second both times are cut to.
                        timely = date - modified is { } age && age >= -Second && age <= System.Diagnostics.Stopwatch.GetElapsedTime(started) + Second;
                        return etag;
                    }
                    catch (DriveException e) when (e.Code is DriveException.Changed or DriveException.NotWritable)
                    {
                    }
                }

                if (again) return null;
                await Task.Delay(ETagSettles, ct);
            }
        }

        // Only a success shows that a condition was ignored; a third answer shows nothing.
        static bool Refused(DavWrite write) => Answered(write).Status switch
        {
            412 => true,
            >= 200 and < 300 => false,
            var status => throw new DriveException(DriveException.Unreachable, $"The server answered a test of its conditions with an error ({status}), so nothing can be said about them. Try again later."),
        };

        // The answer, where it says something of the server and not of the moment.
        static DavWrite Answered(DavWrite write) => write.Status switch
        {
            null => throw new DriveException(DriveException.Unreachable, Unreachable),
            401 => throw new DriveException(DriveException.Unauthorised, "The server refused the username or password."),
            >= 300 and < 400 => throw new DriveException(DriveException.Redirect, "The server sends this file elsewhere, and Kumbu² follows no redirects."),
            408 or 423 or 425 or 429 or >= 500 => throw new DriveException(DriveException.Unreachable, $"The server answered with an error ({write.Status}). Try again later."),
            _ => write,
        };

        // Whatever a failed check left goes, by its current ETag where it has one: the file is the check's own.
        async Task<bool> RemovedAsync()
        {
            using var limit = new CancellationTokenSource(Timeout * ListingReads);
            try
            {
                if (await StateAsync(address, c, path, limit.Token) is not { } state) return true;
                await DeleteAsync(address, c, path, state.StrongETag is { } etag ? Condition.Still(etag) : Condition.OwnFile, limit.Token);
                return await StateAsync(address, c, path, limit.Token) is null;
            }
            catch (Exception e) when (e is DriveException or OperationCanceledException)
            {
                return false;
            }
        }
    }

    private Task<DavWrite> PutAsync(Uri address, DriveCredentials c, string path, Condition condition, ReadOnlyMemory<byte> content, CancellationToken ct, TimeSpan? deadline = null) =>
        WriteAsync(HttpMethod.Put, address, c, path, condition, new MemoryStream(content.ToArray(), writable: false), content.Length, ct, deadline);

    // With an empty body, which is what keeps the runtime from sending it again.
    private Task<DavWrite> DeleteAsync(Uri address, DriveCredentials c, string path, Condition condition, CancellationToken ct, TimeSpan? deadline = null) =>
        WriteAsync(HttpMethod.Delete, address, c, path, condition, Stream.Null, 0, ct, deadline);

    /// <summary>The condition a write goes with. There is no write without one.</summary>
    private readonly record struct Condition
    {
        private Condition(string header, string value) => (Header, Value) = (header, value);

        public string Header { get; }

        public string Value { get; }

        /// <summary>No file is there yet.</summary>
        public static Condition New { get; } = new("If-None-Match", "*");

        /// <summary>Whatever is there: only for the check's own file, on a server that gives it no strong ETag.</summary>
        public static Condition OwnFile { get; } = new("If-Match", "*");

        /// <summary>The file is still the one with this ETag.</summary>
        public static Condition Still(string etag) => new("If-Match", Strong(etag) ?? throw new ArgumentException("No write rests on such an ETag.", nameof(etag)));
    }

    /// <summary>Sends one write with its condition, once. Whatever goes wrong from there on, the content's own failure and the
    /// caller's cancelling included, is "no answer": the server may have made the write, and only looking tells. Every
    /// status is the caller's to judge, a redirect's too, which is not followed.</summary>
    private async Task<DavWrite> WriteAsync(
        HttpMethod method, Uri address, DriveCredentials c, string path, Condition condition, Stream content, long length, CancellationToken ct, TimeSpan? deadline = null)
    {
        var (url, own) = Target(address, path, folder: false);
        if (own == "/") throw new ArgumentException("The drive itself is no file.", nameof(path));
        ct.ThrowIfCancellationRequested();
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        if (deadline is { } most) limit.CancelAfter(most);
        using var wait = CancellationTokenSource.CreateLinkedTokenSource(limit.Token);
        using var request = new HttpRequestMessage(method, url);
        Prepare(request, c);
        request.Headers.Add(condition.Header, condition.Value);
        request.Content = new OnceContent(content, length, () => wait.CancelAfter(WriteStallTimeout), () => wait.CancelAfter(WriteAnswerTimeout));
        if (method == HttpMethod.Put) request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");

        using var client = http.CreateClient(WebDavServices.HttpClientName);
        wait.CancelAfter(WriteStallTimeout);
        try
        {
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, wait.Token);
            log.LogInformation("WebDAV {Method}: {Status}", method.Method, (int)response.StatusCode);
            return new DavWrite((int)response.StatusCode, Strong(SentETag(response)));
        }
        catch (Exception e)
        {
            // The type only: a runtime's message may carry the address.
            log.LogInformation("WebDAV {Method} failed with {Exception}", method.Method, e.GetType().Name);
            return new DavWrite(null);
        }
    }

    /// <summary>An ETag header exactly as sent; null for none, or for more than one.</summary>
    private static string? SentETag(HttpResponseMessage response) =>
        response.Headers.NonValidated.TryGetValues("ETag", out var values) && values.Count == 1 ? values.ToString() : null;

    /// <summary>The ETag, if it is one strong, quoted tag of plain characters; <c>W/"…"</c>, <c>*</c>, a list and an unquoted
    /// value aren't, and a write can't rest on them.</summary>
    internal static string? Strong(string? etag) =>
        etag is { Length: > 2 and <= MaxETag } && etag[0] == '"' && etag[^1] == '"'
        && etag.AsSpan(1, etag.Length - 2).IndexOfAnyExcept(Visible) < 0 ? etag : null;

    // RFC 9110's etagc without the bytes above ASCII, which headers and XML may write differently.
    private static readonly System.Buffers.SearchValues<char> Visible =
        System.Buffers.SearchValues.Create([.. Enumerable.Range('!', '~' - '!' + 1).Select(c => (char)c).Where(c => c != '"')]);

    internal static DriveException NotWritable() =>
        new(DriveException.NotWritable, "The server doesn't say reliably which version of this file it holds, so Kumbu² leaves it read-only.");

    internal static DriveException Changed() =>
        new(DriveException.Changed, "This file changed on the server meanwhile.");

    /// <summary>A body of exactly the length it declares, sent once: the runtime can't send it again on a second connection.
    /// Its last part goes only when the source has ended, at that length and without an error, so the server never holds a
    /// complete body of a source that broke off or runs over.</summary>
    private sealed class OnceContent : HttpContent
    {
        private readonly Stream _content;
        private readonly long _length;
        private readonly Action _moved, _done;
        private int _sent;

        public OnceContent(Stream content, long length, Action moved, Action done)
        {
            (_content, _length, _moved, _done) = (content, length, moved, done);
            Headers.ContentLength = length;
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => SerializeToStreamAsync(stream, context, CancellationToken.None);

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken ct)
        {
            if (Interlocked.Exchange(ref _sent, 1) != 0) throw new IOException("A write is sent once.");
            byte[] held = new byte[81920], next = new byte[81920];
            var holds = await _content.ReadAsync(held, ct);
            var total = (long)holds;
            while (holds > 0)
            {
                var read = await _content.ReadAsync(next, ct);
                if ((total += read) > _length) throw new IOException("The content is longer than it said.");
                if (read == 0) break;
                await stream.WriteAsync(held.AsMemory(0, holds), ct);
                _moved();
                (held, next, holds) = (next, held, read);
            }

            if (total != _length) throw new IOException("The content is not as long as it said.");
            await stream.WriteAsync(held.AsMemory(0, holds), ct);
            _done();
        }

        protected override bool TryComputeLength(out long length)
        {
            length = _length;
            return true;
        }
    }
}
