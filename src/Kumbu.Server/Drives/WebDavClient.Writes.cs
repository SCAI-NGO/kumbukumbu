// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace Kumbu.Server.Drives;

/// <summary>What a PUT or DELETE was answered. <see cref="Status"/> null: no answer came, and whether the write was made
/// is unknown. Nothing here says a write wasn't made; only looking at the file does (writing to drives design §4).</summary>
public readonly record struct DavWrite(int? Status)
{
    public bool Succeeded => Status is 200 or 201 or 204;
}

/// <summary>What the check of a server's conditions found (writing to drives design §6). <see cref="Failed"/>: the step
/// that went wrong, null when all held. <see cref="LeftBehind"/>: the test file could not be removed again.</summary>
public sealed record ConditionCheck(string? Failed, bool LeftBehind)
{
    /// <summary>The folder takes no new file: another may.</summary>
    public const string NotCreated = "not-created";

    public const string NoStrongETag = "no-strong-etag";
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

    /// <summary>The tests' way to shorter waits.</summary>
    internal TimeSpan WriteStallTimeout { get; init; } = WriteStall;

    /// <inheritdoc cref="WriteStallTimeout"/>
    internal TimeSpan WriteAnswerTimeout { get; init; } = WriteAnswer;

    /// <summary>How long the check waits for a weak ETag to become strong: Apache calls the ETag of a file changed within the
    /// last second weak.</summary>
    internal TimeSpan ETagSettles { get; init; } = TimeSpan.FromSeconds(3);

    /// <summary>The file or folder at <paramref name="path"/> as the server has it now; null: it has none.</summary>
    public async Task<DavEntry?> StateAsync(Uri address, DriveCredentials c, string path, CancellationToken ct)
    {
        var (url, own) = Target(address, path, folder: false);
        try
        {
            return (await PropfindAsync(address, url, c, "0", ct)).FirstOrDefault(e => e.Path == own) ?? throw NotWebDav();
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            return null;
        }
    }

    /// <summary>The file of <paramref name="state"/>, to be kept before it is replaced or deleted. It is that file whole or a
    /// refusal: only a 200 with that very ETag will do, and a body of another length than the state's is refused, at the
    /// latest when it ends.</summary>
    public async Task<DavFile> GetForKeepingAsync(Uri address, DriveCredentials c, DavEntry state, long maxBytes, CancellationToken ct)
    {
        if (state is not { IsFolder: false, StrongETag: { } etag, Size: { } size and >= 0 }) throw NotWritable();
        if (size > maxBytes) throw FileTooLarge(maxBytes);
        var (url, _) = Target(address, state.Path, folder: false);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        var response = await SendAsync(request, c, ct);
        try
        {
            if (response.StatusCode != HttpStatusCode.OK) throw Failed((int)response.StatusCode);
            var sent = SentETag(response);
            if (Strong(sent) is null) throw NotWritable();
            var length = response.Content.Headers.ContentLength;
            if (sent != etag || (length is not null && length != size)) throw Changed();
            return new DavFile(response, new DriveStream(await response.Content.ReadAsStreamAsync(ct), size, Timeout, Changed, KeepDeadline, exact: size))
            {
                ETag = etag,
                Length = size,
                ContentType = response.Content.Headers.ContentType?.MediaType,
            };
        }
        catch
        {
            response.Dispose();
            throw;
        }
    }

    /// <summary>Makes a new file of <paramref name="length"/> bytes, never over an existing one.</summary>
    public Task<DavWrite> CreateFileAsync(Uri address, DriveCredentials c, string path, Stream content, long length, CancellationToken ct) =>
        WriteAsync(HttpMethod.Put, address, c, path, ifMatch: null, content, length, ct);

    /// <summary>Replaces the file <paramref name="kept"/> holds, if it is still that one.</summary>
    public Task<DavWrite> ReplaceFileAsync(Uri address, DriveCredentials c, KeptVersion kept, ReadOnlyMemory<byte> content, CancellationToken ct) =>
        PutAsync(address, c, kept.Path, kept.ETag, content, ct);

