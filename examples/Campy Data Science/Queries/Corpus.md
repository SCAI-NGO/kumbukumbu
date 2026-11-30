---
type: query
params:
  language:
    type: text
    options: [any, en, de]
    default: any
    description: The texts in one language (en, de), or in any.
---
# Corpus

The texts in Corpus, oldest first, with their author, year and language. The experiment [Bigram Huffman](/Experiments/02%20Bigram%20Huffman.md) runs it from Python.

```base
filters:
  and:
    - file.inFolder("Corpus")
    - file.ext == "md"
    - this.language == "any" || language == this.language
views:
  - type: table
    name: Texts
    order: [file.basename, author, year, language, form]
    sort:
      - property: year
        direction: ASC
```
