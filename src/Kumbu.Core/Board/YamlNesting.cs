// SPDX-License-Identifier: AGPL-3.0-or-later
using YamlDotNet.Core;
using YamlDotNet.Core.Events;

namespace Kumbu.Core.Board;

/// <summary>YamlDotNet builds its tree (<c>YamlStream.Load</c>) and its objects (the Deserializer) by recursion, a few
/// frames of the stack per level of nesting, before any of our budgets looks at the depth: some thousand levels, a few
/// kilobytes of brackets, overflow the stack, which .NET cannot catch, and the process ends. Its parser is a loop, so the
/// events are read first and deeper text is refused before any load.</summary>
internal static class YamlNesting
{
    /// <summary>Whether a collection lies deeper than <paramref name="maxDepth"/> below the top one, counted as the
    /// budgets count (the top map is level 0); text that doesn't parse is left to the load, which says why.</summary>
    public static bool TooDeep(string yaml, int maxDepth)
    {
        var parser = new Parser(new StringReader(yaml));
        var depth = 0;
        try
        {
            while (parser.MoveNext())
            {
                if (parser.Current is MappingStart or SequenceStart && ++depth > maxDepth + 1) return true;
                if (parser.Current is MappingEnd or SequenceEnd) depth--;
            }
        }
        catch (Exception e) when (e is YamlException or InvalidOperationException)
        {
            // The scanner throws the latter on some broken text (an unclosed flow before a key), which the loads turn into a YamlException.
        }

        return false;
    }
}
