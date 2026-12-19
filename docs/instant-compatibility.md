# What Instant can display

Instant is a continuous local HTML view, not a second LaTeX compiler.
A note that Instant cannot display a command does not mean LaTeX rejected it.
Use **Compile PDF** for full package behavior and actual pages.

| Source pattern | In Instant |
| --- | --- |
| Common KaTeX math, AMS symbols, align/gather and alignat | Supported notation and equation layout; explicit tags work, but package counter programming is not reproduced. |
| Standard mathtools notation such as `\coloneqq` | Shown using the bundled math renderer. Mathtools package code and `\DeclarePairedDelimiter` are not run. |
| Booktabs `\toprule`, `\midrule`, `\bottomrule`, `\cmidrule`, `\addlinespace` | Rule spans and extra row spacing; sizing follows the continuous view, not exact TeX dimensions. |
| Enumitem `start=3`, a label like `(\alph*)`, compact spacing and explicit `\item[Note.]` markers | Numbered lists and their simple markers. Unhandled options such as resume/counter scripting do not run. |
| A literal unconditional `\usepackage{physics}` with no options | Basic `\abs{x}`, `\norm{v}`, `\dv{f}{x}`, `\pdv{g}{y}`. Stars, higher-order and mixed derivatives, and ambiguous `\qty` are deliberately not emulated. See the [package manual](https://mirrors.ctan.org/macros/latex/contrib/physics/physics.pdf). |
| Simple top-level preamble `\newcommand` and `\DeclareMathOperator` | Literal text and conventional math helpers with zero to three required braced arguments. Declared operators may use the starred form. |
| Ordinary inline `\makebox{…}` or `\makebox[3em][l]{…}` | Inline box, optionally with a fixed width in a simple length unit and left, center or right alignment. No picture coordinates or dimension expressions. |
| Inline `\raisebox{.4ex}{…}` | A small fixed signed baseline shift in em, ex, pt or bp. Computed or larger shifts and explicit height/depth show the current text on its regular baseline with a preview-only note. |
| Inline `\framebox[3em][l]{…}` | Its current text is shown without the frame, with a preview-only note. |

Instant does not execute the preamble, package code, conditional or dynamic
definitions, arbitrary commands, files, shell escapes, or project imports.
It declines optional arguments in preamble macros, cycles, unsupported commands and expansions
that exceed its limits. A skipped preamble declaration and its later use
may be marked separately at their own source locations.
Unknown inline commands are shown as source in the current paragraph. A
completed PDF build is the only authority for compiler errors.

`tests/fixtures/instant-compat.tex` exercises the documented patterns other
than physics in the live renderer and can be compiled with Tectonic if its
TeX bundle and font resources are available. The physics subset has separate
renderer tests and does not require the physics package for Instant.
