// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Server.Accounts;

namespace Kumbu.Server.Ai.Documents;

/// <summary>
/// Runs the jobs that turn PDFs into notes (understanding documents spec §3.3): one of a person's at a time, four on the
/// server, in the order they came. It alone holds the keys they run with, in memory: a restart, a sign-out of hers anywhere
/// (<see cref="Pairings.SignedOut"/>) and a day's end pause a job and drop its key.
/// </summary>
public sealed class DocumentJobRunner : IDisposable
{
    internal const int MaxRunning = 4;

    private readonly DocumentJobs _jobs;
    private readonly DocumentReader _reader;
    private readonly Sessions _sessions;
    private readonly Pairings _pairings;
    private readonly TimeProvider _time;
    private readonly ILogger<DocumentJobRunner> _log;
    private readonly CancellationTokenSource _stopping;
    private readonly Lock _lock = new();

    /// <summary>In the order they came. Guarded by <see cref="_lock"/>.</summary>
    private readonly List<Held> _held = [];

    public DocumentJobRunner(
        DocumentJobs jobs, DocumentReader reader, Sessions sessions, Pairings pairings, TimeProvider time, IHostApplicationLifetime lifetime, ILogger<DocumentJobRunner> log)
    {
        (_jobs, _reader, _sessions, _pairings, _time, _log) = (jobs, reader, sessions, pairings, time, log);
        _stopping = CancellationTokenSource.CreateLinkedTokenSource(lifetime.ApplicationStopping);
        pairings.SignedOut += OnSignedOut;
    }

    /// <summary>How long a job may have a person's key, waiting included: no session's lasts longer without her.</summary>
    internal TimeSpan KeyLifetime { get; set; } = TimeSpan.FromHours(24);

    /// <summary>A job with the access it runs with. Its fields are guarded by <see cref="_lock"/>.</summary>
    private sealed class Held(string id, SessionAccess access, CancellationToken stopping)
    {
        public string Id => id;

        public SessionAccess Access => access;

        public string UserId => access.UserId;

        /// <summary>It is stored, and may begin.</summary>
        public bool Ready { get; set; }

        public bool Started { get; set; }

        /// <summary>It is on its way out: <see cref="Gone"/> tells when it is.</summary>
        public bool Ending { get; set; }

        /// <summary>It ends as paused, not because it is deleted.</summary>
        public bool Pausing { get; set; }

        public Task Cancelled { get; set; } = Task.CompletedTask;

        public ITimer? Timer { get; set; }

        public TaskCompletionSource Gone { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public CancellationTokenSource Cancel { get; } = CancellationTokenSource.CreateLinkedTokenSource(stopping);
    }

    /// <summary>For tests: how many jobs, and so keys, are held.</summary>
    internal int Count
    {
        get
        {
            lock (_lock) return _held.Count;
        }
    }

    internal bool Holds(string id)
    {
        lock (_lock) return _held.Any(h => h.Id == id);
    }

    /// <summary>
    /// Holds the job with the access of <paramref name="session"/> (<see cref="Sessions.SubjectOf"/>) while
    /// <paramref name="store"/> makes it a waiting one, then lets it run. False if <paramref name="store"/> says no, or it is
    /// held already.
    /// </summary>
    internal async Task<bool> EnterAsync(string id, SessionAccess access, string session, Func<Task<bool>> store, CancellationToken ct)
    {
        Held held;
        while (true)
        {
            Held? before;
            lock (_lock)
            {
                before = _held.FirstOrDefault(h => h.Id == id);
                if (before is { Ending: false }) return false;
                if (before is null)
                {
                    // A copy, as it is wiped when the job leaves while the request goes on.
                    held = new Held(id, access with { UserKey = [.. access.UserKey] }, _stopping.Token);
                    _held.Add(held);
                    break;
                }
            }

            // One that ends writes how it did first.
            await before.Gone.Task.WaitAsync(ct);
        }

        try
        {
            if (!await store())
            {
                await ReleaseAsync(held);
                return false;
            }

            // Signed out while this request was under way: the sign-out may have looked for her jobs before this one was here.
            if (await _sessions.AliveAsync(session, CancellationToken.None) is null) End(held, pausing: true);
        }
        catch
        {
            await ReleaseAsync(held);
            throw;
        }

        lock (_lock)
        {
            held.Ready = true;
            if (held.Ending) Start(held);
            else held.Timer = _time.CreateTimer(_ => End(held, pausing: true), null, KeyLifetime, Timeout.InfiniteTimeSpan);
        }

        Pump();
        return true;
    }

