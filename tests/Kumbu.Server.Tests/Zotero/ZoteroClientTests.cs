// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Zotero;
using Kumbu.Server.Zotero;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>The requests to Zotero's Web API and the rules they keep (spec §5.2, §6). The bodies are answers recorded from a
/// test library on 2026-12-13 (<c>Fixtures/</c>), redacted.</summary>
public sealed class ZoteroClientTests
{
    private const string ApiKey = "TESTKEY0000000000000000", Library = "users/1234567";
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string Fixture(string name) => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Zotero", "Fixtures", name));

    private static (ZoteroClient Client, FakeZotero Fake, FakeTimeProvider Time) Make()
    {
        var time = new FakeTimeProvider(DateTimeOffset.Parse("2037-03-01T12:00:00Z"));
        var fake = new FakeZotero();
        return (new ZoteroClient(new StubFactory(fake), Options.Create(new KumbuOptions()), time, NullLogger<ZoteroClient>.Instance), fake, time);
    }

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static string Array(IEnumerable<JsonNode?> items) => new JsonArray(items.Select(i => i?.DeepClone()).ToArray()).ToJsonString();

    private static JsonNode Child(string key) => JsonNode.Parse(Fixture("children.json"))!.AsArray().First(c => (string?)c!["key"] == key)!;

