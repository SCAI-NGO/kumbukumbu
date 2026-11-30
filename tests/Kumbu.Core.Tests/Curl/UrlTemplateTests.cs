// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Curl;
using Kumbu.Core.Queries;

namespace Kumbu.Core.Tests.Curl;

// The placeholder rules (named sources spec §4): what keeps a parameter's value from changing where a source fetches from.
public class UrlTemplateTests
{
    [Theory]
    [InlineData("https://grafana.example.com/api/ds/query?from={from}&to={to}&panel=heating", "from,to")]
    [InlineData("https://grafana.example.com/api/{panel}/data", "panel")]
    [InlineData("https://grafana.example.com/{a}/{b}?a={a}", "a,b")]
    [InlineData("https://grafana.example.com:8443/api/data", "")]
    public void Takes_placeholders_as_a_whole_query_value_or_a_whole_path_segment(string url, string names)
    {
        var template = UrlTemplate.Parse(url);

        Assert.Empty(template.Problems);
        Assert.Equal(names, string.Join(",", template.Names));
    }

    [Theory]
    [InlineData("{scheme}://grafana.example.com/api")]
    [InlineData("https://{host}/api")]
    [InlineData("https://grafana.{zone}.com/api")]
    [InlineData("https://grafana.example.com:{port}/api")]
    [InlineData("https://{user}@grafana.example.com/api")]
    [InlineData("https://grafana.example.com/api?{key}=1")]
    [InlineData("https://grafana.example.com/api?k{key}=1")]
    [InlineData("https://grafana.example.com/x{a}")]
    [InlineData("https://grafana.example.com/{a}x/data")]
    [InlineData("https://grafana.example.com/api?a=b{c}")]
    [InlineData("https://grafana.example.com/api?a={b}{c}")]
    [InlineData("https://grafana.example.com/api?{a}")]
    [InlineData("https://grafana.example.com/api#{a}")]
    [InlineData("https://grafana.example.com/api?k=x={a}")]
    [InlineData("https://grafana.example.com/api?a=1&{k}=v")]
    public void Refuses_a_placeholder_anywhere_else(string url)
    {
        Assert.NotEmpty(UrlTemplate.Parse(url).Problems);
    }

    [Theory]
    [InlineData("http://grafana.example.com/api")]
    [InlineData("ftp://grafana.example.com/api")]
    [InlineData("https://ann:secret@grafana.example.com/api")]
    [InlineData("https://ann@grafana.example.com/api")]
    [InlineData("/api/data")]
    [InlineData("grafana.example.com/api")]
    [InlineData("https://grafana.example.com/api?a={a")]
    [InlineData("https://grafana.example.com/api?a=}")]
    [InlineData("https://grafana.example.com/{}")]
    [InlineData("https://grafana.example.com/{1a}")]
    public void Refuses_what_is_no_https_url_without_user_info_or_a_broken_placeholder(string url)
    {
        Assert.NotEmpty(UrlTemplate.Parse(url).Problems);
    }

    [Theory]
    [InlineData("https://grafana.example.com/api/{a}/../data")]
    [InlineData("https://grafana.example.com/./api/{a}")]
    [InlineData("https://grafana.example.com/api/%2e%2E/{a}")]
    [InlineData("https://grafana.example.com/api/..")]
    public void Refuses_a_dot_segment_in_the_path(string url)
    {
        Assert.Contains(UrlTemplate.Parse(url).Problems, p => p.Contains(". or .."));
    }

    [Theory]
    [InlineData("/api/{a}")]
    [InlineData("grafana.example.com/{a}")]
    public void A_url_without_a_scheme_is_no_absolute_url_not_a_placeholder_in_the_scheme(string url)
    {
        Assert.Equal([$"'{url}' is no absolute https URL."], UrlTemplate.Parse(url).Problems);
    }