    /// <summary>Stops the job and waits until it has.</summary>
    internal async Task LeaveAsync(string id)
    {
        Held? held;
        lock (_lock) held = _held.FirstOrDefault(h => h.Id == id);
        if (held is null) return;
        End(held, pausing: false);
        await held.Gone.Task;
    }

    /// <summary>Ends a job here: one that runs is stopped and ends itself.</summary>
    private void End(Held held, bool pausing)
    {
        lock (_lock)
        {
            if (held.Ending || !_held.Contains(held)) return;
            (held.Ending, held.Pausing) = (true, pausing);
            held.Cancelled = held.Cancel.CancelAsync();
            // One that is being stored still is seen to by EnterAsync.
            if (held.Ready && !held.Started) Start(held);
        }
    }

    /// <summary>Within <see cref="_lock"/>. Without the flow of the request that is here now: the run has a context of its own
    /// (<see cref="SessionScope"/>).</summary>
    private void Start(Held held)
    {
        held.Started = true;
        using (ExecutionContext.SuppressFlow()) _ = Task.Run(() => RunAsync(held));
    }

    /// <summary>Starts what may start.</summary>
    private void Pump()
    {
        lock (_lock)
        {
            foreach (var held in _held)
            {
                if (_held.Count(h => h.Started) >= MaxRunning) return;
                if (!held.Ready || held.Started || _held.Any(h => h.UserId == held.UserId && h.Started)) continue;
                Start(held);
            }
        }
    }

    private async Task RunAsync(Held held)
    {
        var ct = held.Cancel.Token;
        try
        {
            ct.ThrowIfCancellationRequested();
            if (!await _jobs.MoveAsync(held.Id, [DocumentStates.Waiting], DocumentStates.Running, null, null, ct)) return;
            var job = (await _jobs.ListAsync(held.UserId, held.Access.UserKey, _ => true, held.Id, ct)).FirstOrDefault() ?? throw new AccessEndedException();
            await _reader.ReadAsync(job, held.Access, ct);
            await _jobs.MoveAsync(held.Id, [DocumentStates.Running], DocumentStates.Done, null, null, ct);
        }
        catch (Exception) when (ct.IsCancellationRequested)
        {
            // Paused, or deleted, or the server stops: then there is nothing to write.
            if (held.Pausing) await EndAsync(held, DocumentStates.Paused, DocumentReasons.SignedOut, null);
        }
        catch (DocumentStoppedException e)
        {
            await EndAsync(held, e.State, e.Reason, e.Until);
        }
        catch (AccessEndedException)
        {
            await EndAsync(held, DocumentStates.Paused, DocumentReasons.SignedOut, null);
        }
        catch (Exception e)
        {
            _log.LogError("Reading the PDF of job {JobId} failed: {Error}", held.Id, e.GetType().Name);
            await EndAsync(held, DocumentStates.Paused, DocumentReasons.Fault, null);
        }
        finally
        {
            await ReleaseAsync(held);
            Pump();
        }
    }

    private async Task EndAsync(Held held, string state, string reason, DateTime? until)
    {
        lock (_lock) held.Ending = true;
        try
        {
            await _jobs.MoveAsync(held.Id, DocumentStates.Active, state, reason, until, CancellationToken.None);
            _log.LogInformation("Document job {JobId} is {State}: {Reason}", held.Id, state, reason);
        }
        catch (Exception e)
        {
            // Unwritten it reads as cut off by a restart, and can go on.
            _log.LogError("Storing the end of document job {JobId} failed: {Error}", held.Id, e.GetType().Name);
        }
    }

    private async Task ReleaseAsync(Held held)
    {
        lock (_lock)
        {
            held.Ending = true;
            _held.Remove(held);
        }

        CryptographicOperations.ZeroMemory(held.Access.UserKey);
        held.Timer?.Dispose();
        try
        {
            await held.Cancelled;
            held.Cancel.Dispose();
        }
        finally
        {
            held.Gone.SetResult();
        }
    }

    private void OnSignedOut(string userId)
    {
        List<Held> hers;
        lock (_lock) hers = [.. _held.Where(h => h.UserId == userId)];
        foreach (var held in hers) End(held, pausing: true);
    }

    public void Dispose()
    {
        _pairings.SignedOut -= OnSignedOut;
        _stopping.Dispose();
    }
}