    [Fact]
    public async Task Key_parses_access()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => r.RequestUri!.AbsolutePath switch
        {
            "/keys/current" => Json(Fixture("key.json")),
            "/users/1234567/groups" => Json("""[{"id":99,"version":1,"data":{"id":99,"name":"Reading group"}}]"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var key = await client.KeyAsync(ApiKey, Ct);

        Assert.Equal(1234567, key.UserId);
        Assert.Equal("test-user", key.Username);
        Assert.True(key.Library && key.Notes && key.Files);
        Assert.False(key.Write);
        Assert.Equal([new ZoteroLibrary("groups/99", "Reading group")], key.Groups);
        Assert.All(fake.Requests, r =>
        {
            Assert.Equal(ApiKey, r.ApiKey);
            Assert.Equal("3", r.ApiVersion);
        });
    }

    [Fact]
    public async Task Item_with_children_and_annotations()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => r.RequestUri!.AbsolutePath switch
        {
            "/users/1234567/items/WQVG5X4X" => Json(Fixture("item.json")),
            "/users/1234567/items/WQVG5X4X/children" => Json(Fixture("children.json")),
            "/users/1234567/items/MFADRPAS/children" => Json(Fixture("annotations.json")),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var item = await client.ItemAsync(ApiKey, Library, "WQVG5X4X", Ct);

        Assert.NotNull(item);
        Assert.Equal(17, item.Version);
        Assert.Equal("https://www.zotero.org/test-user/items/WQVG5X4X", item.Address);
        Assert.Equal("preprint", item.Data["itemType"].GetString());
        Assert.Equal(["attachment", "attachment", "note", "note"], item.Children.Where(c => c.ItemType != "annotation").Select(c => c.ItemType).Order());
        var annotations = item.Children.Where(c => c.ItemType == "annotation").ToList();
        Assert.Equal(2, annotations.Count);
        Assert.All(annotations, a => Assert.Equal("MFADRPAS", a.Parent));
        Assert.Contains(annotations, a => a.Data["tags"].EnumerateArray().Any(t => t.GetProperty("tag").GetString() == "private"));
        // Only the PDF is asked for annotations, not the linked URL.
        Assert.DoesNotContain(fake.Requests, r => r.Path.Contains("8WK3BXDK"));
    }

    [Fact]
    public async Task A_child_is_no_item()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => Json(Child("MFADRPAS").ToJsonString());
        Assert.Null(await client.ItemAsync(ApiKey, Library, "MFADRPAS", Ct));
        fake.Answer = _ => Json(Child("8WK3BXDK").ToJsonString());
        Assert.Null(await client.ItemAsync(ApiKey, Library, "8WK3BXDK", Ct));
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task Missing_item_is_null()
    {
        var (client, _, _) = Make();
        Assert.Null(await client.ItemAsync(ApiKey, Library, "AAAAAAAA", Ct));
    }

    [Fact]
    public async Task Search_annotated_only()
    {
        var (client, fake, _) = Make();
        var pdf = Child("MFADRPAS");
        fake.Answer = r => (r.RequestUri!.AbsolutePath, r.RequestUri.Query) switch
        {
            ("/users/1234567/items", var q) when q.Contains("itemType=annotation") => Json(Fixture("annotations.json")),
            ("/users/1234567/items", var q) when q.Contains("itemKey=MFADRPAS") => Json(Array([pdf])),
            ("/users/1234567/items", var q) when q.Contains("itemKey=WQVG5X4X") => Json($"[{Fixture("item.json")}]"),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };

        var hit = Assert.Single(await client.SearchAsync(ApiKey, Library, null, null, true, Ct));
        Assert.Equal(new ZoteroHit(Library, "WQVG5X4X", hit.Title, "Vaswani et al.", "2023", "preprint", true, 2, "10.48550/arxiv.1706.03762", null), hit);
        Assert.Contains("Attention", hit.Title);

        Assert.Empty(await client.SearchAsync(ApiKey, Library, "no such words", null, true, Ct));
        Assert.Single(await client.SearchAsync(ApiKey, Library, "attention", null, true, Ct));
        Assert.Single(await client.SearchAsync(ApiKey, Library, "need  VASWANI 2023", null, true, Ct));
        Assert.Empty(await client.SearchAsync(ApiKey, Library, "attention bananas", null, true, Ct));
        // Zotero's tag filters don't reach annotations, so none is ever sent.
        Assert.DoesNotContain(fake.Requests, r => r.Path.Contains("tag="));
    }

    [Fact]
    public async Task Search_asks_top_items_and_leaves_out_attachments_and_notes()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => Json($"[{Fixture("item.json")},{Child("MFADRPAS")}]");
        var hits = await client.SearchAsync(ApiKey, Library, "attention & co", "COLLKEY1", false, Ct);

        Assert.Equal("WQVG5X4X", Assert.Single(hits).Key);
        Assert.Contains("/users/1234567/collections/COLLKEY1/items/top?", fake.Requests.Single().Path);
        Assert.Contains("q=attention%20%26%20co", fake.Requests.Single().Path);
    }

    [Fact]
    public async Task Collections_are_listed_with_their_parents()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => Json("""[{"key":"AAAAAAAA","data":{"key":"AAAAAAAA","name":"Papers","parentCollection":false}},{"key":"BBBBBBBB","data":{"key":"BBBBBBBB","name":"Old","parentCollection":"AAAAAAAA"}}]""");
        Assert.Equal([new ZoteroCollection("AAAAAAAA", "Papers", null), new ZoteroCollection("BBBBBBBB", "Old", "AAAAAAAA")], await client.CollectionsAsync(ApiKey, Library, Ct));
    }

    private static string TopItems(int from, int count, string? doiOfLast = null) =>
        Array(Enumerable.Range(from, count).Select(i => (JsonNode?)new JsonObject
        {
            ["key"] = $"K{i:0000000}",
            ["meta"] = new JsonObject(),
            ["data"] = new JsonObject
            {
                ["key"] = $"K{i:0000000}", ["itemType"] = "book", ["title"] = $"Book {i}",
                ["DOI"] = i == from + count - 1 ? doiOfLast : null, ["ISBN"] = i == from ? "0-306-40615-2 3-16-148410-0" : null,
            },
        }));

    [Fact]
    public async Task Find_by_doi_pages_until_found()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => Json(r.RequestUri!.Query.Contains("start=100") ? TopItems(100, 3, "10.1234/Found") : TopItems(0, 100));

        var hit = await client.FindAsync(ApiKey, Library, "https://doi.org/10.1234/FOUND", Ct);
        Assert.Equal("K0000102", hit?.Key);
        Assert.Equal("10.1234/found", hit?.Doi);
        Assert.Equal(2, fake.Requests.Count);
        Assert.All(fake.Requests, r => Assert.Contains("/users/1234567/items/top?limit=100", r.Path));

        // The pages already read are kept for five minutes: an ISBN (as ISBN-10 here) found in the first costs no request,
        // and one nobody has completes the walk only once.
        Assert.Equal("K0000000", (await client.FindAsync(ApiKey, Library, "0306406152", Ct))?.Key);
        Assert.Equal("9780306406157", (await client.FindAsync(ApiKey, Library, "978-0-306-40615-7", Ct))?.Isbn);
        Assert.Null(await client.FindAsync(ApiKey, Library, "10.9999/none", Ct));
        Assert.Null(await client.FindAsync(ApiKey, Library, "10.9999/none", Ct));
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task Find_asks_again_after_five_minutes()
    {
        var (client, fake, time) = Make();
        fake.Answer = _ => Json(TopItems(0, 3, "10.1/x"));
        await client.FindAsync(ApiKey, Library, "10.1/x", Ct);
        await client.FindAsync(ApiKey, Library, "10.1/x", Ct);
        Assert.Single(fake.Requests);

        time.Advance(TimeSpan.FromMinutes(5) + TimeSpan.FromSeconds(1));
        await client.FindAsync(ApiKey, Library, "10.1/x", Ct);
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task Find_keeps_the_libraries_of_two_keys_apart()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => Json(TopItems(0, 3, "10.1/x"));
        await client.FindAsync(ApiKey, Library, "10.1/x", Ct);
        await client.FindAsync("OTHERKEY1", Library, "10.1/x", Ct);
        Assert.Equal([ApiKey, "OTHERKEY1"], fake.Requests.Select(r => r.ApiKey));
    }

    [Fact]
    public async Task File_follows_the_302_without_the_key()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => r.RequestUri!.Host == "api.zotero.org"
            ? new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://zoterofilestorage.s3.us-east-1.amazonaws.com/abc?sig=1") } }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1, 2, 3]) };

        Assert.Equal([1, 2, 3], (await client.FileAsync(ApiKey, Library, "MFADRPAS", 1024, Ct)).Bytes);
        Assert.Equal([ApiKey, null], fake.Requests.Select(r => r.ApiKey));
        Assert.Equal("zoterofilestorage.s3.us-east-1.amazonaws.com", fake.Requests.Last().Host);
    }

    [Theory]
    [InlineData("https://files.example.test/x")]
    [InlineData("https://zoterofilestorage.s3.us-east-1.amazonaws.com.evil.test/x")]
    [InlineData("https://evil.test/zoterofilestorage.s3.amazonaws.com")]
    [InlineData("http://zoterofilestorage.s3.us-east-1.amazonaws.com/x")]
    [InlineData("https://127.0.0.1/x")]
    public async Task File_redirect_to_another_host_is_refused(string location)
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri(location) } };

        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.FileAsync(ApiKey, Library, "MFADRPAS", 1024, Ct));
        Assert.Single(fake.Requests);
    }

    [Fact]
    public async Task File_over_cap_is_null_without_reading_body()
    {
        var (client, fake, _) = Make();
        var body = new UnreadableStream();
        fake.Answer = r =>
        {
            if (r.RequestUri!.Host == "api.zotero.org")
                return new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://zoterofilestorage.s3.us-east-1.amazonaws.com/big") } };
            var content = new StreamContent(body);
            content.Headers.ContentLength = 3L * 1024 * 1024 * 1024;
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        };

        Assert.Equal(ZoteroFile.Large, await client.FileAsync(ApiKey, Library, "MFADRPAS", 15 * 1024 * 1024, Ct));
        Assert.False(body.WasRead);
    }

    [Fact]
    public async Task File_without_a_declared_length_is_cut_at_the_cap()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new PushContent(10_000) };
        Assert.Equal(ZoteroFile.Large, await client.FileAsync(ApiKey, Library, "MFADRPAS", 1000, Ct));
        Assert.NotNull((await client.FileAsync(ApiKey, Library, "MFADRPAS", 10_000, Ct)).Bytes);
    }

    [Fact]
    public async Task File_zotero_has_none_of_is_null()
    {
        var (client, _, _) = Make();
        Assert.Equal(ZoteroFile.None, await client.FileAsync(ApiKey, Library, "MFADRPAS", 1024, Ct));
    }

    [Fact]
    public async Task Retry_after_429_becomes_unavailable_with_delay()
    {
        var (client, fake, time) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Headers = { RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(7)) } };

        var busy = await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.ItemAsync(ApiKey, Library, "WQVG5X4X", Ct));
        Assert.Equal(TimeSpan.FromSeconds(7), busy.RetryAfter);
        Assert.Equal("Zotero is busy; try again in 7 seconds.", busy.Message);

        // Until then nothing is sent with that key; Zotero limits each key, so another one is asked.
        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.CollectionsAsync(ApiKey, Library, Ct));
        Assert.Single(fake.Requests);
        fake.Answer = _ => Json("[]");
        Assert.Empty(await client.CollectionsAsync("OTHERKEY1", Library, Ct));
        Assert.Equal(2, fake.Requests.Count);

        time.Advance(TimeSpan.FromSeconds(7));
        Assert.Empty(await client.CollectionsAsync(ApiKey, Library, Ct));
        Assert.Equal(3, fake.Requests.Count);
    }

    [Fact]
    public async Task Each_request_of_a_call_is_charged()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => r.RequestUri!.AbsolutePath switch
        {
            "/users/1234567/items/WQVG5X4X" => Json(Fixture("item.json")),
            "/users/1234567/items/WQVG5X4X/children" => Json(Fixture("children.json")),
            "/users/1234567/items/MFADRPAS/children" => Json(Fixture("annotations.json")),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var charged = 0;
        ZoteroClient.Charge.Value = () => ++charged > 2 ? "No more." : null;

        var refused = await Assert.ThrowsAsync<ZoteroRefusedException>(() => client.ItemAsync(ApiKey, Library, "WQVG5X4X", Ct));

        Assert.Equal((ZoteroRefusedException.RateLimited, "No more."), (refused.Code, refused.Message));
        Assert.Equal(2, fake.Requests.Count);
        ZoteroClient.Charge.Value = null;
        Assert.NotNull(await client.ItemAsync(ApiKey, Library, "WQVG5X4X", Ct));
        Assert.Equal(3, charged);
    }

    [Fact]
    public async Task Backoff_header_delays_next_request()
    {
        var (client, fake, time) = Make();
        fake.Answer = _ =>
        {
            var response = Json("[]");
            response.Headers.Add("Backoff", "5");
            return response;
        };

        Assert.Empty(await client.CollectionsAsync(ApiKey, Library, Ct));
        var wait = await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.CollectionsAsync(ApiKey, Library, Ct));
        Assert.Equal(TimeSpan.FromSeconds(5), wait.RetryAfter);
        Assert.Single(fake.Requests);

        time.Advance(TimeSpan.FromSeconds(5));
        Assert.Empty(await client.CollectionsAsync(ApiKey, Library, Ct));
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task A_5xx_is_unavailable_and_holds_every_key_until_retry_after()
    {
        var (client, fake, time) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) { Headers = { RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(20)) } };
        var down = await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.KeyAsync(ApiKey, Ct));
        Assert.Equal("Zotero answered 503.", down.Message);
        Assert.Equal(TimeSpan.FromSeconds(20), down.RetryAfter);

        fake.Answer = _ => Json("[]");
        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.CollectionsAsync("OTHERKEY1", Library, Ct));
        Assert.Single(fake.Requests);
        time.Advance(TimeSpan.FromSeconds(20));
        Assert.Empty(await client.CollectionsAsync("OTHERKEY1", Library, Ct));
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task Only_api_zotero_org()
    {
        var (client, fake, _) = Make();
        fake.Answer = r => r.RequestUri!.AbsolutePath == "/keys/current" ? Json(Fixture("key.json")) : Json("[]");
        await client.KeyAsync(ApiKey, Ct);
        await client.CollectionsAsync(ApiKey, "groups/42", Ct);
        await client.SearchAsync(ApiKey, Library, "a b", "COLLKEY1", false, Ct);
        await client.SearchAsync(ApiKey, Library, null, null, true, Ct);
        await client.FindAsync(ApiKey, Library, "10.1/x", Ct);
        fake.Answer = r => r.RequestUri!.Host == "api.zotero.org" && r.RequestUri.AbsolutePath.EndsWith("/file")
            ? new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://zoterofilestorage.s3.us-east-1.amazonaws.com/f") } }
            : r.RequestUri.Host == "api.zotero.org" ? Json(r.RequestUri.AbsolutePath.EndsWith("/children") ? "[]" : Fixture("item.json")) : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1]) };
        await client.ItemAsync(ApiKey, Library, "WQVG5X4X", Ct);
        await client.FileAsync(ApiKey, Library, "MFADRPAS", 1024, Ct);

        Assert.NotEmpty(fake.Requests);
        Assert.All(fake.Requests, r => Assert.Matches(@"^https://(api\.zotero\.org|zoterofilestorage\.s3\.us-east-1\.amazonaws\.com)/", r.Uri.AbsoluteUri));
        Assert.All(fake.Requests.Where(r => r.Host != "api.zotero.org"), r => Assert.Null(r.ApiKey));
    }

    [Theory]
    [InlineData("users/1/../../keys")]
    [InlineData("users/1234567/items")]
    [InlineData("groups/0")]
    [InlineData("users/12?x=1")]
    [InlineData("")]
    public async Task A_library_that_is_no_reference_never_reaches_a_url(string library)
    {
        var (client, fake, _) = Make();
        await Assert.ThrowsAsync<ArgumentException>(() => client.ItemAsync(ApiKey, library, "WQVG5X4X", Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.SearchAsync(ApiKey, library, null, null, false, Ct));
        Assert.Empty(fake.Requests);
    }

    [Theory]
    [InlineData("wqvg5x4x")]
    [InlineData("WQVG5X4X/children")]
    [InlineData("../keys")]
    public async Task An_item_key_that_is_no_key_never_reaches_a_url(string key)
    {
        var (client, fake, _) = Make();
        await Assert.ThrowsAsync<ArgumentException>(() => client.ItemAsync(ApiKey, Library, key, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.FileAsync(ApiKey, Library, key, 1024, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.SearchAsync(ApiKey, Library, null, key, false, Ct));
        Assert.Empty(fake.Requests);
    }

    [Fact]
    public async Task Invalid_key_403_is_key_rejected()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.Forbidden);
        await Assert.ThrowsAsync<ZoteroKeyRejectedException>(() => client.KeyAsync(ApiKey, Ct));
    }

    [Theory]
    [InlineData("")]
    [InlineData("abc\r\nX-Evil: 1")]
    [InlineData("a b")]
    public async Task A_key_that_cannot_be_a_header_is_rejected_unsent(string apiKey)
    {
        var (client, fake, _) = Make();
        await Assert.ThrowsAsync<ZoteroKeyRejectedException>(() => client.KeyAsync(apiKey, Ct));
        Assert.Empty(fake.Requests);
    }

    [Fact]
    public async Task An_answer_of_another_shape_is_unavailable()
    {
        var (client, fake, _) = Make();
        fake.Answer = _ => Json("""{"not":"a list"}""");
        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.CollectionsAsync(ApiKey, Library, Ct));
        fake.Answer = _ => Json("<html>");
        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => client.CollectionsAsync(ApiKey, Library, Ct));
    }

    private sealed class FakeZotero : HttpMessageHandler
    {
        public sealed record Request(Uri Uri, string? ApiKey, string? ApiVersion)
        {
            public string Host => Uri.Host;
            public string Path => Uri.PathAndQuery;
        }

        public System.Collections.Concurrent.ConcurrentQueue<Request> Requests { get; } = new();
        public Func<HttpRequestMessage, HttpResponseMessage> Answer { get; set; } = _ => new HttpResponseMessage(HttpStatusCode.NotFound);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string? Header(string name) => request.Headers.TryGetValues(name, out var v) ? v.Single() : null;
            Requests.Enqueue(new Request(request.RequestUri!, Header("Zotero-API-Key"), Header("Zotero-API-Version")));
            return Task.FromResult(Answer(request));
        }
    }

    private sealed class StubFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(ZoteroServices.HttpClientName, name);
            return new HttpClient(handler, disposeHandler: false);
        }
    }

    private sealed class UnreadableStream : Stream
    {
        public bool WasRead { get; private set; }
        public override int Read(byte[] buffer, int offset, int count) { WasRead = true; throw new InvalidOperationException("The body must not be read."); }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) { WasRead = true; throw new InvalidOperationException("The body must not be read."); }
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    /// <summary>A body of a given size that doesn't say how large it is.</summary>
    private sealed class PushContent(int length) : HttpContent
    {
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context) => await stream.WriteAsync(new byte[length]);
        protected override bool TryComputeLength(out long l) { l = 0; return false; }
    }
}
