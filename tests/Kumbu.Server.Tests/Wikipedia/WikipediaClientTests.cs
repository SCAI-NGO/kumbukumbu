// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Kumbu.Server.Skills;
using Kumbu.Server.Wikipedia;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>The requests to Wikipedia and Wikidata and the rules they keep (spec §5.1, §5.2). The bodies are the shapes
/// the core REST API, the action API and Wikidata's <c>wbgetentities</c> answer with, trimmed to what the client reads.</summary>
public sealed class WikipediaClientTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private const string SearchBody = """
        {"pages":[
          {"id":26903,"key":"Solar_System","title":"Solar System","excerpt":"The <span class=\"searchmatch\">Solar</span> System","matched_title":null,"description":"The Sun and objects orbiting it","thumbnail":null},
          {"id":1,"key":"Solar","title":"Solar","excerpt":"","matched_title":null,"description":null,"thumbnail":null}]}
        """;

    private const string PagesBody = """
        {"batchcomplete":true,"query":{
          "normalized":[{"fromencoded":false,"from":"sun","to":"Sun"}],
          "redirects":[{"from":"Mercury","to":"Mercury (planet)"},{"from":"Sonne","to":"Sun","tofragment":"Etymology"}],
          "pages":[
            {"pageid":26,"ns":0,"title":"Sun","pageprops":{"wikibase_item":"Q525"}},
            {"pageid":22,"ns":0,"title":"Mercury (planet)","pageprops":{"wikibase_item":"Q308"}},
            {"pageid":99,"ns":0,"title":"Mercury (disambiguation)","pageprops":{"disambiguation":"","wikibase_item":"Q1"}},
            {"ns":0,"title":"No such page","missing":true},
            {"title":"A|B","invalidreason":"The requested page title contains invalid characters: \"|\".","invalid":true}]}}
        """;

    private const string SitelinksBody = """
        {"entities":{
          "Q525":{"type":"item","id":"Q525","lastrevid":77,"sitelinks":{"dewiki":{"site":"dewiki","title":"Sonne","badges":[]},"enwiki":{"site":"enwiki","title":"Sun","badges":[]}}},
          "Q1":{"id":"Q1","missing":""}},"success":1}
        """;

    private const string RevisionsBody = """
        {"batchcomplete":true,"query":{
          "normalized":[{"fromencoded":false,"from":"sun","to":"Sun"}],
          "pages":[
            {"pageid":26,"ns":0,"title":"Sun","revisions":[{"revid":1234567890,"parentid":1234567800,"timestamp":"2026-11-30T08:15:42Z"}]},
            {"ns":0,"title":"No such page","missing":true}]}}
        """;

    private static (WikipediaClient Client, FakeWikipedia Fake) Make(KumbuOptions? options = null, FakeWikipedia? fake = null) =>
        Make(new FakeTimeProvider(DateTimeOffset.Parse("2037-03-01T12:00:00Z")), options, fake);

    private static (WikipediaClient Client, FakeWikipedia Fake) Make(FakeTimeProvider time, KumbuOptions? options = null, FakeWikipedia? fake = null)
    {
        fake ??= new FakeWikipedia();
        return (new WikipediaClient(new StubFactory(fake), Options.Create(options ?? new KumbuOptions()), time, NullLogger<WikipediaClient>.Instance), fake);
    }

    [Fact]
    public async Task Search_asks_the_core_rest_api_for_ten_hits()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SearchBody);
        var hits = await client.SearchAsync("en", "solar & system?", Ct);

        Assert.Equal("https://en.wikipedia.org/w/rest.php/v1/search/page?q=solar%20%26%20system%3F&limit=10", Assert.Single(fake.Requests).Uri.AbsoluteUri);
        Assert.Equal([new WikiHit("en", "Solar System", "The Sun and objects orbiting it"), new WikiHit("en", "Solar", null)], hits);
    }

    [Fact]
    public async Task The_user_agent_names_version_public_url_and_contact()
    {
        var (client, fake) = Make(new KumbuOptions { PublicUrl = "https://kumbu.example.org", Privacy = new PrivacyOptions { Contact = "privacy@example.org" } });
        fake.Answer = _ => Json(SearchBody);
        await client.SearchAsync("en", "x", Ct);
        Assert.Equal($"Kumbu/{BuildVersion.Semver} (+wikipedia; https://kumbu.example.org; privacy@example.org)", fake.Requests.Single().UserAgent);
    }

    [Fact]
    public async Task The_user_agent_falls_back_to_the_repository_and_leaves_out_a_missing_contact()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SearchBody);
        await client.SearchAsync("en", "x", Ct);
        Assert.Equal($"Kumbu/{BuildVersion.Semver} (+wikipedia; https://github.com/SCAI-NGO/kumbukumbu)", fake.Requests.Single().UserAgent);
    }

    [Fact]
    public async Task A_contact_cannot_break_out_of_the_user_agent()
    {
        var (client, fake) = Make(new KumbuOptions { Privacy = new PrivacyOptions { Contact = "a@b.org) evil (²\r\nX: y" } });
        fake.Answer = _ => Json(SearchBody);
        await client.SearchAsync("en", "x", Ct);
        var ua = fake.Requests.Single().UserAgent!;
        Assert.DoesNotContain('\n', ua);
        Assert.DoesNotContain('²', ua);
        Assert.Single(ua, ')');
    }

    [Theory, InlineData("../"), InlineData("xx.evil"), InlineData("EN"), InlineData(""), InlineData("en.wikipedia.org/")]
    public async Task An_unknown_language_is_refused_before_any_request(string language)
    {
        var (client, fake) = Make();
        await Assert.ThrowsAsync<ArgumentException>(() => client.SearchAsync(language, "x", Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.PagesAsync(language, ["Sun"], Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.ArticleAsync(language, "Sun", Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.RevisionsAsync(language, ["Sun"], Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.SitelinksAsync(["Q525"], [language], Ct));
        Assert.Empty(fake.Requests);
    }

    [Fact]
    public async Task Pages_resolves_redirects_and_normalised_titles_marks_disambiguations_and_missing_pages()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(PagesBody);
        var pages = await client.PagesAsync("en", ["sun", "Mercury", "Sonne", "Mercury (disambiguation)", "No such page", "A|B"], Ct);

        var uri = Assert.Single(fake.Requests).Uri;
        Assert.Equal("en.wikipedia.org", uri.Host);
        Assert.Equal("/w/api.php", uri.AbsolutePath);
        Assert.Equal("?action=query&format=json&formatversion=2&redirects=1&prop=pageprops&ppprop=wikibase_item%7Cdisambiguation&titles=sun%7CMercury%7CSonne%7CMercury%20%28disambiguation%29%7CNo%20such%20page", uri.Query);
        Assert.Equal(
        [
            new WikiPage("en", "sun", "Sun", "Q525", false, false),
            new WikiPage("en", "Mercury", "Mercury (planet)", "Q308", false, false),
            new WikiPage("en", "Sonne", "Sun", "Q525", false, false),
            new WikiPage("en", "Mercury (disambiguation)", "Mercury (disambiguation)", "Q1", true, false),
            new WikiPage("en", "No such page", "No such page", null, false, true),
            new WikiPage("en", "A|B", "A|B", null, false, true),
        ], pages);
    }

    [Fact]
    public async Task Pages_asks_fifty_titles_at_a_time()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"batchcomplete":true,"query":{"pages":[]}}""");
        var titles = Enumerable.Range(0, 120).Select(i => $"T{i}").ToList();
        var pages = await client.PagesAsync("en", titles, Ct);

        Assert.Equal(3, fake.Requests.Count);
        Assert.Equal(titles, pages.Select(p => p.Requested));
        Assert.All(pages, p => Assert.True(p.Missing));
    }

    [Fact]
    public async Task Sitelinks_maps_site_ids_to_languages_for_the_languages_asked()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SitelinksBody);
        var links = await client.SitelinksAsync(["Q525", "Q1"], ["de", "en", "fr"], Ct);

        var uri = Assert.Single(fake.Requests).Uri;
        Assert.Equal("www.wikidata.org", uri.Host);
        Assert.Equal("/w/api.php", uri.AbsolutePath);
        Assert.Equal("?action=wbgetentities&format=json&props=info%7Csitelinks&ids=Q525%7CQ1&sitefilter=dewiki%7Cenwiki%7Cfrwiki", uri.Query);
        Assert.Equal("Sonne", links["Q525"].Titles["de"]);
        Assert.Equal("Sun", links["Q525"].Titles["en"]);
        Assert.False(links["Q525"].Titles.ContainsKey("fr"));
        Assert.Equal(77, links["Q525"].Revision);
        Assert.Empty(links["Q1"].Titles);
        Assert.Null(links["Q1"].Revision);
    }

    [Fact]
    public async Task Facts_asks_for_the_statements_then_the_names_of_the_items_they_name()
    {
        var (client, fake) = Make();
        fake.Answer = uri => Json(uri.Query.Contains("props=labels", StringComparison.Ordinal)
            ? """{"entities":{"Q1":{"id":"Q1","labels":{"en":{"language":"en","value":"poet"},"mul":{"language":"mul","value":"no"}}},"Q2":{"id":"Q2","labels":{"mul":{"language":"mul","value":"Marbach"}}}},"success":1}"""
            : """
              {"entities":{"Q22670":{"id":"Q22670","lastrevid":42,"claims":{
                "P106":[{"rank":"normal","mainsnak":{"snaktype":"value","datavalue":{"value":{"id":"Q1"}}}}],
                "P19":[{"rank":"normal","mainsnak":{"snaktype":"value","datavalue":{"value":{"id":"Q2"}}}}]}}},"success":1}
              """);

        var facts = await client.FactsAsync("Q22670", Ct);

        Assert.Equal(
            ["?action=wbgetentities&format=json&props=info%7Cclaims&ids=Q22670", "?action=wbgetentities&format=json&props=labels&languages=en%7Cmul&languagefallback=1&ids=Q2%7CQ1"],
            fake.Requests.Select(r => r.Uri.Query));
        Assert.All(fake.Requests, r => Assert.Equal("www.wikidata.org", r.Uri.Host));
        Assert.Equal(42, facts!.Revision);
        Assert.Equal(["birthplace=Marbach", "occupation=poet"], facts.Items.Select(f => $"{f.Name}={string.Join('|', f.Values)}"));
    }

    [Theory, InlineData("q525"), InlineData("Q525|Q1"), InlineData("Q1&props=x")]
    public async Task Facts_only_asks_for_an_item_id(string item)
    {
        var (client, fake) = Make();
        await Assert.ThrowsAsync<ArgumentException>(() => client.FactsAsync(item, Ct));
        Assert.Empty(fake.Requests);
    }

    /// <summary>As Wikidata answers for an item merged into another: under the old id, with the other's data.</summary>
    [Fact]
    public async Task A_merged_item_answers_with_the_other_items_titles_and_facts()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"entities":{"Q1":{"lastrevid":9,"redirects":{"from":"Q1","to":"Q2"},"id":"Q2","claims":{"P1082":[{"rank":"normal","mainsnak":{"snaktype":"value","datavalue":{"value":{"amount":"+5","unit":"1"}}}}]},"sitelinks":{"enwiki":{"title":"Sun"}}}},"success":1}""");

        var item = (await client.SitelinksAsync(["Q1"], ["en"], Ct))["Q1"];
        Assert.Equal(("Sun", 9L), (item.Titles["en"], item.Revision));
        Assert.Equal("5", Assert.Single(Assert.Single((await client.FactsAsync("Q1", Ct))!.Items).Values));
    }

    [Fact]
    public async Task Facts_of_an_item_Wikidata_does_not_know_are_none()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"entities":{"Q1":{"id":"Q1","missing":""}},"success":1}""");
        Assert.Null(await client.FactsAsync("Q1", Ct));
        Assert.Single(fake.Requests);
    }

    [Theory, InlineData("Q525"), InlineData("q525"), InlineData("Q525|Q1"), InlineData("../x"), InlineData("")]
    public async Task Sitelinks_only_asks_for_item_ids(string item)
    {
        var (client, fake) = Make();
        if (item == "Q525") { fake.Answer = _ => Json(SitelinksBody); await client.SitelinksAsync([item], ["en"], Ct); return; }
        await Assert.ThrowsAsync<ArgumentException>(() => client.SitelinksAsync([item], ["en"], Ct));
        Assert.Empty(fake.Requests);
    }

    [Fact]
    public async Task Article_reads_the_html_and_the_revision()
    {
        var (client, fake) = Make();
        fake.Answer = uri => uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal)
            ? Text("<html><body><p>Hello ² world</p></body></html>", "text/html")
            : Json(RevisionsBody);
        var article = await client.ArticleAsync("en", "Sun", Ct);

        Assert.Equal("https://en.wikipedia.org/w/rest.php/v1/page/Sun/html", fake.Requests.Single(r => r.Uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal)).Uri.AbsoluteUri);
        Assert.Equal("en", article.Language);
        Assert.Equal("Sun", article.Title);
        Assert.Equal(1234567890, article.Revision);
        Assert.Equal(new DateTime(2026, 11, 30, 8, 15, 42, DateTimeKind.Utc), article.At);
        Assert.Equal(DateTimeKind.Utc, article.At.Kind);
        Assert.Contains("Hello ² world", article.Html);
    }

    [Fact]
    public async Task Article_titles_become_underscored_escaped_path_segments()
    {
        var (client, fake) = Make();
        fake.Answer = uri => uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal) ? Text("<p>x</p>", "text/html")
            : Json("""{"batchcomplete":true,"query":{"pages":[{"pageid":5,"ns":0,"title":"AC/DC (band) ?x#y","revisions":[{"revid":7,"parentid":6,"timestamp":"2026-01-02T03:04:05Z"}]}]}}""");
        await client.ArticleAsync("en", "AC/DC (band) ?x#y", Ct);
        Assert.Equal("https://en.wikipedia.org/w/rest.php/v1/page/AC%2FDC_%28band%29_%3Fx%23y/html", fake.Requests.First(r => r.Uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal)).Uri.AbsoluteUri);
    }

    [Fact]
    public async Task Revisions_maps_each_requested_title_through_normalisation_and_leaves_out_missing_pages()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(RevisionsBody);
        var revisions = await client.RevisionsAsync("en", ["sun", "No such page"], Ct);

        var uri = Assert.Single(fake.Requests).Uri;
        Assert.Equal("?action=query&format=json&formatversion=2&prop=revisions&rvprop=ids%7Ctimestamp&titles=sun%7CNo%20such%20page", uri.Query);
        var sun = Assert.Single(revisions);
        Assert.Equal("sun", sun.Key);
        Assert.Equal(1234567890, sun.Value.Revision);
        Assert.Equal(new DateTime(2026, 11, 30, 8, 15, 42, DateTimeKind.Utc), sun.Value.At);
    }

    [Fact]
    public async Task A_429_is_busy_for_as_long_as_retry_after_says()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Status(HttpStatusCode.TooManyRequests, retryAfter: 20);
        var e = await Assert.ThrowsAsync<WikipediaBusyException>(() => client.SearchAsync("en", "x", Ct));
        Assert.Equal(TimeSpan.FromSeconds(20), e.RetryAfter);
    }

    [Fact]
    public async Task A_429_without_retry_after_is_busy_for_thirty_seconds()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Status(HttpStatusCode.TooManyRequests);
        var e = await Assert.ThrowsAsync<WikipediaBusyException>(() => client.PagesAsync("en", ["Sun"], Ct));
        Assert.Equal(TimeSpan.FromSeconds(30), e.RetryAfter);
    }

    [Fact]
    public async Task After_a_429_no_request_is_sent_until_the_wait_is_over()
    {
        var time = new FakeTimeProvider(DateTimeOffset.Parse("2037-03-01T12:00:00Z"));
        var (client, fake) = Make(time);
        fake.Answer = _ => Status(HttpStatusCode.TooManyRequests, retryAfter: 20);
        await Assert.ThrowsAsync<WikipediaBusyException>(() => client.SearchAsync("en", "x", Ct));
        fake.Answer = _ => Json(PagesBody);
        time.Advance(TimeSpan.FromSeconds(5));

        var e = await Assert.ThrowsAsync<WikipediaBusyException>(() => client.PagesAsync("en", ["Sun"], Ct));

        Assert.Equal(TimeSpan.FromSeconds(15), e.RetryAfter);
        Assert.Equal("Wikipedia is busy; try again in 15 seconds.", e.Message);
        Assert.Single(fake.Requests);

        time.Advance(TimeSpan.FromSeconds(15));
        Assert.NotEmpty(await client.PagesAsync("en", ["Sun"], Ct));
        Assert.Equal(2, fake.Requests.Count);
    }

    [Fact]
    public async Task A_redirect_is_not_followed_and_is_unavailable()
    {
        var (client, fake) = Make();
        fake.Answer = uri => IsHtml(uri) ? Status(HttpStatusCode.Found, location: "https://evil.example/") : Json(RevisionsBody);
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.ArticleAsync("en", "Sun", Ct));
        Assert.Equal(2, fake.Requests.Count);
        Assert.Contains(fake.Requests, r => IsHtml(r.Uri));
    }

    [Theory, InlineData(HttpStatusCode.NotFound), InlineData(HttpStatusCode.InternalServerError)]
    public async Task Other_failures_are_unavailable(HttpStatusCode status)
    {
        var (client, fake) = Make();
        fake.Answer = _ => Status(status);
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.SearchAsync("en", "x", Ct));
    }

    [Fact]
    public async Task A_json_answer_over_two_megabytes_is_unavailable()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Text(new string(' ', 2 * 1024 * 1024 + 1), "application/json");
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.SearchAsync("en", "x", Ct));
    }

    [Fact]
    public async Task A_body_over_the_cap_is_unavailable_even_without_content_length()
    {
        var (client, fake) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new UnsizedContent(2 * 1024 * 1024 + 1) };
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.SearchAsync("en", "x", Ct));
    }

    [Fact]
    public async Task An_html_answer_over_eight_megabytes_is_unavailable()
    {
        var (client, fake) = Make();
        fake.Answer = uri => IsHtml(uri) ? Text(new string('a', 8 * 1024 * 1024 + 1), "text/html") : Json(RevisionsBody);
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.ArticleAsync("en", "Sun", Ct));
        Assert.Contains(fake.Requests, r => IsHtml(r.Uri));
    }

    [Fact]
    public async Task An_html_answer_of_just_under_eight_megabytes_is_read()
    {
        var (client, fake) = Make();
        fake.Answer = uri => IsHtml(uri) ? Text(new string('a', 8 * 1024 * 1024), "text/html") : Json(RevisionsBody);
        Assert.Equal(8 * 1024 * 1024, (await client.ArticleAsync("en", "Sun", Ct)).Html.Length);
    }

    private static string CommonsBody => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Wikipedia", "Fixtures", "commons-imageinfo.json"));

    [Fact]
    public async Task Images_asks_commons_for_960_pixel_thumbnails_and_maps_the_answer_to_the_names_asked()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(CommonsBody);
        var images = await client.ImagesAsync(["Solar_eclipse.jpg", "Small logo.svg", "Missing picture.jpg"], Ct);

        var uri = Assert.Single(fake.Requests).Uri;
        Assert.Equal("commons.wikimedia.org", uri.Host);
        Assert.Equal("/w/api.php", uri.AbsolutePath);
        Assert.Equal("?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url%7Cmime%7Csize%7Csha1%7Cextmetadata&iiurlwidth=960&iiextmetadatafilter=Artist%7CCredit%7CLicenseShortName&titles=File%3ASolar_eclipse.jpg%7CFile%3ASmall%20logo.svg%7CFile%3AMissing%20picture.jpg", uri.Query);
        Assert.Equal(2, images.Count);
        var eclipse = images[0];
        Assert.Equal("Solar_eclipse.jpg", eclipse.File);
        Assert.Equal("image/jpeg", eclipse.Mime);
        Assert.Equal(960, eclipse.Width);
        Assert.Equal("5f1d3b2a9c8e7d6b4a3f2e1d0c9b8a7f6e5d4c3b", eclipse.Sha1);
        Assert.Equal("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Solar_eclipse.jpg/960px-Solar_eclipse.jpg", eclipse.Thumb.AbsoluteUri);
        Assert.Contains("Example Photographer", eclipse.ArtistHtml);
        Assert.Equal("Own work", eclipse.CreditHtml);
        Assert.Equal("CC BY-SA 4.0", eclipse.Licence);
        var logo = images[1];
        Assert.Equal(("Small logo.svg", "image/svg+xml", 200), (logo.File, logo.Mime, logo.Width));
        Assert.Equal("", logo.ArtistHtml);
        Assert.Equal("Self-made", logo.CreditHtml);
    }

    [Fact]
    public async Task Images_asks_fifty_files_at_a_time()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"batchcomplete":true,"query":{"pages":[]}}""");
        var files = Enumerable.Range(0, 120).Select(i => $"F{i}.jpg").ToList();
        Assert.Empty(await client.ImagesAsync(files, Ct));
        Assert.Equal(3, fake.Requests.Count);
    }

    [Fact]
    public async Task Width_960_is_always_asked()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"batchcomplete":true,"query":{"pages":[]}}""");
        await client.ImagesAsync(["A.jpg"], Ct);
        Assert.Contains("&iiurlwidth=960&", fake.Requests.Single().Uri.Query);
        Assert.Equal(960, WikipediaClient.ThumbnailWidth);
    }

    [Fact]
    public async Task Missing_thumburl_or_sha1_is_left_out()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""
            {"batchcomplete":true,"query":{"pages":[
              {"ns":6,"title":"File:A.jpg","imageinfo":[{"width":10,"mime":"image/jpeg","sha1":"aa","extmetadata":{}}]},
              {"ns":6,"title":"File:B.jpg","imageinfo":[{"width":10,"mime":"image/jpeg","thumburl":"https://upload.wikimedia.org/wikipedia/commons/thumb/b/b.jpg","thumbwidth":10}]},
              {"ns":6,"title":"File:C.jpg","imageinfo":[{"width":10,"mime":"image/jpeg","sha1":"cc","thumburl":"https://upload.wikimedia.org/wikipedia/commons/thumb/c/c.jpg","thumbwidth":10}]}]}}
            """);
        var image = Assert.Single(await client.ImagesAsync(["A.jpg", "B.jpg", "C.jpg"], Ct));
        Assert.Equal("C.jpg", image.File);
        Assert.Equal("", image.ArtistHtml);
        Assert.Null(image.CreditHtml);
        Assert.Equal("", image.Licence);
    }

    [Fact]
    public async Task Other_mime_left_out()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""
            {"batchcomplete":true,"query":{"pages":[
              {"ns":6,"title":"File:A.ogg","imageinfo":[{"width":10,"mime":"audio/ogg","sha1":"aa","thumburl":"https://upload.wikimedia.org/wikipedia/commons/thumb/a/a.ogg","thumbwidth":10}]},
              {"ns":6,"title":"File:B.webm","imageinfo":[{"width":10,"mime":"video/webm","sha1":"bb","thumburl":"https://upload.wikimedia.org/wikipedia/commons/thumb/b/b.webm","thumbwidth":10}]},
              {"ns":6,"title":"File:C.webp","imageinfo":[{"width":10,"mime":"image/webp","sha1":"cc","thumburl":"https://upload.wikimedia.org/wikipedia/commons/thumb/c/c.webp","thumbwidth":10}]}]}}
            """);
        var image = Assert.Single(await client.ImagesAsync(["A.ogg", "B.webm", "C.webp"], Ct));
        Assert.Equal("image/webp", image.Mime);
    }

    [Fact]
    public async Task Titles_with_odd_characters_are_escaped()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("""{"batchcomplete":true,"query":{"pages":[]}}""");
        await client.ImagesAsync(["A?b#c%d&e.jpg", "Bild – 日本.jpg", "a|b.jpg"], Ct);

        var query = fake.Requests.Single().Uri.Query;
        Assert.EndsWith("&titles=File%3AA%3Fb%23c%25d%26e.jpg%7CFile%3ABild%20%E2%80%93%20%E6%97%A5%E6%9C%AC.jpg", query);
        Assert.DoesNotContain("a%7Cb", query);
    }

    [Fact]
    public async Task A_thumbnail_comes_from_upload_wikimedia_org()
    {
        var (client, fake) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1, 2, 3]) };
        var bytes = await client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/960px-X.jpg"), Ct);
        Assert.Equal(new byte[] { 1, 2, 3 }, bytes);
        Assert.Equal(["image/*"], fake.Requests.Single().Accept);
    }

    [Theory,
        InlineData("https://evil.example/wikipedia/commons/thumb/a/X.jpg"),
        InlineData("https://commons.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"),
        InlineData("https://upload.wikimedia.org.evil.example/wikipedia/commons/thumb/a/X.jpg"),
        InlineData("http://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"),
        InlineData("https://upload.wikimedia.org:8443/wikipedia/commons/thumb/a/X.jpg"),
        InlineData("https://user@upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg")]
    public async Task Thumbnail_off_upload_host_throws(string url)
    {
        var (client, fake) = Make();
        await Assert.ThrowsAsync<InvalidOperationException>(() => client.ThumbnailAsync(new Uri(url), Ct));
        Assert.Empty(fake.Requests);
    }

    [Theory,
        InlineData("https://upload.wikimedia.org/wikipedia/en/thumb/a/X.jpg"),
        InlineData("https://upload.wikimedia.org/wikipedia/commonsx/a/X.jpg"),
        InlineData("https://upload.wikimedia.org/x"),
        InlineData("https://upload.wikimedia.org/wikipedia/commons/../en/X.jpg"),
        InlineData("https://upload.wikimedia.org/wikipedia/commons/..%2Fen/x"),
        InlineData("https://upload.wikimedia.org/wikipedia/commons/..%5Cen/x")]
    public async Task Thumbnail_outside_commons_path_throws(string url)
    {
        var (client, fake) = Make();
        await Assert.ThrowsAsync<InvalidOperationException>(() => client.ThumbnailAsync(new Uri(url), Ct));
        Assert.Empty(fake.Requests);
    }

    [Fact]
    public async Task Thumbnail_over_2MB_is_null_without_reading_body()
    {
        var (client, fake) = Make();
        var content = new UnreadableContent(3L * 1024 * 1024 * 1024);
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        Assert.Null(await client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"), Ct));
        Assert.False(content.Read);
    }

    [Fact]
    public async Task Thumbnail_over_2MB_without_content_length_is_null_and_stops_reading()
    {
        var (client, fake) = Make();
        var content = new UnsizedContent(1L << 30);
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        Assert.Null(await client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"), Ct));
        Assert.True(content.Written < WikipediaClient.MaxThumbnailBytes + 1024 * 1024, $"{content.Written} bytes produced");
    }

    [Fact]
    public async Task Thumbnail_of_exactly_2MB_is_read()
    {
        var (client, fake) = Make();
        fake.Answer = _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(new byte[WikipediaClient.MaxThumbnailBytes]) };
        Assert.Equal(WikipediaClient.MaxThumbnailBytes, (await client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"), Ct))!.Length);
    }

    [Fact]
    public async Task Thumbnail_redirect_not_followed()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Status(HttpStatusCode.Found, location: "https://evil.example/x.jpg");
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"), Ct));
        Assert.Single(fake.Requests);
    }

    [Fact]
    public async Task Thumbnail_429_sets_the_hold()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Status(HttpStatusCode.TooManyRequests, retryAfter: 20);
        await Assert.ThrowsAsync<WikipediaBusyException>(() => client.ThumbnailAsync(new Uri("https://upload.wikimedia.org/wikipedia/commons/thumb/a/X.jpg"), Ct));
        await Assert.ThrowsAsync<WikipediaBusyException>(() => client.ArticleAsync("en", "Sun", Ct));
        Assert.Single(fake.Requests);
    }

    [Fact]
    public async Task The_fake_world_serves_commons_image_info_and_thumbnails()
    {
        var world = new FakeWikipediaWorld();
        world.AddImage("Solar eclipse.jpg", [9, 8, 7], artist: "<b>Ann</b>");
        var client = new WikipediaClient(new FakeWikipediaFactory(world), Options.Create(new KumbuOptions()), new FakeTimeProvider(DateTimeOffset.Parse("2037-03-01T12:00:00Z")), NullLogger<WikipediaClient>.Instance);

        var image = Assert.Single(await client.ImagesAsync(["Solar_eclipse.jpg", "Nothing.jpg"], Ct));
        Assert.Equal("Solar_eclipse.jpg", image.File);
        Assert.Equal("<b>Ann</b>", image.ArtistHtml);
        Assert.Equal(new byte[] { 9, 8, 7 }, await client.ThumbnailAsync(image.Thumb, Ct));
    }

    private sealed class UnreadableContent(long length) : HttpContent
    {
        public bool Read { get; private set; }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            Read = true;
            return Task.CompletedTask;
        }

        protected override Task<Stream> CreateContentReadStreamAsync()
        {
            Read = true;
            return Task.FromResult<Stream>(new MemoryStream());
        }

        protected override bool TryComputeLength(out long l) { l = length; return true; }
    }

    private static bool IsHtml(Uri uri) => uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal);

    [Fact]
    public async Task An_api_error_answer_is_unavailable_not_a_missing_page()
    {
        const string error = """{"error":{"code":"x","info":"y"}}""";
        var (client, fake) = Make();
        fake.Answer = _ => Json(error);
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.PagesAsync("en", ["Sun"], Ct));
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.RevisionsAsync("en", ["Sun"], Ct));
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.SitelinksAsync(["Q525"], ["en"], Ct));
    }

    [Fact]
    public async Task Only_pages_of_the_main_namespace_are_articles()
    {
        var (client, fake) = Make();
        fake.Answer = uri => uri.Query.Contains("prop=pageprops", StringComparison.Ordinal)
            ? Json("""{"batchcomplete":true,"query":{"pages":[{"pageid":5,"ns":2,"title":"User:Bob","pageprops":{"wikibase_item":"Q5"}},{"pageid":6,"ns":-1,"title":"Special:Random"}]}}""")
            : Json("""{"batchcomplete":true,"query":{"pages":[{"pageid":5,"ns":2,"title":"User:Bob","revisions":[{"revid":7,"parentid":6,"timestamp":"2026-01-02T03:04:05Z"}]}]}}""");
        var pages = await client.PagesAsync("en", ["User:Bob", "Special:Random"], Ct);
        Assert.All(pages, p => Assert.True(p.Missing));
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.ArticleAsync("en", "User:Bob", Ct));
        Assert.DoesNotContain(fake.Requests, r => IsHtml(r.Uri));
    }

    [Fact]
    public async Task Duplicate_languages_are_asked_once()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SitelinksBody);
        await client.SitelinksAsync(["Q525"], ["de", "de", "en"], Ct);
        Assert.EndsWith("sitefilter=dewiki%7Cenwiki", fake.Requests.Single().Uri.Query);
    }

    [Fact]
    public async Task A_request_that_takes_longer_than_ten_seconds_is_unavailable()
    {
        var time = new FakeTimeProvider(DateTimeOffset.Parse("2037-03-01T12:00:00Z"));
        var (client, fake) = Make(time);
        fake.Gate = new TaskCompletionSource();
        var search = client.SearchAsync("en", "x", Ct);
        await fake.FirstInFlight.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);
        time.Advance(WikipediaClient.RequestTimeout + TimeSpan.FromSeconds(1));
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => search);
    }

    [Fact]
    public async Task An_answer_that_is_not_the_expected_json_is_unavailable()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json("<html>maintenance</html>");
        await Assert.ThrowsAsync<WikipediaUnavailableException>(() => client.SearchAsync("en", "x", Ct));
    }

    [Fact]
    public async Task At_most_two_requests_are_in_flight_at_once()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SearchBody);
        fake.Gate = new TaskCompletionSource();
        var tasks = Enumerable.Range(0, 5).Select(i => client.SearchAsync("en", $"q{i}", Ct)).ToList();

        await fake.TwoInFlight.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);
        fake.Gate.SetResult();
        await Task.WhenAll(tasks);

        Assert.Equal(5, fake.Requests.Count);
        Assert.Equal(2, fake.MaxInFlight);
    }

    [Fact]
    public async Task Cancelling_a_waiting_call_frees_nothing_it_did_not_take()
    {
        var (client, fake) = Make();
        fake.Answer = _ => Json(SearchBody);
        fake.Gate = new TaskCompletionSource();
        var first = client.SearchAsync("en", "a", Ct);
        var second = client.SearchAsync("en", "b", Ct);
        await fake.TwoInFlight.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(Ct);
        var waiting = client.SearchAsync("en", "c", cts.Token);
        await cts.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);

        fake.Gate.SetResult();
        await Task.WhenAll(first, second);
        fake.Gate = null;
        await client.SearchAsync("en", "d", Ct);
        Assert.Equal(3, fake.Requests.Count);
    }

    private static HttpResponseMessage Json(string body) => Text(body, "application/json");

    private static HttpResponseMessage Text(string body, string type) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, type) };

    private static HttpResponseMessage Status(HttpStatusCode status, int? retryAfter = null, string? location = null)
    {
        var response = new HttpResponseMessage(status);
        if (retryAfter is { } s) response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(s));
        if (location is not null) response.Headers.Location = new Uri(location);
        return response;
    }

    private sealed class UnsizedContent(long length) : HttpContent
    {
        public long Written { get; private set; }

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            var chunk = new byte[64 * 1024];
            for (var left = length; left > 0; left -= chunk.Length) {
                await stream.WriteAsync(chunk.AsMemory(0, (int)Math.Min(chunk.Length, left)));
                Written += Math.Min(chunk.Length, left);
            }
        }

        // Handed out lazily, so a body that is never read to the end is never produced.
        protected override Task<Stream> CreateContentReadStreamAsync() => Task.FromResult<Stream>(new CountingStream(this, length));

        protected override bool TryComputeLength(out long l) { l = 0; return false; }

        private sealed class CountingStream(UnsizedContent owner, long length) : Stream
        {
            private long _left = length;

            public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

            public override int Read(Span<byte> buffer)
            {
                var n = (int)Math.Min(buffer.Length, _left);
                buffer[..n].Clear();
                _left -= n;
                owner.Written += n;
                return n;
            }

            public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) => ValueTask.FromResult(Read(buffer.Span));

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
    }

    private sealed class FakeWikipedia : HttpMessageHandler
    {
        public sealed record Request(Uri Uri, string? UserAgent, string[] Accept);

        private int _inFlight;
        private int _max;

        public System.Collections.Concurrent.ConcurrentQueue<Request> Requests { get; } = new();
        public Func<Uri, HttpResponseMessage> Answer { get; set; } = _ => new HttpResponseMessage(HttpStatusCode.NotFound);

        /// <summary>When set, a request answers only once it completes.</summary>
        public TaskCompletionSource? Gate { get; set; }

        public TaskCompletionSource FirstInFlight { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource TwoInFlight { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int MaxInFlight => Volatile.Read(ref _max);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Enqueue(new Request(request.RequestUri!, request.Headers.UserAgent.ToString(), request.Headers.Accept.Select(a => a.ToString()).ToArray()));
            var gate = Gate;
            if (gate is null) return Answer(request.RequestUri!);

            var now = Interlocked.Increment(ref _inFlight);
            int seen;
            while ((seen = Volatile.Read(ref _max)) < now && Interlocked.CompareExchange(ref _max, now, seen) != seen) { }
            if (now == 1) FirstInFlight.TrySetResult();
            if (now == 2) TwoInFlight.TrySetResult();
            try { await gate.Task.WaitAsync(ct); }
            finally { Interlocked.Decrement(ref _inFlight); }
            return Answer(request.RequestUri!);
        }
    }

    private sealed class StubFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(WikipediaServices.HttpClientName, name);
            return new HttpClient(handler, disposeHandler: false);
        }
    }
}
