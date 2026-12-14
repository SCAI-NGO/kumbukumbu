// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Voice;

/// <summary>
/// What reading aloud and dictation cost, and where it is counted (the providers admin design §6). A key the page didn't
/// resolve (the locked path) is counted by <see cref="VoiceUsage"/> exactly as in 1.0.x; a person's own key on the page is
/// never counted; a server key on the page goes through <see cref="ProviderUsage"/>: reading in characters, dictation in
/// seconds charged whole when the session starts.
/// </summary>
public sealed class VoiceMeter(VoiceUsage legacy, ProviderUsage usage, IOptions<KumbuOptions> options)
{
    private const long MinSessionSeconds = 10;

    private static bool Charged(VoiceKey key) => key.Page && !key.Own;

    public async Task CheckReadAsync(User user, VoiceKey key, CancellationToken ct)
    {
        if (!key.Page) await legacy.CheckCharactersAsync(user.Id, ct);
        else if (Charged(key)) await Spent(Capabilities.Read, key, () => usage.CheckAsync(user, Capabilities.Read, ct));
    }

    public async Task AddReadAsync(User user, VoiceKey key, long characters, CancellationToken ct)
    {
        if (!key.Page) await legacy.AddCharactersAsync(user.Id, characters, ct);
        else if (Charged(key)) await usage.AddAsync(user.Id, Capabilities.Read, characters, ct);
    }

    /// <summary>The seconds a new dictation session gets. With or without a limit a server key's session is the same
    /// (<see cref="VoiceUsage.QuotaSessionSeconds"/>, or <c>KUMBU_VOICE_MAX_DICTATION_SECONDS</c> where that is shorter;
    /// charged), so the count means the same either way.</summary>
    public async Task<int> GrantDictationAsync(User user, VoiceKey key, CancellationToken ct)
    {
        if (!key.Page) return await legacy.GrantSecondsAsync(user.Id, ct);
        if (!Charged(key)) return options.Value.Voice.MaxDictationSeconds;
        return (int)await Spent(Capabilities.Dictate, key, () => usage.GrantAsync(user, Capabilities.Dictate, Math.Min(VoiceUsage.QuotaSessionSeconds, options.Value.Voice.MaxDictationSeconds), MinSessionSeconds, ct));
    }

    private async Task Spent(string capability, VoiceKey key, Func<Task> call) => await Spent(capability, key, async () => { await call(); return 0; });

    private async Task<T> Spent<T>(string capability, VoiceKey key, Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (ProviderBudgetSpentException e)
        {
            var what = capability == Capabilities.Read ? "reading-aloud" : "dictation";
            var until = e.Renews.ToString("d MMMM", CultureInfo.InvariantCulture);
            var sentence = e.Everyone
                ? $"The {what} budget for everyone on this server is used up until {until}."
                : $"Your {what} budget on this server is used up until {until}.";
            throw new VoiceQuotaSpentException(key.OwnAllowed ? sentence + " You can add your own key in Settings › External." : sentence);
        }
    }
}
