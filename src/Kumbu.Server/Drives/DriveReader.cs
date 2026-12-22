// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

/// <summary>
/// Reads a drive's files live (the WebDAV drives design §6.1): a listed file is fetched with the drive's credentials and
/// held for the request alone, never kept. A read whose ETag differs from the listing's brings the listing entry up to
/// date (a write does the same through <see cref="ChangeAsync"/>); a file the server no longer has leaves the listing. Either raises <see cref="FileChanged"/>, for the indexer.
/// The server's log names the vault's id and the refusal's code, never a path.
/// </summary>
public sealed class DriveReader(DriveStore store, WebDavClient client, IOptions<KumbuOptions> options, ILogger<DriveReader> log)
{
    /// <summary>A listed file the server answered for differently: its listing entry changed or went.</summary>
    public event Action<UnlockedVault, VaultPath>? FileChanged;

    /// <summary>The text of the listed file at <paramref name="path"/> (a vault path), read to at most the size a note may
    /// have; null if it isn't listed, or the server no longer has it.</summary>
    public async Task<(string Content, string ETag)?> ReadTextAsync(UnlockedVault v, VaultPath path, CancellationToken ct)
    {
        if (v.Drive?.Listing.Files.ContainsKey(path) != true) return null;
        try
        {
            await using var file = await OpenAsync(v, path, NoteWriter.MaxBytes, ct);
            using var reader = new StreamReader(file.Content, Encoding.UTF8);
            return (await reader.ReadToEndAsync(ct), file.ETag ?? "");
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            return null;
        }
        catch (DriveException e)
        {
            throw Refused(v, e);
        }
    }

    /// <summary>The listed Markdown or Python file at <paramref name="path"/>, read now to be changed: its text with LF line ends, the version a
    /// change is based on, and its entry in the listing.</summary>
    public async Task<(string Text, DriveTextVersion Version, DriveFile File)> ReadForChangeAsync(UnlockedVault v, VaultPath path, CancellationToken ct)
    {
        if (!DriveText.IsEditable(path.Name)) throw new DriveException(DriveException.NotWritable, "Kumbu² changes only Markdown and Python files on a drive.");
        await using var read = await OpenAsync(v, path, ct);
        // One byte more than it takes, so DriveText sees a file that is too large.
        var bytes = new byte[NoteWriter.MaxBytes + 1];
        var length = await read.Content.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false, ct);
        var (text, version) = DriveText.Read(bytes.AsSpan(0, length), read.StrongETag ?? throw WebDavClient.NotWritable());
        return (text, version, v.Drive?.Listing.Files.GetValueOrDefault(path) ?? throw new DriveException(DriveException.Gone, "This file or folder is no longer on the server."));
    }

    /// <summary>The listed file at <paramref name="path"/>, as the server sends it, up to the largest file a vault keeps;
    /// <see cref="DriveException.Gone"/> if it isn't listed or the server no longer has it.</summary>
    public Task<DavFile> OpenAsync(UnlockedVault v, VaultPath path, CancellationToken ct) => OpenAsync(v, path, options.Value.Vaults.MaxFileBytes, ct);

    private async Task<DavFile> OpenAsync(UnlockedVault v, VaultPath path, long maxBytes, CancellationToken ct)
    {
        if (v.Drive?.Listing.Files.GetValueOrDefault(path) is not { } listed) throw new DriveException(DriveException.Gone, "This file or folder is no longer on the server.");
        var settings = await store.SettingsAsync(v, ct);
        DavFile file;
        try
        {
            file = await client.GetAsync(settings.Address, new DriveCredentials(settings.Username, settings.Password), listed.Path, maxBytes, ct);
        }
        catch (DriveException e)
        {
            log.LogInformation("Drive {Vault}: a read was refused: {Code}", v.Id, e.Code);
            if (e.Code == DriveException.Gone) await ChangeAsync(v, path, l => l.Files.ContainsKey(path) ? l with { Files = l.Files.Remove(path) } : l, ct);
            throw Refused(v, e);
        }

        if (file.ETag != listed.ETag)
        {
            // On the entry as it is under the gate: a check may have replaced the listing since this one was looked up.
            await ChangeAsync(v, path, l => l.Files.GetValueOrDefault(path) is { } now && now.ETag != file.ETag
                ? l with { Files = l.Files.SetItem(path, now with { ETag = file.ETag, Size = file.Length ?? now.Size }) }
                : l, ct);
        }

        return file;
    }

    /// <summary>Changes the file's entry in the listing as it is now, and tells the indexer. Kept when the vault takes the
    /// write; otherwise (a re-keying running, say) the next check finds the change again, and the read goes on.</summary>
    internal async Task ChangeAsync(UnlockedVault v, VaultPath path, Func<DriveListing, DriveListing> change, CancellationToken ct)
    {
        try
        {
            await store.SaveListingAsync(v, change, ct);
        }
        catch (Exception e) when (e is VaultUnavailableException or VaultDeletedException or MongoException)
        {
            log.LogInformation("Drive {Vault}: the listing wasn't updated: {Exception}", v.Id, e.GetType().Name);
            return;
        }

        FileChanged?.Invoke(v, path);
    }

    /// <summary>The refusal a person reads: for a server that can't be reached, the sentence that says what still works.</summary>
    private static DriveException Refused(UnlockedVault v, DriveException e) => e.Code is DriveException.Unreachable or DriveException.Timeout
        ? new DriveException(e.Code, $"{v.Shown} can't be reached right now. Kumbu² keeps no copy of drive files, so this file opens again once the server answers. Search still finds it: the index stays here.")
        : e;
}

/// <summary>A drive file's bytes as a stream that, once disposed, lets go of the server's answer too; its length is the
/// server's (<see cref="DavFile.Length"/>), which may differ from the listing's.</summary>
public sealed class DriveContent(DavFile file) : Stream
{
    public DavFile File { get; } = file;

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

    public override int Read(byte[] buffer, int offset, int count) => File.Content.Read(buffer, offset, count);

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
        File.Content.ReadAsync(buffer, offset, count, cancellationToken);

    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => File.Content.ReadAsync(buffer, cancellationToken);

    public override void Flush()
    {
    }

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    public override async ValueTask DisposeAsync()
    {
        await File.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) File.DisposeAsync().AsTask().GetAwaiter().GetResult();
        base.Dispose(disposing);
    }
}