    [Fact]
    public void Binds_a_hostile_value_as_one_encoded_query_value()
    {
        var uri = UrlTemplate.Parse("https://grafana.example.com/api/ds/query?from={from}&to={to}")
            .Bind(new Dictionary<string, string> { ["from"] = "a/b?c#d@e%2F", ["to"] = "now" });

        Assert.Equal("https://grafana.example.com/api/ds/query?from=a%2Fb%3Fc%23d%40e%252F&to=now", uri.AbsoluteUri);
        Assert.Equal("?from=a%2Fb%3Fc%23d%40e%252F&to=now", uri.Query);
        Assert.Equal("", uri.Fragment);
    }

    [Theory]
    [InlineData("a/b?c#d@e%2F")]
    [InlineData("../../admin")]
    [InlineData("x/../../y")]
    [InlineData("@evil.example.org")]
    [InlineData(":80@evil.example.org/")]
    [InlineData("\\evil.example.org")]
    [InlineData("%2e%2e")]
    [InlineData("%2F%2F")]
    [InlineData("a\r\nHost: evil.example.org")]
    [InlineData("?#")]
    [InlineData("ä/ß")]
    public void A_hostile_query_value_changes_neither_scheme_host_port_nor_the_path(string value)
    {
        var template = UrlTemplate.Parse("https://grafana.example.com:8443/api/{panel}/data?from={from}");

        var uri = template.Bind(new Dictionary<string, string> { ["panel"] = "p", ["from"] = value });

        Assert.Equal("https", uri.Scheme);
        Assert.Equal("grafana.example.com", uri.Host);
        Assert.Equal(8443, uri.Port);
        Assert.Equal("", uri.UserInfo);
        Assert.Equal("", uri.Fragment);
        Assert.Equal(["/", "api/", "p/", "data"], uri.Segments);
        Assert.Equal("?from=" + Uri.EscapeDataString(value), uri.Query);
    }

    [Theory]
    [InlineData("@evil.example.org")]
    [InlineData(":80@evil.example.org")]
    [InlineData("a\r\nHost: evil.example.org")]
    [InlineData("?#")]
    [InlineData("a;b")]
    [InlineData("äß")]
    public void A_hostile_segment_value_stays_one_segment(string value)
    {
        var uri = UrlTemplate.Parse("https://grafana.example.com:8443/api/{panel}/data")
            .Bind(new Dictionary<string, string> { ["panel"] = value });

        Assert.Equal("grafana.example.com", uri.Host);
        Assert.Equal(["/", "api/", Uri.EscapeDataString(value) + "/", "data"], uri.Segments);
    }

    [Theory]
    [InlineData(".")]
    [InlineData("..")]
    [InlineData("")]
    [InlineData("../../admin")]
    [InlineData("x/../../y")]
    [InlineData("a/b")]
    [InlineData("\\evil.example.org")]
    [InlineData("group%2Fproject")]
    [InlineData("..%5cadmin")]
    [InlineData("%2e%2e")]
    [InlineData(".%2E")]
    [InlineData("..;x")]
    [InlineData("..%3bx")]
    [InlineData(".%3B")]
    [InlineData("%2E%2E%3Bx")]
    public void A_path_segment_is_never_empty_a_dot_segment_or_more_than_one_segment(string value)
    {
        var template = UrlTemplate.Parse("https://grafana.example.com/api/{panel}/data");

        var e = Assert.Throws<QueryError>(() => template.Bind(new Dictionary<string, string> { ["panel"] = value }));

        Assert.Equal("param-value", e.Code);
        Assert.Equal("panel", e.Param);
    }

    [Fact]
    public void An_empty_or_dotted_query_value_is_just_a_value()
    {
        var uri = UrlTemplate.Parse("https://grafana.example.com/api?a={a}&b={b}")
            .Bind(new Dictionary<string, string> { ["a"] = "", ["b"] = ".." });

        Assert.Equal("https://grafana.example.com/api?a=&b=..", uri.AbsoluteUri);
    }

    [Fact]
    public void A_template_with_problems_is_never_bound()
    {
        var template = UrlTemplate.Parse("https://{host}/api");

        Assert.Throws<InvalidOperationException>(() => template.Bind(new Dictionary<string, string> { ["host"] = "grafana.example.com" }));
    }
}