    /// <summary>Deletes the file <paramref name="kept"/> holds, if it is still that one.</summary>
    public Task<DavWrite> DeleteFileAsync(Uri address, DriveCredentials c, KeptVersion kept, CancellationToken ct) =>
        WriteAsync(HttpMethod.Delete, address, c, kept.Path, kept.ETag, null, 0, ct);

    /// <summary>
    /// Tries, on a file of its own in <paramref name="folder"/>, whether the server honours the conditions the writes rest on
    /// (writing to drives design §6, ADR 0210): a write with a wrong one must be answered 412 and change nothing. The file's
    /// name is random and goes to <paramref name="named"/> before the file is made, so it can be found after a crash. It is
    /// touched only if the server said it made it. A server that stops answering is a <see cref="DriveException"/>.
    /// </summary>
    public async Task<ConditionCheck> CheckConditionsAsync(Uri address, DriveCredentials c, string folder, Func<string, Task> named, CancellationToken ct)
    {
        var path = $"{(folder == "/" ? "" : folder)}/kumbu-check-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8))}.txt";
        byte[] first = Encoding.UTF8.GetBytes("Kumbu² checks whether this server takes changes safely. You can delete this file.\n"),
            second = [.. first, .. "Second version.\n"u8], third = [.. second, .. "This must never be stored.\n"u8];

        await named(path);
        var made = await PutAsync(address, c, path, null, first, ct);
        if (made.Status is null) throw new DriveException(DriveException.Unreachable, Unreachable);
        if (made.Status != 201) return new ConditionCheck(ConditionCheck.NotCreated, LeftBehind: made.Succeeded);

        string? failed;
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
            if (!Refused(await PutAsync(address, c, path, null, third, ct))) return ConditionCheck.CreateOverwrites;
            if (!Answered(await PutAsync(address, c, path, old, second, ct)).Succeeded) return ConditionCheck.ReplaceRefused;
            if (await SettledAsync() is not { } current) return ConditionCheck.NoStrongETag;
            if (current == old) return ConditionCheck.ETagStays;
            if (!Refused(await PutAsync(address, c, path, old, third, ct))) return ConditionCheck.ReplaceIgnoresETag;
            if (!Refused(await WriteAsync(HttpMethod.Delete, address, c, path, old, null, 0, ct))) return ConditionCheck.DeleteIgnoresETag;
            if (await StateAsync(address, c, path, ct) is not { } state || state.StrongETag != current || state.Size != second.Length) return ConditionCheck.WritesAnyway;
            await using (var file = await GetForKeepingAsync(address, c, state, second.Length, ct))
            {
                var stored = new MemoryStream();
                await file.Content.CopyToAsync(stored, ct);
                if (!stored.ToArray().AsSpan().SequenceEqual(second)) return ConditionCheck.WritesAnyway;
            }

            return Answered(await WriteAsync(HttpMethod.Delete, address, c, path, current, null, 0, ct)).Succeeded && await StateAsync(address, c, path, ct) is null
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
                        await using var file = await GetForKeepingAsync(address, c, state, MaxListingBytes, ct);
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

        static bool Refused(DavWrite write) => Answered(write).Status == 412;

        static DavWrite Answered(DavWrite write) => write.Status is null ? throw new DriveException(DriveException.Unreachable, Unreachable) : write;

        // Whatever a failed check left goes, by its current ETag where it has one: the file is the check's own.
        async Task<bool> RemovedAsync()
        {
            using var limit = new CancellationTokenSource(Timeout * ListingReads);
            try
            {
                if (await StateAsync(address, c, path, limit.Token) is not { } state) return true;
                await WriteAsync(HttpMethod.Delete, address, c, path, state.StrongETag ?? "*", null, 0, limit.Token);
                return await StateAsync(address, c, path, limit.Token) is null;
            }
            catch (Exception e) when (e is DriveException or OperationCanceledException)
            {
                return false;
            }
        }
    }

