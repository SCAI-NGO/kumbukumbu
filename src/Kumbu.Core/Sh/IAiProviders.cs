// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Sh;

/// <summary>
/// What one capability (embeddings, read, dictate, llm) is for the caller's person (providers admin design §9):
/// <paramref name="LockedBy"/> names what the environment set it up with, else <paramref name="ServerNames"/> are the
/// connections whose server key serves them, with <paramref name="Used"/> of <paramref name="Allowed"/> (null: no limit)
/// <paramref name="Unit"/> this month and, for llm, the price group their keys reach (<paramref name="MaxGroup"/>);
/// <paramref name="OwnKeyTypes"/> are the providers they may add a key of their own for. No key, nor any part of one, is here.
/// </summary>
public sealed record CapabilityLine(
    string Capability, string? LockedBy, IReadOnlyList<string> ServerNames, long? Used, long? Allowed, string Unit, string? MaxGroup,
    IReadOnlyList<string> OwnKeyTypes);

/// <summary>The providers of the caller's server for <c>sh ai providers</c>; a shell without a server has none (<see cref="NoAiProviders"/>).</summary>
public interface IAiProviders
{
    /// <summary>One line per capability, in the order embeddings, read, dictate, llm.</summary>
    Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct);
}

/// <summary>No providers: nothing is offered.</summary>
public sealed class NoAiProviders : IAiProviders
{
    public static readonly NoAiProviders Instance = new();

    public Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<CapabilityLine>>([]);
}
