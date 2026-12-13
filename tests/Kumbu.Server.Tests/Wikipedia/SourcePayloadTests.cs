// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Tests.Wikipedia;

public sealed class SourcePayloadTests
{
    private static NoteSource Source(IReadOnlyDictionary<string, SourceImage>? images) => new(
        "wikipedia", "Q1", new Dictionary<string, SourceLanguage> { ["en"] = new("Universe", 1, new DateTime(2037, 1, 1, 0, 0, 0, DateTimeKind.Utc)) },
        "en", new Dictionary<string, string> { ["en"] = "Text" }, images);

    [Fact]
    public void Stored_images_survive_sealing()
    {
        var images = new Dictionary<string, SourceImage> { ["A.jpg"] = new("A.jpg", "ab12", "Someone", "CC BY 4.0") };

        var back = JsonSerializer.Deserialize<SourcePayload>(JsonSerializer.Serialize(SourcePayload.From(Source(images))))!.ToSource();

        Assert.Equal(images["A.jpg"], Assert.Single(back.Images!).Value);
    }

    [Fact]
    public void A_payload_from_before_images_reads_without_them()
    {
        var json = JsonSerializer.Serialize(SourcePayload.From(Source(null)));

        Assert.DoesNotContain("images", json);
        Assert.Null(JsonSerializer.Deserialize<SourcePayload>(json)!.ToSource().Images);
    }
}
