// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Publishing;

/// <summary>
/// Updates the copies that follow their notes (ADR 0101): every written path waits <see cref="Quiet"/> for the writes
/// after it, at most <see cref="Ceiling"/>, then the vault's following publications that hold it are updated if their
/// copy is older (<see cref="Publications.UpdateFollowingAsync"/>). One vault at a time, one update at a time. Nothing is
/// kept across a lock or a restart: an unlock checks every following publication of the vault, after the same wait.
/// </summary>
internal sealed class PublicationFollower : IHostedService, IDisposable
{
    /// <summary>How long a note must be left alone before its copy is updated: long enough that a thought is finished,
    /// not only a sentence (the editor saves within a second of each pause).</summary>
    public static readonly TimeSpan Quiet = TimeSpan.FromMinutes(2);

    /// <summary>The longest a copy lags behind a note written without pause.</summary>
    public static readonly TimeSpan Ceiling = TimeSpan.FromMinutes(30);

    private readonly VaultCatalog _catalog;
    private readonly Publications _publications;
    private readonly ILogger<PublicationFollower> _log;
    // A null path: every following publication of the vault (after an unlock, or one that starts to follow).
    private readonly Debouncer<(string Vault, string? Path), UnlockedVault> _written;
    // What came due, by vault: the paths, or null for all its following publications. Under its own lock.
    private readonly Dictionary<string, (UnlockedVault Vault, HashSet<string>? Paths)> _due = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _one = new(1, 1);
    private readonly CancellationTokenSource _stopping = new();

    public PublicationFollower(VaultCatalog catalog, Publications publications, ILogger<PublicationFollower> log, TimeProvider time)
    {
        (_catalog, _publications, _log) = (catalog, publications, log);
        _written = new(Quiet, Ceiling, time, Due);
        catalog.Written += OnWritten;
        catalog.Unlocked += OnUnlocked;
        publications.Following += OnFollowing;
    }

    /// <summary>For tests: hands on what waits now, and waits until it is done.</summary>
    internal async Task FlushAsync(CancellationToken ct)
    {
        _written.Flush();
        await _one.WaitAsync(ct);
        _one.Release();
    }

    private void OnWritten(UnlockedVault vault, IReadOnlyList<VaultPath> paths)
    {
        foreach (var path in paths) _written.Touch((vault.Id, path.Value), vault);
    }

    private void OnUnlocked(UnlockedVault vault) => _written.Touch((vault.Id, null), vault);

    private void OnFollowing(UnlockedVault vault, string id) => _written.Touch((vault.Id, null), vault);

    private void Due((string Vault, string? Path) key, UnlockedVault vault)
    {
        lock (_due)
        {
            HashSet<string>? paths = key.Path is null ? null : [key.Path];
            if (_due.TryGetValue(key.Vault, out var bag)) paths = bag.Paths is null || paths is null ? null : [.. bag.Paths, .. paths];
            _due[key.Vault] = (vault, paths);
        }

        _ = RunAsync();
    }

    private async Task RunAsync()
    {
        try
        {
            await _one.WaitAsync(_stopping.Token);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        try
        {
            while (true)
            {
                (UnlockedVault Vault, HashSet<string>? Paths) next;
                lock (_due)
                {
                    if (_due.Count == 0) return;
                    var first = _due.First();
                    _due.Remove(first.Key);
                    next = first.Value;
                }

                await UpdateAsync(next.Vault, next.Paths);
            }
        }
        finally
        {
            _one.Release();
        }
    }

    private async Task UpdateAsync(UnlockedVault written, IReadOnlySet<string>? paths)
    {
        // Locked meanwhile: its next unlock checks it. A newer object (after a re-keying) is the one to write with.
        if (_catalog.Current(written.Id) is not { } vault) return;
        var ct = _stopping.Token;
        try
        {
            foreach (var id in await _publications.FollowingAsync(vault, paths, ct))
            {
                try
                {
                    await _publications.UpdateFollowingAsync(vault, id, ct);
                }
                catch (BundleChangedException)
                {
                    _log.LogInformation("A following publication of vault {VaultId} now takes other notes; it waits for its owner", vault.Id);
                }
                catch (PublishRefusedException e)
                {
                    _log.LogInformation("A following publication of vault {VaultId} wasn't updated: {Message}", vault.Id, e.Message);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
        catch (Exception e)
        {
            _log.LogError("Updating the following publications of vault {VaultId} failed: {Message}", vault.Id, e.Message);
        }
    }

    public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task StopAsync(CancellationToken cancellationToken)
    {
        _stopping.Cancel();
        _written.Dispose();
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _catalog.Written -= OnWritten;
        _catalog.Unlocked -= OnUnlocked;
        _publications.Following -= OnFollowing;
        _written.Dispose();
        _stopping.Cancel();
    }
}
