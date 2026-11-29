// SPDX-License-Identifier: AGPL-3.0-or-later
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests;

/// <summary>
/// A transaction whose caller gives up is aborted on the server, never left open: one left open holds its locks until
/// MongoDB's lifetime limit (60 s), and every write to the same documents waits for it meanwhile.
/// </summary>
[Collection("app")]
public sealed class TransactionsTests(KumbuAppFactory app)
{
    private readonly IMongoDatabase _db = app.NewDatabase();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private IMongoCollection<BsonDocument> Docs => _db.GetCollection<BsonDocument>("docs");

    [Fact]
    public async Task A_transaction_cancelled_after_its_last_write_is_aborted()
    {
        await _db.CreateCollectionAsync("docs", cancellationToken: Ct);
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(Ct);
        using var session = await _db.Client.StartSessionAsync(cancellationToken: Ct);

        // Given up between the body and the commit: the driver would count a commit never sent as done.
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => session.RunTransactionAsync(
            async (s, token) =>
            {
                await Docs.InsertOneAsync(s, new BsonDocument("_id", 1), cancellationToken: token);
                await cancel.CancelAsync();
                return true;
            },
            cancellationToken: cancel.Token));

        await AssertAbortedAsync(session);
    }

    [Fact]
    public async Task A_transaction_cancelled_inside_its_body_is_aborted()
    {
        await _db.CreateCollectionAsync("docs", cancellationToken: Ct);
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(Ct);
        using var session = await _db.Client.StartSessionAsync(cancellationToken: Ct);

        // The second write fails on the cancelled token: the driver's abort would be refused on it too.
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => session.RunTransactionAsync(
            async (s, token) =>
            {
                await Docs.InsertOneAsync(s, new BsonDocument("_id", 1), cancellationToken: token);
                await cancel.CancelAsync();
                await Docs.InsertOneAsync(s, new BsonDocument("_id", 2), cancellationToken: token);
                return true;
            },
            cancellationToken: cancel.Token));

        await AssertAbortedAsync(session);
    }

    [Fact]
    public async Task A_transaction_not_given_up_commits()
    {
        await _db.CreateCollectionAsync("docs", cancellationToken: Ct);
        using var session = await _db.Client.StartSessionAsync(cancellationToken: Ct);

        var result = await session.RunTransactionAsync(
            async (s, token) =>
            {
                await Docs.InsertOneAsync(s, new BsonDocument("_id", 1), cancellationToken: token);
                return "done";
            },
            cancellationToken: Ct);

        Assert.Equal("done", result);
        Assert.Equal(1, await Docs.CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
    }

    [Fact]
    public void The_server_ends_no_transaction_on_a_callers_token()
    {
        var src = Path.Combine(Path.GetDirectoryName(KumbuAppFactory.SamplesPath)!, "src");
        var found = Directory.EnumerateFiles(src, "*.cs", SearchOption.AllDirectories)
            .Where(f => Path.GetFileName(f) != "Transactions.cs")
            .SelectMany(f => File.ReadLines(f).Select((line, i) => (File: Path.GetRelativePath(src, f), Line: i + 1, Text: line)))
            .Where(l => l.Text.Contains(".WithTransactionAsync(", StringComparison.Ordinal)
                || (System.Text.RegularExpressions.Regex.IsMatch(l.Text, @"\.(Commit|Abort)TransactionAsync\(")
                    && !l.Text.Contains("TransactionAsync(CancellationToken.None)", StringComparison.Ordinal)))
            .Select(l => $"{l.File}:{l.Line}: {l.Text.Trim()}");
        // RunTransactionAsync instead; a commit or abort by hand takes CancellationToken.None.
        Assert.Empty(found);
    }

    /// <summary>No transaction of the session is open on the server, and a write to its document doesn't wait for one.</summary>
    private async Task AssertAbortedAsync(IClientSessionHandle session)
    {
        var admin = _db.Client.GetDatabase("admin");
        var pipeline = PipelineDefinition<NoPipelineInput, BsonDocument>.Create(
            new BsonDocument("$currentOp", new BsonDocument { { "idleSessions", true }, { "allUsers", true } }),
            new BsonDocument("$match", new BsonDocument { { "lsid.id", session.ServerSession.Id["id"] }, { "transaction", new BsonDocument("$exists", true) } }),
            new BsonDocument("$project", new BsonDocument { { "_id", 0 }, { "transaction.parameters.txnNumber", 1 } }));
        Assert.Empty(await (await admin.AggregateAsync(pipeline, cancellationToken: Ct)).ToListAsync(Ct));

        // Nothing of the transaction stayed, and nothing holds the document: an open transaction would keep this
        // write waiting past its limit.
        Assert.Equal(0, await Docs.CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
        await Docs.InsertOneAsync(new BsonDocument("_id", 1), new InsertOneOptions(), Ct);
    }
}