    private Task<DavWrite> PutAsync(Uri address, DriveCredentials c, string path, string? ifMatch, ReadOnlyMemory<byte> content, CancellationToken ct) =>
        WriteAsync(HttpMethod.Put, address, c, path, ifMatch, new MemoryStream(content.ToArray(), writable: false), content.Length, ct);

    /// <summary>Sends one write, with <c>If-Match</c> or, without an ETag, <c>If-None-Match: *</c>, once. Whatever goes wrong
    /// on the way, a refused connection included, is "no answer": the runtime may have sent the request on an idle
    /// connection before. Every status is the caller's to judge, a redirect's too, which is not followed.</summary>
    private async Task<DavWrite> WriteAsync(HttpMethod method, Uri address, DriveCredentials c, string path, string? ifMatch, Stream? content, long length, CancellationToken ct)
    {
        var (url, own) = Target(address, path, folder: false);
        if (own == "/") throw new ArgumentException("The drive itself is no file.", nameof(path));
        using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var request = new HttpRequestMessage(method, url);
        Prepare(request, c);
        if (ifMatch is null) request.Headers.IfNoneMatch.Add(EntityTagHeaderValue.Any);
        else request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        if (content is not null) request.Content = new OnceContent(content, length, () => wait.CancelAfter(WriteStallTimeout), () => wait.CancelAfter(WriteAnswerTimeout));

        using var client = http.CreateClient(WebDavServices.HttpClientName);
        wait.CancelAfter(content is null ? WriteAnswerTimeout : WriteStallTimeout);
        try
        {
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, wait.Token);
            log.LogInformation("WebDAV {Method}: {Status}", method.Method, (int)response.StatusCode);
            return new DavWrite((int)response.StatusCode);
        }
        catch (Exception e) when (e is HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested))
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
    private static string? Strong(string? etag) =>
        etag is { Length: > 2 and <= MaxETag } && etag[0] == '"' && etag[^1] == '"'
        && etag.AsSpan(1, etag.Length - 2).IndexOfAnyExcept(Visible) < 0 ? etag : null;

    // RFC 9110's etagc without the bytes above ASCII, which headers and XML may write differently.
    private static readonly System.Buffers.SearchValues<char> Visible =
        System.Buffers.SearchValues.Create([.. Enumerable.Range('!', '~' - '!' + 1).Select(c => (char)c).Where(c => c != '"')]);

    private static DriveException NotWritable() =>
        new(DriveException.NotWritable, "The server doesn't say reliably which version of this file it holds, so Kumbu² leaves it read-only.");

    private static DriveException Changed() =>
        new(DriveException.Changed, "This file changed on the server meanwhile.");

    /// <summary>A body of exactly the length it declares, sent once: the runtime can't send it again on a second connection, and
    /// one that ends early or runs over breaks the request off.</summary>
    private sealed class OnceContent : HttpContent
    {
        private readonly Stream _content;
        private readonly long _length;
        private readonly Action _moved, _done;
        private int _sent;

        public OnceContent(Stream content, long length, Action moved, Action done)
        {
            (_content, _length, _moved, _done) = (content, length, moved, done);
            Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            Headers.ContentLength = length;
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => SerializeToStreamAsync(stream, context, CancellationToken.None);

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken ct)
        {
            if (Interlocked.Exchange(ref _sent, 1) != 0) throw new IOException("A write is sent once.");
            var buffer = new byte[81920];
            var left = _length;
            while (left > 0)
            {
                var read = await _content.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, left)), ct);
                if (read == 0) throw new IOException("The content ended early.");
                await stream.WriteAsync(buffer.AsMemory(0, read), ct);
                left -= read;
                _moved();
            }

            if (await _content.ReadAsync(buffer.AsMemory(0, 1), ct) != 0) throw new IOException("The content is longer than it said.");
            _done();
        }

        protected override bool TryComputeLength(out long length)
        {
            length = _length;
            return true;
        }
    }
}
