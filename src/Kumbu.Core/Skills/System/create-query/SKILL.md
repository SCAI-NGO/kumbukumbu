---
name: create-query
description: Write a named query for the user, a note that lists notes by their properties (Obsidian Bases with parameters), and run it. Use when the user wants a list, table or overview of notes by what their frontmatter says ("all birthdays in November", "open tasks of a project"), or a query kept for next time.
---
# Create a query

1. Find out what the notes say: sh `query properties <folder>` lists each property with its type and how many notes have it. Read two or three of the notes with cat. A query is only as good as its properties: if the notes lack one, say so and ask before adding it. A type declared in `.obsidian/types.json` (shown as `(declared)`) converts the values that fit it cleanly in a run: a quoted `"4.50"` declared a number is 4.5, `"false"` declared a checkbox is false, a single value declared a list (and `tags`, `aliases`, `cssclasses` everywhere) a list of one. A value that doesn't fit (`"4,50"`, `high`) keeps its own. If the user wants a property typed, `query properties set <property> <type> <path>` declares it, as Obsidian does; only on their word, as it changes how every query of the vault reads it, and only where they may maintain the vault (a refusal says so: pass it on).
2. Look for a query that already does it: sh `query ls`. Change or extend that one rather than writing a second.
3. Choose what the caller gives: a value that changes from call to call is a parameter (a month, a status, a project); the rest stays in the query. Each parameter has a type (text, multitext, number, checkbox, date, datetime) and is either required or has a default; `options` holds it to a few values, and `min` and `max` hold a number to a range (both included).
4. Write the query note with the write tool, in a Queries folder of the vault unless the user keeps queries elsewhere:

   ````markdown
   ---
   type: query
   params:
     month:
       type: number
       required: true
       description: The month, 1 to 12.
   ---
   # Birthdays

   The people in People/ whose birthday is in a month, earliest day first.

   ```base
   filters:
     and:
       - file.inFolder("People")
       - birthday.month == this.month
   views:
     - type: table
       name: By day
       order: [file.basename, birthday]
       sort:
         - property: birthday
           direction: ASC
   ```
   ````

   - The prose says what the query gives and when to use it: `query inspect` shows it to whoever calls the query, so write it for them.
   - The base block is Obsidian's Bases and nothing else, so the note renders in Obsidian too: a parameter is read as `this.<name>`, never with another syntax.
   - Every view needs a `name`: one without makes the whole base an error, and Obsidian shows nothing. A sort key takes `direction: ASC` or `direction: DESC`, in any case; without one it sorts ascending.
   - A base runs over every file of the vault, as in Obsidian: attachments, `.base` files, the query itself and the archive too. Filter `file.ext == "md"` to keep Markdown files only, and `!file.inFolder("_archive")` to leave out the archive.
   - sh `help query` lists the functions, methods and fields; they are Obsidian's. A date has fields (`birthday.month`) and the methods `format("D MMMM YYYY")`, `time()` and `relative()`. A text is quoted ("People"). Compare with `==`: a single `=` is a syntax error. `a || b` is `a` when `a` counts as true (not null, false, 0 or the empty text), else `b`, so `nick || "none"` is a fallback; `a && b` is `a` when `a` counts as false, else `b`, as in JavaScript (Obsidian gives true or false for both). Text has no `upper()` and no `matches()`: a regular expression matches through its own method, `/^ann/i.matches(name)`. In `filter`, `map` and `reduce`, `value` is the item, `index` its place and `acc` (reduce) what came so far: `tags.filter(value.startsWith("#project"))`, `nums.reduce(acc + value, 0)`.
   - To find notes by what they are about, rank by meaning: beside `params:`, `meaning:` names the property (one the vault searches by meaning: `summary` or `description` unless its owner changed the list; `query check` says if it isn't), the text to compare it with (a `text` parameter's name, or a text of its own in quotes), optionally `min` (a cosine from -1 to 1; closer notes only) and `as` (the score's name, `closeness` when left out). Each note gets its score as that property, null without a summary: sort by it (`- property: closeness` with `direction: DESC`) and show it in `order`. Choose an `as` no note in the folder uses; `query check` warns if one does. The text goes to the vault's embedding provider, as a search does, and the query fails with `meaning-unavailable` when the provider can't be reached, and with `meaning-offline` in the offline copy.
   - Only notes with a text in that property can be ranked. If the user asks you to write or update summaries, write a missing one, but a summary a person wrote is theirs (`blame`, or the note's history, says who wrote it): suggest your new text to the user rather than overwriting it.
5. Run sh `query check <note>` and fix every error and every warning it names; the position counts in the expression it quotes. An error (syntax, or a limit: too-deep for nesting, too-large for more work or larger values than a run may take) stops the query; narrow the filters or simplify the expression. A warning (a function, method or formula that doesn't exist, a sort direction other than ASC or DESC, formulas that use each other in a circle) doesn't, as in Obsidian: the query runs with an error value in each cell it touches. A warning `type-mismatch` names a declared property the query uses whose values don't fit its type, with how many notes have one and the first 20 of them with their values: those values keep their own, so a filter on the type misses them; tell the user, and change the frontmatter only if they ask. A sort direction other than ASC or DESC sorts ascending. A warning `unknown-summary` names a view's summary of a column it doesn't show, or a summary that is neither a built-in (Average, Sum, Median, Stddev, Min, Max, Range, Checked, Unchecked, Empty, Filled, Unique) nor one of the base's own `summaries:`. A warning `regex` names a regular expression that is null everywhere: a flag other than g, i, m, s and u, a pattern that doesn't compile, or one beyond the part of RE2 that Kumbu² runs alike on the server and offline (Obsidian runs more). Not accepted: lookaround, backreferences, named groups, `\p{…}`, and `[\s\S]` or any class with `\S`, `\D` or `\W` (for any character write `.` with the s flag). A lone `{`, `}` or `]` must be escaped (`\{`, `\}`, `\]`). At most 64 positions may be written out, a count multiplying its body (`\d{4}` is 4, `.{0,500}` too many). Write it within that, or shorter: a few alternatives, or a test with `contains()` instead.
6. Run sh `query execute <note> --param name=value` with a value the user cares about, and look at the rows: are the right notes there, in the right order? Before the table, a line such as `2 errors in formula.age: Invalid operator between String and Number` counts the cells of a column that hold an error, with the first message; the cells show `error: …`. A calculation between types that don't fit, a field or method a value hasn't, or `number()` of a text that isn't one gives such an error, and a filter that gives one drops the row. Fix what the line names: correct the expression, or filter out the notes it can't handle. Show the user the result and the note's link.

Without write on that vault (the write tool refuses), don't look for another way: give the user the note's path and content, and they add it in Kumbu².
