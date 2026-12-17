# Settings window tidy-up — design

Date: 2026-12-17. Status: decided by the maintainer (variant A of the design round, "absolutely A"), built in 1.1.0.

## 1. Problem

With 1.1.0 the settings window had grown to thirteen entries in one flat list: Appearance, Editor, Vaults, This device,
Access, Skills, Calendar, Wikipedia, External, Account, Admin, About, Imprint & privacy. Three things made it hard to
read:

- Entries of very different weight sat side by side: Editor is a single switch, Imprint & privacy a text the operator
  provides, External five tabs.
- Things of one kind were apart: Wikipedia was an entry of its own, Zotero a tab under External.
- External mixed two kinds of thing: services that do work for the person (a language model, semantic search, voice)
  and sources that knowledge comes in from (Wikipedia, Zotero, the sites agents may fetch from). "External" told a
  normal user little about either.

## 2. Structure

Ten entries in four groups, each group under a small heading (the headings are labels, not entries):

| Group | Entry | Tabs |
|---|---|---|
| Personal | General | Appearance · Calendar · Editor |
| | Vaults | — |
| | This device | Overview · Offline · Attachments · Devices · Danger |
| | Account | Sign-in · Keys · Privacy · Data |
| Agents | Access | API keys · Apps · WebDAV |
| | Skills | Installed · Try · Shared · Marketplaces |
| Outside Kumbu² | Services | AI actions · Semantic search · Voice |
| | Data sources | Wikipedia · Zotero · Web fetching |
| Server | Admin (admins only) | Users · Invitations · Access requests · External providers · Server |
| | About | About · Imprint & privacy |

Reasons:

- **Groups with headings** make ten entries scannable at a glance, and say what each part of the window is about. The
  headings are no new concept: nothing is called a "group" anywhere else, and no setting lives on a heading.
- **General** gathers the person's own preferences: how Kumbu² looks, her calendar (time zone, week), and the editor's
  one switch. Calendar and Editor were too small for an entry of their own.
- **Services** holds what works for her, in the order of Admin › External providers (AI actions, Semantic search,
  Voice), so a person and her admin see the same words in the same order. The tab once called "LLM" is "AI actions",
  as on the admin page.
- **Data sources** holds where knowledge comes in from: Wikipedia and Zotero together at last, and Web fetching. Drives
  (WebDAV, Nextcloud) are vaults of their own, added from the vault switcher; a line under the tabs says so where the
  admin allows drives, since a person looking for Nextcloud looks here.
- **About** takes Imprint & privacy as its second tab, where the server shows them (ADR 0092).
- Sub-levels stay horizontal tabs (`RouteTabs`), as everywhere in the settings; no tabs inside tabs.
- Services and Data sources show only where the server offers one of their tabs, as External did; each tab only
  where the server offers it. A group heading goes with the first entry of the group that is shown.

## 3. Old addresses

Every old address goes to its new place, its query and anchor along, so bookmarks, the server's sentences in older
clients and agents' links keep working:

| Old | New |
|---|---|
| `/settings/appearance`, `/settings/editor`, `/settings/calendar` | `/settings/general/{appearance,editor,calendar}` |
| `/settings/external/llm` | `/settings/services/ai-actions` |
| `/settings/external/semantic-search`, `/settings/external/voice` | `/settings/services/…` |
| `/settings/external/web-fetching`, `/settings/external/zotero` | `/settings/data-sources/…` |
| `/settings/external` | `/settings/services` |
| `/settings/wikipedia` | `/settings/data-sources/wikipedia` |
| `/settings/legal` | `/settings/about/legal` |
| `/settings/about` | `/settings/about/kumbu` |

The sentences that name a place in the settings ("Settings › External › LLM", the agents' "Settings › Zotero", which
never existed) name the new one, in every language and on the server.

## 4. Not in this change

- A Drives tab under Data sources (listing and adding drives there): with WebDAV writing in 1.2.0, if people look for
  drives there.
- Palette rows for AI actions, Voice, Wikipedia and Zotero.
