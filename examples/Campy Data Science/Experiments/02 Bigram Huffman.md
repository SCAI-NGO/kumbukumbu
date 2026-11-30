---
type: experiment
question: Does a Huffman code over pairs of characters beat one over single characters?
status: done
finding: Bigrams save 12 to 15 % of the bits, but on texts this short their code book costs more than that.
language: any
tags: [experiment, compression]
---
# Bigram Huffman

A Huffman code gives frequent symbols short codes and rare ones long codes. Over single characters, English text needs about 4.5 bits a character instead of 8. Text has more structure than letter counts, though: `th`, `er` and `en` are far more common than their letters alone would make them. So what if the symbols are pairs of characters?

**Hypothesis:** a Huffman code over bigrams (non-overlapping pairs of characters) needs clearly fewer bits per character than one over single characters, but pays for it with a far larger code book.

## Method

The texts are the notes in the folder Corpus, public domain excerpts in English and German. The query [Corpus](/Queries/Corpus.md) lists them, by language if you like: this note's `language` property is handed to it (`any`, `en` or `de`). For each text the block counts the symbols, builds both codes, and counts the bits the text takes in each. The entropy is the bound a code over single characters can't beat.

The code book isn't counted in the bits: a decoder needs it too, and a code over pairs has hundreds of entries where one over characters has a few dozen. That is the price, and the last two columns show it.

```python
import heapq
from collections import Counter
from math import log2
from pathlib import PurePosixPath
import matplotlib.pyplot as plt
import pandas as pd

def code_lengths(counts):
    """The length of each symbol's code in a Huffman code for these counts."""
    if len(counts) == 1:
        return {s: 1 for s in counts}
    heap = [(n, i, {s: 0}) for i, (s, n) in enumerate(counts.items())]
    heapq.heapify(heap)
    tie = len(heap)
    while len(heap) > 1:
        n1, _, a = heapq.heappop(heap)
        n2, _, b = heapq.heappop(heap)
        heapq.heappush(heap, (n1 + n2, tie, {s: d + 1 for s, d in (a | b).items()}))
        tie += 1
    return heap[0][2]

def huffman(symbols):
    """Bits of the whole text, and the size of the code book."""
    counts = Counter(symbols)
    lengths = code_lengths(counts)
    return sum(n * lengths[s] for s, n in counts.items()), len(counts)

def entropy(text):
    counts = Counter(text)
    return -sum(n / len(text) * log2(n / len(text)) for n in counts.values())

corpus = await kumbu.query("../Queries/Corpus.md", language=kumbu.frontmatter["language"])
rows = []
for path in corpus.index:  # a query's rows are indexed by file.path
    text = (await kumbu.note(path)).text
    plain, plain_book = huffman(text)
    pairs, pair_book = huffman([text[i:i + 2] for i in range(0, len(text), 2)])
    rows.append({
        "Text": PurePosixPath(path).stem,
        "Characters": len(text),
        "Entropy": round(entropy(text), 3),
        "Plain": round(plain / len(text), 3),
        "Bigram": round(pairs / len(text), 3),
        "Plain codes": plain_book,
        "Bigram codes": pair_book,
    })
results = pd.DataFrame(rows)

saving = 1 - results.Bigram.sum() / results.Plain.sum()
print(f"{len(results)} texts, {results.Characters.sum():,} characters")
print(f"Bigrams save {saving:.1%} of the bits, with {results['Bigram codes'].mean() / results['Plain codes'].mean():.0f} times the code book.")

ax = results.plot.bar(x="Text", y=["Entropy", "Plain", "Bigram"], figsize=(8, 4), rot=0)
ax.set(title="Bits per character", xlabel="", ylabel="bits", ylim=(0, 6))
ax.legend(ncols=3, loc="upper center")
ax.figure.tight_layout()

results
```

```output
4 texts, 49,436 characters
Bigrams save 13.6% of the bits, with 8 times the code book.
```

| Text | Characters | Entropy | Plain | Bigram | Plain codes | Bigram codes |
| --- | --- | --- | --- | --- | --- | --- |
| Shakespeare - Sonnets | 12509 | 4.511 | 4.542 | 3.912 | 59 | 498 |
| Schiller - Kabale und Liebe | 12919 | 4.63 | 4.657 | 3.981 | 66 | 637 |
| Shelley - Frankenstein | 14204 | 4.326 | 4.358 | 3.838 | 67 | 473 |
| Wells - The Time Machine | 9804 | 4.505 | 4.542 | 3.913 | 63 | 487 |

![Figure 1: Bits per character (y: bits)](02%20Bigram%20Huffman-output-1-1.png)

<!-- end of output -->

## Results

The kept table, with a formula column added in the table editor: **Saving** is `(1 - Bigram / Plain).round(3)`, shown as a percent, and the summary row averages it. In the table editor, **Chart** draws plain and bigram side by side.

<!-- kumbu:table
formats:
  Plain: number:3
  Bigram: number:3
  Saving: percent:1
formulas:
  Saving: "(1 - Bigram / Plain).round(3)"
summaries:
  Saving: Average
chart:
  type: bar
  title: Bits per character
  x: Text
  series:
    Plain: "#2563eb"
    Bigram: "#c2410c"
-->
| Text | Plain | Bigram | Saving |
|---|--:|--:|--:|
| Shakespeare - Sonnets | 4.542 | 3.912 | 0.139 |
| Schiller - Kabale und Liebe | 4.657 | 3.981 | 0.145 |
| Shelley - Frankenstein | 4.358 | 3.838 | 0.119 |
| Wells - The Time Machine | 4.542 | 3.913 | 0.138 |
^results

## Finding

Half confirmed. On the text itself, bigrams save 12 to 15 % of the bits, 13.5 % on average, and they even go below the entropy of single characters (3.8 to 4.0 bits against 4.3 to 4.6), the bound no code over single characters can beat. Pairs carry structure that letter counts don't see.

The code book eats it, though. It grows from about 60 entries to about 500. Counted roughly, at 16 bits for a pair and 5 for its code length (8 and 5 for a character), the larger book costs 9 to 12.5 kbit more, while the bigrams save 6 to 9 kbit on these texts of 10 to 14 thousand characters. So the plain code wins here, and bigrams would pay only from about 15 to 19 thousand characters on, and later than that, as a longer text brings new pairs.

## Try next

- Overlapping bigrams with a code per preceding character (an order-1 model): the same structure, without the odd-even split.
- Count the code book in the bits, and find the text length at which bigrams start to pay.
- A text of your own: drop a note into Corpus, give it a `language`, and run the block again.
