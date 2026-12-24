// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Board;
using Kumbu.Core.Queries;

namespace Kumbu.Core.Tests.Board;

// YAML nested some thousand levels deep overflowed the stack inside YamlDotNet's loaders, which ends the process.
// Each case runs on a thread of 256 KB, where the loaders died at a few hundred levels: a regression ends the test
// run rather than failing one test, which is as loud.
public class YamlNestingTests
{
    public static TheoryData<string> Shapes => new()
    {
        "a: " + new string('[', 20_000) + new string(']', 20_000),
        "a: " + new string('[', 20_000),
        "a: " + new string('{', 20_000),
        "a: " + string.Concat(Enumerable.Repeat("{a: ", 20_000)) + "1" + new string('}', 20_000),
        "a:\n " + string.Concat(Enumerable.Repeat("- ", 20_000)) + "x",
    };

    [Theory]
    [MemberData(nameof(Shapes))]
    public void Properties_refuse_deep_nesting_before_loading(string yaml)
    {
        var problem = OnSmallStack(() => Properties.Read($"---\n{yaml}\n---\nbody\n").Problem);

        Assert.Equal(Frontmatter.TooLargeProblem, problem);
    }

    [Theory]
    [MemberData(nameof(Shapes))]
    public void Frontmatter_refuses_deep_nesting_before_loading(string yaml)
    {
        var problem = OnSmallStack(() => Frontmatter.Read($"---\n{yaml}\n---\nbody\n").Problem);

        Assert.Equal(Frontmatter.TooLargeProblem, problem);
    }

    [Theory]
    [MemberData(nameof(Shapes))]
    public void A_base_refuses_deep_nesting_before_loading(string yaml)
    {
        var error = OnSmallStack(() =>
        {
            try { Base.Parse(yaml); return null; }
            catch (QueryError e) { return e; }
        });

        Assert.Equal("base", error?.Code);
        Assert.Contains("nested too deeply", error!.Message);
    }

    [Fact]
    public void Nesting_up_to_the_budgets_depth_still_reads()
    {
        var yaml = "a: " + new string('[', Frontmatter.MaxDepth) + new string(']', Frontmatter.MaxDepth);

        Assert.Null(Properties.Read($"---\n{yaml}\n---\n").Problem);
        Assert.Null(Frontmatter.Read($"---\n{yaml}\n---\n").Problem);
        Base.Parse(yaml);
    }

    [Fact]
    public void One_level_more_is_refused_as_before()
    {
        var yaml = "a: " + new string('[', Frontmatter.MaxDepth + 1) + new string(']', Frontmatter.MaxDepth + 1);

        Assert.Equal(Frontmatter.TooLargeProblem, Properties.Read($"---\n{yaml}\n---\n").Problem);
        Assert.Equal(Frontmatter.TooLargeProblem, Frontmatter.Read($"---\n{yaml}\n---\n").Problem);
    }

    // A list that holds itself, as a map's key: YamlDotNet before 18.1.2 hashed it without end (GHSA-r5w3-c3gf-w53h).
    [Fact]
    public void A_key_that_holds_itself_doesnt_end_the_process()
    {
        const string yaml = "? &a [*a]\n: b";

        OnSmallStack(() => Properties.Read($"---\n{yaml}\n---\nbody\n"));
        OnSmallStack(() => Frontmatter.Read($"---\n{yaml}\n---\nbody\n"));
        OnSmallStack(() =>
        {
            try { Base.Parse(yaml); } catch (QueryError) { }
            return true;
        });
    }

    private static T OnSmallStack<T>(Func<T> read)
    {
        T result = default!;
        Exception? thrown = null;
        var thread = new Thread(() =>
        {
            try { result = read(); }
            catch (Exception e) { thrown = e; }
        }, 256 * 1024);
        thread.Start();
        thread.Join();
        if (thrown is not null) throw thrown;
        return result;
    }
}
