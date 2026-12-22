// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Search;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Vaults;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Vaults.VaultWorld;

namespace Kumbu.Server.Tests.Search;

/// <summary>The limits on what a server key spends on indexing (the embedding limits design): tokens per account and minute,
/// and budgets that pause indexing. The clock of the index and of the counting is the test's.</summary>
public sealed partial class PageEmbeddingsIndexTests
{
    private const string Budget = "this month's budget for semantic search is used up, until 1 December";

    private static readonly TimeSpan Minute = TimeSpan.FromMinutes(1);

    /// <summary>A server whose TensorX connection serves everyone, with u1's vault Anna on it.</summary>
    private async Task<(Server S, Embeddings Http, FakeTimeProvider Time, VaultWorld World)> LimitedAsync(Action<CapabilityDocument> limits)
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var time = new FakeTimeProvider(new DateTimeOffset(T0));
        var s = await StartAsync(world, http, time: time);
        await ServeAsync(s, TensorX);
        await LimitAsync(s, limits);
        await CreateAsync(s, "u1", "Anna", "tensorx");
        return (s, http, time, world);
    }

    private static async Task LimitAsync(Server s, Action<CapabilityDocument> limits)
    {
        await s.Store.SetCapabilityAsync(Capabilities.Embeddings, limits, Ct);
        await s.Access.PageAsync(Ct);
    }

    private static Task BudgetAsync(VaultWorld world, string user, long budget) =>
        world.Db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == user, Builders<UserDocument>.Update.Set(u => u.Budgets, new Dictionary<string, long> { [Capabilities.Embeddings] = budget }), cancellationToken: Ct);

    private static async Task<bool> EmbeddedAsync(Server s, string user, string path)
    {
        var p = P(path);
        var vault = await s.VaultAsync(user, p.Vault!);
        return vault.Embeddings.TryGetValue(p, out var e) && e.Version == vault.Notes[p].Note.Version;
    }

    private static async Task AfterAsync(Server s, FakeTimeProvider time, TimeSpan wait)
    {
        time.Advance(wait);
        await s.IdleAsync();
    }

    private static async Task TrashAsync(Server s, string user, string path)
    {
        var notes = s.Notes(user);
        Assert.True(await notes.TryTrashAsync((await notes.GetAsync(P(path), Ct))!, Writers.Dev, WriterRef.Server, T0, Ct));
        await s.IdleAsync();
    }

    private static async Task EditAsync(Server s, string user, string path, string content)
    {
        var notes = s.Notes(user);
        var current = (await notes.GetAsync(P(path), Ct))!;
        Assert.True(await notes.TryReplaceAsync(current, New(path, content) with { Revision = current.Revision + 1 }, Ct));
        await s.IdleAsync();
    }

    private static string At(int i) => $"/Anna/n{i}.md";

    private static string Text(int i) => $"Sentence number {i} is about hens.\n";

    [Fact]
    public async Task The_rate_lets_a_minutes_tokens_through_then_each_note_waits_to_the_token()
    {
        var (s, http, time, _) = await LimitedAsync(_ => { });
        await WriteAsync(s, "u1", At(0), Text(0));
        var each = http.Tokens;
        // Two notes a minute, and the third overshoots by all but one token.
        await LimitAsync(s, c => c.TokensPerMinute = (2 * each) + 1);

        for (var i = 1; i <= 5; i++) await WriteAsync(s, "u1", At(i), Text(i));

        Assert.Equal(4 * each, http.Tokens);
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal(2, s.Index.QueuedIn(anna));
        Assert.Equal(EmbeddingHoldReason.Rate, s.Index.HeldIn(anna)!.Why);
        Assert.Null(s.Index.HeldIn(anna)!.Renews);

        // In debt by (each − 1) tokens: a token is there again after `each` tokens' worth of time, not before.
        var pays = Minute * each / ((2 * each) + 1);
        await AfterAsync(s, time, pays - TimeSpan.FromMilliseconds(20));
        Assert.Equal(4 * each, http.Tokens);
        await AfterAsync(s, time, TimeSpan.FromMilliseconds(40));
        Assert.True(await EmbeddedAsync(s, "u1", At(4)));
        Assert.Equal(5 * each, http.Tokens);

        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", At(5)));
        Assert.Null(s.Index.HeldIn(anna));
    }

    [Fact]
    public async Task A_note_that_overshoots_is_finished_and_paid_off_and_a_raised_or_lifted_rate_frees_within_a_minute()
    {
        var (s, http, time, _) = await LimitedAsync(c => c.TokensPerMinute = 1);
        await WriteAsync(s, "u1", At(0), Text(0));
        var each = http.Tokens;
        Assert.True(each > 5);
        await WriteAsync(s, "u1", At(1), Text(1));

        // (each − 1) in debt, a token a minute.
        for (var i = 0; i < 3; i++) await AfterAsync(s, time, Minute);
        Assert.Equal(each, http.Tokens);

        await LimitAsync(s, c => c.TokensPerMinute = 1000);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", At(1)));

        await LimitAsync(s, c => c.TokensPerMinute = 1);
        await WriteAsync(s, "u1", At(2), Text(2));
        await WriteAsync(s, "u1", At(3), Text(3));
        Assert.False(await EmbeddedAsync(s, "u1", At(3)));
        await LimitAsync(s, c => c.TokensPerMinute = null);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", At(3)));
    }

    [Fact]
    public async Task The_rate_is_an_accounts_own_over_all_her_vaults_and_holds_up_nobody_else()
    {
        var (s, http, _, _) = await LimitedAsync(c => c.TokensPerMinute = 1);
        await CreateAsync(s, "u1", "Annex", "tensorx");
        await CreateAsync(s, "u1", "Inside");
        await CreateAsync(s, "u2", "Bert", "tensorx");

        await WriteAsync(s, "u1", "/Anna/hens.md");
        await WriteAsync(s, "u1", "/Annex/geese.md", "The geese crossed the road.\n");
        await WriteAsync(s, "u1", "/Inside/cats.md", "The cats sleep.\n");
        await WriteAsync(s, "u2", "/Bert/ducks.md", "The ducks swam.\n");

        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/hens.md"));
        Assert.False(await EmbeddedAsync(s, "u1", "/Annex/geese.md"));
        // Her vault on the internal model, and another account's on the same connection.
        Assert.True(await EmbeddedAsync(s, "u1", "/Inside/cats.md"));
        Assert.True(await EmbeddedAsync(s, "u2", "/Bert/ducks.md"));
        Assert.NotNull(s.Index.HeldIn(await s.VaultAsync("u1", "Annex")));
        Assert.Null(s.Index.HeldIn(await s.VaultAsync("u1", "Anna")));
        Assert.Null(s.Index.HeldIn(await s.VaultAsync("u2", "Bert")));
        Assert.True(http.Tokens > 0);
    }

    [Fact]
    public async Task A_vault_without_an_owner_has_a_rate_of_its_own_and_only_everyones_budget()
    {
        var (s, _, time, _) = await LimitedAsync(c => (c.TokensPerMinute, c.PauseOverBudget, c.PersonBudget) = (1, true, 0));
        var dev = await s.Catalog.CreateAsync("Dev", "a-secret-of-the-seeder", null, Ct);
        await s.Catalog.SetEmbeddingProviderAsync(dev, "tensorx", Ct);

        Assert.Null(await s.Index.HoldAsync(dev, Ct));
        Assert.Equal(EmbeddingHoldReason.Budget, (await s.Index.HoldAsync(await s.VaultAsync("u1", "Anna"), Ct))!.Why);

        await LimitAsync(s, c => c.PoolBudget = 0);
        Assert.Equal(EmbeddingHoldReason.Budget, (await s.Index.HoldAsync(dev, Ct))!.Why);
        Assert.Equal(T0 + Minute, (await s.Index.HoldAsync(dev, Ct))!.Until.UtcDateTime);
        time.Advance(Minute);
    }

    [Theory]
    [InlineData("default")]
    [InlineData("own")]
    [InlineData("pool")]
    public async Task A_budget_that_pauses_stops_the_next_note_until_the_month_turns(string which)
    {
        var (s, http, time, world) = await LimitedAsync(c =>
        {
            c.PauseOverBudget = true;
            // Her own figure beats the default, whichever is larger.
            c.PersonBudget = which switch { "default" => 1, "own" => 1_000_000, _ => null };
            if (which == "pool") c.PoolBudget = 1;
        });
        if (which == "own") await BudgetAsync(world, "u1", 1);

        await WriteAsync(s, "u1", At(0), Text(0));
        var spent = http.Tokens;
        Assert.True(spent > 1);
        await WriteAsync(s, "u1", At(1), Text(1));

        Assert.Equal(spent, http.Tokens);
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal(1, s.Index.QueuedIn(anna));
        var hold = s.Index.HeldIn(anna)!;
        Assert.Equal((EmbeddingHoldReason.Budget, (DateOnly?)new DateOnly(2037, 12, 1)), (hold.Why, hold.Renews));
        // A search still goes out, and is counted.
        Assert.Equal(SemanticState.Ready, (await s.Notes("u1").SearchAsync(P("/Anna"), "hens", 5, Ct)).State);
        Assert.True(http.Tokens > spent);

        for (var i = 0; i < 3; i++) await AfterAsync(s, time, Minute);
        Assert.False(await EmbeddedAsync(s, "u1", At(1)));

        await AfterAsync(s, time, new DateTime(2037, 12, 1, 0, 0, 0, DateTimeKind.Utc) - time.GetUtcNow().UtcDateTime);
        Assert.True(await EmbeddedAsync(s, "u1", At(1)));
        Assert.Null(s.Index.HeldIn(anna));
    }

    [Theory]
    [InlineData("raised")]
    [InlineData("own")]
    [InlineData("unlimited")]
    [InlineData("warn")]
    public async Task Indexing_resumes_within_a_minute_once_the_admin_lifts_the_pause(string how)
    {
        var (s, _, time, world) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1));
        for (var i = 0; i < 4; i++) await WriteAsync(s, "u1", At(i), Text(i));
        Assert.Equal(3, s.Index.QueuedIn(await s.VaultAsync("u1", "Anna")));

        if (how == "raised") await LimitAsync(s, c => c.PersonBudget = 1_000_000);
        else if (how == "warn") await LimitAsync(s, c => c.PauseOverBudget = false);
        else await BudgetAsync(world, "u1", how == "own" ? 1_000_000 : ProviderUsage.Unlimited);
        await AfterAsync(s, time, Minute);

        for (var i = 0; i < 4; i++) Assert.True(await EmbeddedAsync(s, "u1", At(i)));
    }

    [Fact]
    public async Task Without_a_limit_of_her_own_everyones_budget_still_pauses_her()
    {
        var (s, _, _, world) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget, c.PoolBudget) = (true, 1, 1_000_000));
        await BudgetAsync(world, "u1", ProviderUsage.Unlimited);
        await WriteAsync(s, "u1", At(0), Text(0));
        await WriteAsync(s, "u1", At(1), Text(1));
        Assert.True(await EmbeddedAsync(s, "u1", At(1)));

        await LimitAsync(s, c => c.PoolBudget = 1);
        await WriteAsync(s, "u1", At(2), Text(2));
        Assert.False(await EmbeddedAsync(s, "u1", At(2)));
    }

    [Fact]
    public async Task A_budget_that_cant_be_read_spends_nothing_and_is_asked_again()
    {
        var (s, http, time, world) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        var usage = world.Db.GetCollection<BsonDocument>("providerUsage");
        var id = "u1:embeddings:2037-11";
        await usage.InsertOneAsync(new BsonDocument { { "_id", id }, { "scope", "instance" }, { "amount", "not a number" } }, cancellationToken: Ct);

        await WriteAsync(s, "u1", At(0), Text(0));

        Assert.Empty(http.Requests);
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal(1, s.Index.QueuedIn(anna));
        // Nobody is told that a budget is used up.
        Assert.Null(s.Index.HeldIn(anna));

        await usage.DeleteOneAsync(new BsonDocument("_id", id), Ct);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", At(0)));
    }

    [Fact]
    public async Task What_costs_nothing_never_waits()
    {
        var (s, http, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        for (var i = 0; i < 3; i++) await WriteAsync(s, "u1", At(i), Text(i));
        await LimitAsync(s, c => c.PersonBudget = 1);
        var spent = http.Tokens;
        await WriteAsync(s, "u1", At(3), Text(3));
        await EditAsync(s, "u1", At(1), "Something else altogether.\n");
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal(2, s.Index.QueuedIn(anna));

        // Deleted: out of the index at once, one that waits out of the queue too.
        await TrashAsync(s, "u1", At(0));
        await TrashAsync(s, "u1", At(3));
        Assert.DoesNotContain(P(At(0)), anna.Embeddings.Keys);
        Assert.Equal(1, s.Index.QueuedIn(anna));
        // Back as it was: its vectors are still there.
        await EditAsync(s, "u1", At(1), Text(1));
        Assert.True(await EmbeddedAsync(s, "u1", At(1)));
        Assert.Equal(0, s.Index.QueuedIn(anna));
        Assert.Null(s.Index.HeldIn(anna));
        Assert.Equal(spent, http.Tokens);
    }

    [Fact]
    public async Task Own_keys_and_ollama_are_never_held()
    {
        var (s, _, _, _) = await LimitedAsync(c => (c.TokensPerMinute, c.PauseOverBudget, c.PersonBudget, c.PoolBudget) = (1, true, 0, 0));
        var ollama = await s.Store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(s, ollama.Id, key: null);
        await s.Store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = true, Ct);
        await s.Access.PageAsync(Ct);
        await CreateAsync(s, "u1", "Home", OllamaOptions.Name);
        await s.Catalog.SetEmbeddingProviderAsync(await s.VaultAsync("u1", "Anna"), Byok.Provider, OwnKey, "key-id-u1", Ct);

        for (var i = 0; i < 3; i++)
        {
            await WriteAsync(s, "u1", At(i), Text(i));
            await WriteAsync(s, "u1", $"/Home/n{i}.md", Text(i));
        }

        Assert.True(await EmbeddedAsync(s, "u1", At(2)));
        Assert.True(await EmbeddedAsync(s, "u1", "/Home/n2.md"));
    }

    [Fact]
    public async Task A_locked_vaults_notes_leave_the_queue_within_a_minute_and_its_unlock_queues_them_again()
    {
        var (s, _, time, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1));
        await CreateAsync(s, "u1", "Annex", "tensorx");
        for (var i = 0; i < 3; i++) await WriteAsync(s, "u1", At(i), Text(i));
        await WriteAsync(s, "u1", "/Annex/geese.md", "The geese crossed the road.\n");
        await WriteAsync(s, "u1", At(3), Text(3));
        var annex = await s.VaultAsync("u1", "Annex");
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal((3, 1), (s.Index.QueuedIn(anna), s.Index.QueuedIn(annex)));

        await AfterAsync(s, time, TimeSpan.FromMinutes(20));
        s.Catalog.Sweep();
        Assert.False(s.Catalog.IsOpen(annex));
        await AfterAsync(s, time, Minute);

        // None is left to refer to the vaults and their keys.
        Assert.Equal((0, 0, 0), (s.Index.QueuedIn(anna), s.Index.QueuedIn(annex), s.Index.Queued));
        var again = await s.VaultAsync("u1", "Annex");
        await s.IdleAsync();
        Assert.NotSame(annex, again);
        Assert.Equal(1, s.Index.QueuedIn(again));
        await LimitAsync(s, c => c.PauseOverBudget = false);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", "/Annex/geese.md"));
        Assert.True(await EmbeddedAsync(s, "u1", At(3)));
    }

    [Fact]
    public async Task A_vaults_notes_go_within_a_minute_of_its_lock_also_while_new_ones_keep_coming_in_a_long_debt()
    {
        var (s, http, time, _) = await LimitedAsync(c => c.TokensPerMinute = 1);
        await CreateAsync(s, "u1", "Annex", "tensorx");
        // A long note first: hundreds of minutes in debt.
        await WriteAsync(s, "u1", "/Anna/long.md", string.Join("\n\n", Enumerable.Range(0, 60).Select(i => $"# Part {i}\n\n{string.Join(' ', Enumerable.Repeat(Text(i).Trim(), 40))}")));
        Assert.True(http.Tokens > 60);
        await WriteAsync(s, "u1", "/Anna/next.md", Text(29));
        await WriteAsync(s, "u1", "/Annex/geese.md", "The geese crossed the road.\n");
        var annex = await s.VaultAsync("u1", "Annex");
        var anna = await s.VaultAsync("u1", "Anna");
        // Only the annex locks, and from here on nothing opens her vaults; a note comes in every half minute.
        using var open = s.Catalog.KeepOpen(anna);
        async Task ComeInAsync(int times)
        {
            for (var i = 0; i < times; i++)
            {
                s.Index.Enqueue(anna, [P("/Anna/next.md")]);
                await AfterAsync(s, time, TimeSpan.FromSeconds(30));
            }
        }

        await ComeInAsync(32);
        s.Catalog.Sweep();
        Assert.True(s.Catalog.IsOpen(anna));
        Assert.False(s.Catalog.IsOpen(annex));

        await ComeInAsync(3);

        Assert.Equal(0, s.Index.QueuedIn(annex));
    }

    [Fact]
    public async Task A_note_queued_before_its_vault_was_locked_and_opened_again_still_waits()
    {
        var (s, http, time, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1));
        await WriteAsync(s, "u1", At(0), Text(0));
        await CreateAsync(s, "u2", "Bert", "tensorx");
        // The route is busy with another account's note while hers is queued.
        http.Gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        await s.Notes("u2").TryCreateAsync(New("/Bert/ducks.md", "The ducks swam.\n"), Ct);
        s.Index.Settle();
        while (s.Index.QueuedIn(await s.VaultAsync("u2", "Bert")) > 0) await Task.Delay(10, Ct);
        await s.Notes("u1").TryCreateAsync(New(At(1), Text(1)), Ct);
        s.Index.Settle();
        var before = await s.VaultAsync("u1", "Anna");
        time.Advance(TimeSpan.FromMinutes(20));
        s.Catalog.Sweep();
        var again = await s.VaultAsync("u1", "Anna");
        Assert.NotSame(before, again);
        Assert.Equal(1, s.Index.QueuedIn(again));

        http.Gate.SetResult();
        await s.IdleAsync();

        Assert.Equal(1, s.Index.QueuedIn(again));
        Assert.Equal(EmbeddingHoldReason.Budget, s.Index.HeldIn(again)!.Why);
        await LimitAsync(s, c => c.PauseOverBudget = false);
        await AfterAsync(s, time, Minute);
        Assert.Contains(P(At(1)), again.Embeddings.Keys);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_moved_note_keeps_its_vectors_and_costs_nothing(bool held)
    {
        var (s, http, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/old/hens.md");
        if (held) await LimitAsync(s, c => c.PersonBudget = 1);
        var spent = http.Tokens;

        await MoveAsync(s, "/Anna/old/hens.md", "/Anna/new/hens.md");

        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/new/hens.md"));
        Assert.DoesNotContain(P("/Anna/old/hens.md"), (await s.VaultAsync("u1", "Anna")).Embeddings.Keys);
        Assert.Equal(0, s.Index.QueuedIn(await s.VaultAsync("u1", "Anna")));
        Assert.Equal(spent, http.Tokens);
    }

    [Fact]
    public async Task While_held_a_note_edited_and_moved_and_a_section_moved_to_another_note_keep_what_was_paid_for()
    {
        var (s, http, time, world) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/old/farm.md", Section("hens") + Section("ducks"));
        await WriteAsync(s, "u1", "/Anna/barn.md", Section("cows") + Section("goats"));
        await WriteAsync(s, "u1", "/Anna/other/barn.md", Section("mice"));
        await LimitAsync(s, c => c.PersonBudget = 1);

        await EditAsync(s, "u1", "/Anna/old/farm.md", Section("geese") + Section("ducks"));
        await MoveAsync(s, "/Anna/old/farm.md", "/Anna/new/farm.md");
        // Cut first, pasted afterwards, beside a new section, so that the other waits.
        await EditAsync(s, "u1", "/Anna/barn.md", Section("cows"));
        await EditAsync(s, "u1", "/Anna/other/barn.md", Section("owls") + Section("goats"));
        time.Advance(UnlockedVault.DroppedFor + Minute);
        await s.IdleAsync();

        // As stored: another process reads the same.
        var fresh = await StartAsync(world, http, time: time);
        await fresh.VaultAsync("u1", "Anna");
        await fresh.IdleAsync();
        foreach (var server in new[] { s, fresh })
        {
            var found = await server.Notes("u1").SearchAsync(P("/"), "ducks", int.MaxValue, Ct);
            Assert.Equal(["/Anna/new/farm.md", "/Anna/other/barn.md"], found.EditedNotes.Select(p => p.ToString()).Order(StringComparer.Ordinal));
            Assert.Empty(found.StaleNotes);
            Assert.Contains(found.Hits, h => h.Path == P("/Anna/new/farm.md"));
            Assert.Contains(found.Hits, h => h.Path == P("/Anna/other/barn.md"));
        }

        // Lifted: only the two sections that are new are paid for.
        var spent = http.Tokens;
        await LimitAsync(s, c => c.PauseOverBudget = false);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/new/farm.md"));
        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/other/barn.md"));
        var anna = await s.VaultAsync("u1", "Anna");
        var fresher = new[] { "/Anna/new/farm.md", "/Anna/other/barn.md" }
            .SelectMany(p => Chunker.Split(new Note(P(p), anna.Notes[P(p)].Note.Content), s.Index.Bound))
            .Count(c => !c.EmbeddingText.Contains("The ducks", StringComparison.Ordinal) && !c.EmbeddingText.Contains("The goats", StringComparison.Ordinal));
        Assert.InRange(http.Tokens - spent, 1, fresher * Embeddings.TokensPerText);
    }

    [Fact]
    public async Task A_held_note_put_back_as_it_was_keeps_no_vector_of_the_text_it_had_meanwhile()
    {
        var (s, http, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/barn.md", Section("cows") + Section("goats"));
        await WriteAsync(s, "u1", "/Anna/other/barn.md", Section("mice"));
        var anna = await s.VaultAsync("u1", "Anna");
        string[] Hashes() => [.. anna.Embeddings[P("/Anna/other/barn.md")].Chunks.Select(c => c.Hash)];
        var before = Hashes();
        await LimitAsync(s, c => c.PersonBudget = 1);
        var spent = http.Tokens;

        await EditAsync(s, "u1", "/Anna/other/barn.md", Section("owls") + Section("goats"));
        Assert.True(Hashes().Length > before.Length);
        await EditAsync(s, "u1", "/Anna/other/barn.md", Section("mice"));

        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/other/barn.md"));
        Assert.Equal(before, Hashes());
        Assert.Equal(0, s.Index.QueuedIn(anna));
        Assert.Equal(spent, http.Tokens);
    }

    [Fact]
    public async Task A_note_waits_also_when_its_known_vectors_cant_be_stored()
    {
        var (s, _, time, world) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/a/hens.md", Section("hens"));
        await LimitAsync(s, c => c.PersonBudget = 1);
        // Every write of embeddings is refused.
        await world.Db.RunCommandAsync<BsonDocument>(new BsonDocument { { "collMod", "embeddings" }, { "validator", new BsonDocument("nowhere", new BsonDocument("$exists", true)) } }, cancellationToken: Ct);

        await WriteAsync(s, "u1", "/Anna/b/hens.md", Section("hens") + Section("ducks"));

        Assert.Equal(1, s.Index.QueuedIn(await s.VaultAsync("u1", "Anna")));
        await world.Db.RunCommandAsync<BsonDocument>(new BsonDocument { { "collMod", "embeddings" }, { "validator", new BsonDocument() } }, cancellationToken: Ct);
        await LimitAsync(s, c => c.PauseOverBudget = false);
        await AfterAsync(s, time, Minute);
        Assert.True(await EmbeddedAsync(s, "u1", "/Anna/b/hens.md"));
    }

    [Fact]
    public async Task Dropped_vectors_count_as_memory_and_go_after_ten_minutes_by_the_sweep()
    {
        var (s, _, time, _) = await LimitedAsync(_ => { });
        await WriteAsync(s, "u1", At(0), Section("hens"));
        var anna = await s.VaultAsync("u1", "Anna");
        var before = anna.ApproxBytes;
        await TrashAsync(s, "u1", At(0));

        Assert.True(anna.HasDropped);
        Assert.True(anna.ApproxBytes >= before);
        time.Advance(UnlockedVault.DroppedFor - Minute);
        s.Catalog.Sweep();
        Assert.True(anna.HasDropped);
        time.Advance(2 * Minute);
        s.Catalog.Sweep();
        Assert.True(s.Catalog.IsOpen(anna));
        Assert.False(anna.HasDropped);
        Assert.True(anna.ApproxBytes < before);
    }

    [Fact]
    public async Task While_held_vectors_are_compared_only_for_text_that_is_still_there_and_where_it_is_now()
    {
        var (s, _, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/farm.md", Section("hens") + Section("ducks"));
        await LimitAsync(s, c => c.PersonBudget = 1);
        var text = Section("owls") + Section("ducks");
        await EditAsync(s, "u1", "/Anna/farm.md", text);

        var stored = await s.Notes("u1").VectorsAsync(P("/Anna"), Ct);

        Assert.Equal(0, stored.Pending);
        var ducks = Chunker.Split(new Note(P("/Anna/farm.md"), text), s.Index.Bound).Where(c => c.EmbeddingText.Contains("The ducks", StringComparison.Ordinal)).ToList();
        Assert.NotEmpty(ducks);
        Assert.All(ducks, d => Assert.Contains(stored.Chunks, c => (c.StartLine, c.Part) == (d.StartLine, d.Part)));
        var now = Chunker.Split(new Note(P("/Anna/farm.md"), text), s.Index.Bound).Where(c => c.EmbeddingText.Contains("The owls", StringComparison.Ordinal)).Select(c => (c.StartLine, c.Part)).ToHashSet();
        Assert.DoesNotContain(stored.Chunks, c => now.Contains((c.StartLine, c.Part)));

        await EditAsync(s, "u1", "/Anna/farm.md", Section("owls"));
        var none = await s.Notes("u1").VectorsAsync(P("/Anna"), Ct);
        Assert.Equal((0, 1), (none.Chunks.Count, none.Pending));
    }

    [Fact]
    public async Task While_held_an_articles_other_language_is_found_only_by_the_text_it_still_has()
    {
        static NoteSource Farm(string english, long revision) => new("wikipedia", "Q1",
            new Dictionary<string, SourceLanguage> { ["de"] = new("Hof", revision, T0), ["en"] = new("Farm", 1, T0) }, "de",
            new Dictionary<string, string> { ["de"] = "Ein Hof.\n", ["en"] = english });
        static StoredNote Article(NoteSource source, long revision) => new(P("/Anna/Hof.md"),
            Kumbu.Core.Wikipedia.ArticleNote.Compose(source, "de", (_, _) => null, P("/Anna/Hof.md")), revision, "Wikipedia", T0, [], Ref: WriterRef.ForSource("wikipedia"), Source: source);
        var (s, _, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        var notes = s.Notes("u1");
        Assert.True(await notes.TryCreateAsync(Article(Farm(Section("hens") + Section("ducks"), 1), 1), Ct));
        await s.IdleAsync();
        await LimitAsync(s, c => c.PersonBudget = 1);
        var source = Farm(Section("owls") + Section("ducks"), 2);
        Assert.True(await notes.TryReplaceAsync((await notes.GetAsync(P("/Anna/Hof.md"), Ct))!, Article(source, 2), Ct));
        await s.IdleAsync();

        var hits = (await notes.SearchAsync(P("/Anna"), "ducks", int.MaxValue, Ct)).Hits.Where(h => h.Lang == "en").ToList();

        var english = Chunker.Split(new Note(P("/Anna/Hof.md"), Kumbu.Core.Wikipedia.ArticleNote.Searchable(source, "en")!), s.Index.Bound);
        Assert.NotEmpty(hits);
        Assert.All(hits, h => Assert.DoesNotContain("The owls", english.Single(c => (c.StartLine, c.Part) == (h.StartLine, h.Part)).EmbeddingText));
    }

    private static string Section(string word) => $"# {word}\n\n{string.Join(' ', Enumerable.Repeat($"The {word} are in the garden again today.", 60))}\n\n";

    private static async Task MoveAsync(Server s, string from, string to)
    {
        var notes = s.Notes("u1");
        await new NoteMover(notes, TimeProvider.System, new FixedCaller("Test")).MoveAsync(P(from), P(to), rewriteLinks: true, Ct);
        await s.IdleAsync();
    }

    [Fact]
    public async Task While_held_new_text_is_left_to_the_words_and_unchanged_sections_keep_their_meaning()
    {
        static string Section(string name, string word) => $"# {name}\n\n{string.Join(' ', Enumerable.Repeat($"The {word} are in the garden again today.", 60))}\n\n";
        var (s, _, _, _) = await LimitedAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 1_000_000));
        await WriteAsync(s, "u1", "/Anna/farm.md", Section("Hens", "hens") + Section("Ducks", "ducks"));
        await LimitAsync(s, c => c.PersonBudget = 1);

        // A new section above moves the two down; the hens' text is another one.
        var text = Section("Geese", "geese") + Section("Hens", "chickens") + Section("Ducks", "ducks");
        await EditAsync(s, "u1", "/Anna/farm.md", text);
        await WriteAsync(s, "u1", "/Anna/new.md", "Nothing embedded this yet.\n");
        var found = await s.Notes("u1").SearchAsync(P("/"), "ducks", int.MaxValue, Ct);

        Assert.Equal([P("/Anna/new.md")], found.StaleNotes);
        Assert.Equal([P("/Anna/farm.md")], found.EditedNotes);
        Assert.Equal([new HeldNotes("Anna", 2, Budget)], found.Held);
        Assert.Equal(2, found.Pending);
        var now = Chunker.Split(new Note(P("/Anna/farm.md"), text), s.Index.Bound);
        var hit = now.Where(c => found.Hits.Any(h => (h.StartLine, h.Part) == (c.StartLine, c.Part))).ToList();
        Assert.Equal(found.Hits.Count, hit.Count);
        Assert.Contains(hit, c => c.EmbeddingText.Contains("ducks", StringComparison.Ordinal));
        Assert.DoesNotContain(hit, c => c.EmbeddingText.Contains("The geese", StringComparison.Ordinal) || c.EmbeddingText.Contains("chickens", StringComparison.Ordinal));

        // Ranked: the ducks by meaning, the geese by their words.
        var notes = new List<Note> { new(P("/Anna/farm.md"), text), new(P("/Anna/new.md"), "Nothing embedded this yet.\n") };
        var ranked = await SectionSearch.RankAsync(notes, P("/"), "geese", SearchMode.Hybrid, 10, s.Notes("u1"), Ct);
        Assert.Contains(ranked.Hits, h => h.Score is null && h.Chunk.Text.Contains("geese", StringComparison.Ordinal));
    }
}
