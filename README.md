# DraftLatex

Type maths in plain text and get LaTeX as you go. Write `sqrt(n)`, press space, and it becomes a formula.

![DraftLatex with a short note open](docs/screenshot.png)

It runs in the browser, works offline, and has nothing to install.

## Getting started

Download the zip from the latest release, unzip it, and open `index.html` in Chrome, Edge or Safari.

## How to type

| You type | You get |
| --- | --- |
| `sqrt(n)`, `sqrt[3](x+1)` | square root, cube root |
| `x^(n+1)`, `a_1` | powers and indices |
| `(a+b)/(c+d)` | a fraction |
| `floor(n/2)`, `ceil(x)`, `abs(x)`, `binom(n,k)` | what they say |
| `sum[i=1,n]`, `int[0,1]`, `lim[x->0]` | sums, integrals and limits |
| `cases(x, x>0; -x, x<0)` | a piecewise definition |
| `mat[2,3]` | an empty 2 by 3 matrix to fill in (also `bmat`, `dmat`, `Bmat`) |
| `<=`, `!=`, `->`, `RR`, `alpha` | symbols |

A few more things to know:

- If a formula has spaces in it, put it between dollar signs: `$sum_(i=1)^n i = n(n+1)/2$`. Use `$$ ... $$` to give it its own line.
- Click a formula to edit it in place, or walk into it with the arrow keys. Enter or Esc takes you out.
- If something converts when you didn't want it to, press Cmd+Z (Ctrl+Z on Windows) to get your text back.
- Words such as `in`, `and` and `if` read as words inside a formula: `$x in RR and x > 0$`.
- Text comes in a serif or a sans font. Pick one in the toolbar.
- Words like `sum` or `log` on their own stay as words. Dates, links, file names and things like `and/or` are left alone too.
- Real LaTeX works between dollar signs.

## Your own rules

Press Cmd+/ (Ctrl+/) to open the typing rules. Each rule is a pattern and the LaTeX it turns into, with `#1`, `#2` as blanks. For example, `pow(#1,#2)` can become `{#1}^{#2}`. Less common symbols are in the symbol library, ready to switch on.

## Saving and exporting

Drafts save by themselves in the browser you're using, and they never leave your computer. Clearing the browser's site data deletes them, so export anything you want to keep. Export gives you a `.tex` or `.md` file, and Copy LaTeX puts the whole draft on the clipboard.

## Working on it

There is no build step. `engine.js` turns typed text into LaTeX, and `editor.js` is everything you see. Run the tests with `node --test`.

## Licence

MIT. The bundled libraries keep their own licences: [KaTeX](https://katex.org) and [MathLive](https://mathlive.io) are MIT, and the Source Serif 4 and Inter fonts are under the SIL Open Font License. Copies are in the `vendor` folder.
