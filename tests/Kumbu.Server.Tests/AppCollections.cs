// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using Xunit.v3;

[assembly: CollectionBehavior(typeof(Kumbu.Server.Tests.AppCollections))]

namespace Kumbu.Server.Tests;

/// <summary>
/// Spreads the classes of the "app" collection over <see cref="Parts"/> collections, each with an app (and a
/// database) of its own, which xUnit runs side by side. With one shared app they ran one after another, and the
/// runner sat idle most of the time, waiting on MongoDB: the api shard took 14 minutes at a fifth of its CPU.
/// A class keeps its part from run to run, chosen by its name.
/// </summary>
public sealed class AppCollections(IXunitTestAssembly testAssembly) : IXunitTestCollectionFactory
{
    public const int Parts = 4;

    private readonly CollectionPerClassTestCollectionFactory _perClass = new(testAssembly);

    private readonly ConcurrentDictionary<int, IXunitTestCollection> _parts = new();

    public string DisplayName => $"app split in {Parts}, else collection-per-class";

    public IXunitTestCollection Get(Type testClass)
    {
        var collection = _perClass.Get(testClass);
        if (collection.CollectionDefinition != typeof(AppCollection))
        {
            return collection;
        }

        // Not string.GetHashCode, which differs between processes, and discovery and execution may be two of them.
        var hash = 0u;
        foreach (var c in testClass.FullName!)
        {
            hash = (hash ^ c) * 16777619;
        }

        return _parts.GetOrAdd((int)(hash % Parts), part =>
            new XunitTestCollection(testAssembly, typeof(AppCollection), disableParallelization: false, displayName: $"app {part + 1} of {Parts}"));
    }
}
