// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Zotero;

namespace Kumbu.Core.Tests.Zotero;

/// <summary>The preprint "Attention Is All You Need" with its children as Zotero's API answered for a test library on
/// 2026-12-13 (<c>Fixtures/</c>, redacted), and small items to vary it.</summary>
internal static class ZoteroWorld
{
    public const string Address = "https://www.zotero.org/test-user/items/WQVG5X4X";

    private static string Fixture(string name) => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Zotero", "Fixtures", name));

    private static Dictionary<string, JsonElement> DataOf(JsonElement element) =>
        element.GetProperty("data").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone());

    public static ZoteroItem Preprint()
    {
        using var item = JsonDocument.Parse(Fixture("item.json"));
        var children = new List<ZoteroChild>();
        foreach (var file in new[] { "children.json", "annotations.json" })
        {
            using var list = JsonDocument.Parse(Fixture(file));
            foreach (var child in list.RootElement.EnumerateArray())
            {
                var data = DataOf(child);
                children.Add(new ZoteroChild(data["key"].GetString()!, data["itemType"].GetString()!, data.TryGetValue("parentItem", out var up) ? up.GetString() : null, data));
            }
        }

        return new ZoteroItem("users/1234567", "WQVG5X4X", 17, DataOf(item.RootElement), children);
    }

    public static ZoteroItem Item(string title, string itemType = "journalArticle", object? extra = null, params ZoteroChild[] children)
    {
        var data = new Dictionary<string, object?> { ["key"] = "ABCD2345", ["itemType"] = itemType, ["title"] = title };
        foreach (var p in extra?.GetType().GetProperties() ?? []) data[p.Name] = p.GetValue(extra);
        return new ZoteroItem("users/1234567", "ABCD2345", 3, Elements(data), children);
    }

    public static ZoteroChild Child(string key, string itemType, string? parent, object data)
    {
        var map = data.GetType().GetProperties().ToDictionary(p => p.Name, p => p.GetValue(data));
        return new ZoteroChild(key, itemType, parent, Elements(map));
    }

    public static ZoteroBlock Block(string heading, IEnumerable<ZoteroChild> annotations, IEnumerable<ZoteroChild> notes, params string[] privateKeys) =>
        new("users/1234567", "WQVG5X4X", heading, "Anna", 17, [.. annotations], [.. notes], privateKeys, false);

    public static ZoteroSource Source(ZoteroItem item, IReadOnlyList<string>? collections = null, string? pdfPath = null, string? pdfLine = null) =>
        new(ZoteroWork.Identity(item), 0, [Block("Anna", item.Children.Where(c => c.ItemType == "annotation"), item.Children.Where(c => c.ItemType == "note"))],
            item, pdfPath, pdfLine, collections, Address);

    public static IReadOnlyDictionary<string, JsonElement> Elements(IReadOnlyDictionary<string, object?> map) =>
        map.ToDictionary(p => p.Key, p => JsonSerializer.SerializeToElement(p.Value));
}
