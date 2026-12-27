# Changelog

Each completed change set gets one numbered, dated section here before it lands on `main`. There is no `Unreleased` section. The rule for choosing the number is in `AGENTS.md` under "Versions".

Versions 0.1.0 to 0.8.0 were numbered when this file was started, one for each change set that had landed; until then every file said 0.1.0.

## 0.22.0 - 2026-12-27

You can search the PDF and rename a label in every file, and your text stays safe when something goes wrong.

- **Search the PDF** with the magnifier at the top of its panel, or Ctrl+F once you have clicked in it. Every place is marked and counted; Enter goes to the next one. It finds a word that is cut in two at the end of a line, and quotes and dashes as you type them.
- **F2 renames a label, citation key or command in every file of the document**, not only the one on screen. It is done everywhere or nowhere, and when files that are not open change, History keeps the project from before. If the old name is still used somewhere texlab does not look, such as in `\nameref`, Emquad says where.
- If the window cannot be drawn because of a fault in Emquad, it no longer goes blank. It says so, saves your text, and opens the project again.
- What you type during a long compile is saved after half a minute, even if the compile never ends. Before, nothing was saved by itself until it did. If the compiler holds a file so that it cannot be saved, Emquad says so and offers **Stop compiling**.
- Saving a file that is marked read-only says so, instead of "Access is denied".
- **Help ▸ About Emquad** shows which version you have, with buttons for the user guide, the newest version and reporting a problem. They open in your browser; Emquad itself still never goes online for them. It also shows a record of what went wrong lately, kept only on your computer, to paste into a report.
- texlab, which gives the richer completion, starts again by itself when it stops.

## 0.21.1 - 2026-12-27

You can keep writing while a bundle is exported.

- If you close the export window while the bundle is still being made and go on writing, Emquad waits for the export to end before it saves by itself. Before, that save could make the export fail with "A file in the project changed".
- When the export ends, it closes only its own window. Before, it also closed another one you had opened meanwhile, such as the equation editor, and what you had typed there was lost.

## 0.21.0 - 2026-12-27

Your text is safer, figures and formulas show in Visual, and the PDF panel and file list do more.

- Emquad saves what you type by itself when you pause, without recompiling. **Save by itself** in Settings turns it off. If another program changed the file meanwhile, Emquad asks which version to keep, whichever way it is saved; before, saving wrote over the other one.
- F5 and Ctrl+R no longer reload the window and lose unsaved text. F5 recompiles.
- Closing a file with unsaved changes offers **Save**, not only to discard them. Ctrl+W closes the open file; Ctrl+Tab and Ctrl+Shift+Tab go through the open ones.
- Selected text shows as selected on the page in Visual, where the paper used to cover the highlight, and on the line the cursor is on in Code, in every theme.
- Going to another file and back keeps your place. Emquad also remembers, for each project, where you were in each file, the layout, and the folders you shut.
- A figure kept in its own `.tex` file can be compiled on its own: the button says **Compile this file** when the document does not read it. In Visual its drawing is shown, with a note saying which PDF it comes from and whether the file has changed since.
- Visual draws formulas that use your own commands, such as `\newcommand{\A}{\mathbf{A}}`.
- On the page, a figure or table no longer shows its `\begin`, `\end` and `\centering`; a `\label` is a small flag, a `~` a space, and `\%` a percent sign.
- Hundreds of false warnings about fonts are gone, and the same warning is listed once. Logs puts errors first, and clicking the number of warnings opens it.
- An error in another file no longer takes you there when you save. Emquad says where it is, with a **Go to it** button.
- In the PDF you can select and copy text, follow links, type a page number, zoom with Ctrl and the mouse wheel, and fit the page or its width.
- The button that goes to your place in the PDF moved to the top of the PDF panel; it used to cover the edge of the editor.
- In the file tree: click a picture or PDF to look at it, right-click for the menu, point at a name to read it whole, add files into any folder, and rename or move without typing a path.
- The rows of the File outline are no longer squashed when there are many.

## 0.20.3 - 2026-11-01

Emquad starts, shows History and handles large projects faster.

- A line commented out after a `\\` line break, such as a command or a table row, is now taken as a comment everywhere, as LaTeX takes it. Before, the page view, My commands, the table editor and other tools read it as written.
- The editor no longer reads LaTeX inside a file written out by `filecontents` as part of the document, and treats `BVerbatim`, `alltt` and the other verbatim environments alike everywhere.
- Emquad starts sooner: the formula typesetter now loads just after the window opens, not before. A formula that appears in that moment is shown as written, then typeset.
- History opens and moves between files quickly in projects with large figures: it reads again only the files that changed. Taking a version and restoring still read every file.
- Saving and compiling no longer read every `.bib` file again, and pictures in the page view no longer make Emquad read every `.tex` file again for each one.
- Each decision in a review is quick: the review is worked out once, not again at every choice.
- Comparing a passage changed throughout, such as a re-sorted `.bib`, no longer takes seconds at each click in History or a review.
- Saving a PDF with comments or changes is faster on long documents, and so is the page view's look-up of where each block prints.
- Exporting a bundle, a PDF or a Word file no longer fails when a virus scanner or preview holds the old file for a moment, as saving already did not.
- Exporting a bundle with large figures is faster: pictures, the PDF and the history are stored as they are, not compressed again.
- Compiling, exporting and importing no longer make typing and saving wait on computers with few cores.
- The compile log and the PDF preview take less work while compiling and while the pane is dragged wider or narrower, and the LaTeX path in the status line is read once the cursor rests.
- Internally: one shared way to find comments, the verbatim list and the text-in-mathematics list; unused functions removed; dependencies pinned to the exact versions in use; zip built without the compressor it never used; unused fonts left out; lint and type-check results cached between runs of the verifier.

## 0.20.2 - 2026-11-01

Typing keeps up in long documents in the page view.

- Typing inside bold or italic text, a heading's title or a table cell, and pressing Enter in a paragraph, no longer redraw the whole document at each key; in a long thesis these keys could lag. What changed is drawn again as soon as typing pauses, as plain typing already was.
- The spelling check reads the document in about a third of the time, so the pause after typing is shorter.
- The ribbon and the rest of the window are no longer drawn again at every keystroke and cursor move, only when what they show changes.
- With MiKTeX but no Perl, latexmk is no longer offered in Settings, where every compile with it failed: Settings says it needs Perl, and a project set to latexmk is told to install Perl and restart Emquad, or choose another compiler. When TeX Live is also installed, its latexmk, which needs no separate Perl, is used instead.
- The check of the app window no longer fails at the page breaks when the first one falls just past what the editor has drawn on screen.

## 0.20.1 - 2026-10-30

Emquad is published: the first version anyone can download from GitHub.

- The installer is on the project's GitHub Releases page, and the README now starts with what Emquad is, how to install it, a first document in a few steps, pictures of each screen, and answers to common questions. How to build it from source moved to the end.
- The licence, still MIT, and the installer's copyright now name Tamer A. Abdelmigid.

## 0.20.0 - 2026-10-26

The ribbon fits a narrow window, as Word's does.

- When the editor pane is too narrow for a tab's tools, the ribbon no longer scrolls sideways. Groups at the right fold into a single button with the group's name, such as **Font ▾** or **Styles ▾**, which opens their tools below it; narrower still, what does not fit goes into one **More ▾** button. Widen the pane and everything is drawn whole again.
- Opened from the keyboard, a folded group or More takes the keyboard to its first tool; opened with the mouse, it leaves the keyboard where it was, so a table cell being typed in stays open. Escape puts it away, and Alt's KeyTips letter the folded buttons.
- When there is not room for every tab, the tabs at the right go into one **⌄** button at the end of the row, which lists them; the tab you are on always keeps its place. In a narrow pane the **Changes** button leaves the tab row; Review ▸ Compare does the same.
- In a narrow pane the status line keeps the LaTeX path and zoom readable: the word count gives way (Review ▸ Word count has it).
- The check of the installed app now looks for the compiler's name in the Code view.

## 0.19.2 - 2026-10-26

Nothing changes for users: the check run on a release build before an installer is made now looks for the compiler's name in the Code view, since a project opens in the page view.

## 0.19.1 - 2026-10-20

The page view's rough edges, smoothed.

- What you type at the end of a bold, italic or coloured word now goes on in that formatting, as in Word, wherever the cursor stopped; after a plain word just before a bold one, it stays plain. At the start of a line, a heading or a list item, it takes the formatting of what follows. Typing at the end of a link no longer makes the link longer.
- Enter on an empty item in the middle of a numbered list, or Backspace at the start of one, now numbers the items after the new paragraph on from where the list was, as Word does, instead of starting again at 1. Emquad loads the enumitem package for it.
- Centre, Align left and right, Justify, Quote and Normal now act on the paragraph you are in, not every paragraph of the environment it shares with others: centring one of three right-aligned paragraphs leaves the other two right-aligned.
- With Split on, a tool used by its KeyTip letter gives the keyboard back to the LaTeX side when that is where you were typing.
- Fixed: Justify or Normal on a centred paragraph or a quotation written on the line next to other text joined the two into one paragraph.
- Fixed: **My commands…** accepted words ending in `\\%` (a line break, then a comment), which could have left the new command without its closing brace.

## 0.19.0 - 2026-10-20

The page view's bridge to LaTeX.

- A new **LaTeX** tab. **Split with LaTeX** (also on the View tab) shows your file's LaTeX beside the page: edit either side, and the paragraph you are in is lit on the other.
- Drawings written in LaTeX that the editor cannot draw itself, such as TikZ pictures and algorithms, are shown as they print in the PDF after a compile, with **Show LaTeX** on their bar to change them.
- **Packages…** explains each package your document loads and which tool loaded it.
- **My commands…** makes a shortcut from the selected words, written once at the top as `\newcommand`; it becomes a button on the LaTeX tab, and the page shows it as the words it prints.
- **KeyTips:** press and let go Alt to see a letter on each tab of the ribbon, as in Word; press one, then the letter of a tool.

## 0.18.0 - 2026-10-20

The page view refers like Word.

- **Insert ▸ Cross-reference** now opens a list of everything in the project with a label (headings, figures, tables, equations), by kind, with each one's number and caption. Choose one and how it should read ("Figure 2", "2", or its page). It used to put in an empty `\ref{}` to fill in by hand.
- **Link** (Ctrl+K) puts a web link around the selected words, and **Bookmark** names a place so a cross-reference can point at it. Links are drawn as links on the page.
- New **References** and **Review** tabs gather what was spread over the menus: contents, footnotes, citations and captions; word count, comments, snapshots, History, Send as bundle, Send to Word and the PDF with comments.
- Comments now show as **balloons** beside the page, as in Word. Click one to open it; **Review ▸ Show comments** hides them.
- **Review ▸ Show changes** draws on the page what changed since a snapshot you choose: added text underlined and removed text struck through, in your colour or the other author's. **Keep** or **Undo change** each one, and **Next** to go through them.
- **Drag a heading** in the File outline to move its section, everything under it included; Alt+Shift+Up and Down do the same from the keyboard.
- Fixed: with the built-in compiler, references in visual mode showed "?" instead of their numbers.

## 0.17.0 - 2026-10-20

The page view lays out like Word.

- A **Layout** tab sets the page for the whole document: **Margins**, **Orientation** (portrait or landscape), **Size**, **Columns** (one or two), **Breaks** (page, page after the pictures, column), **Line numbers**, the **first line** of paragraphs (indented or space between) and the **text size**. Each is written in the settings at the top, as Document setup writes them, and the document is compiled to show it.
- The page view now breaks the document into pages where the last compile broke them, with a gap between the sheets named by the page it begins. A landscape page is drawn on its side.
- **Insert ▸ Header** and **Footer** put text at the top and foot of every page, written with fancyhdr; the page number stays at the foot. **Page number ▸ None** leaves the numbers out. The page view shows the header and footer on each page.
- Put the cursor in a figure and a **Picture** tab appears: make the picture half, most or all of the line wide, and choose its **Position**: where it fits best, here, at the top of a page, on a page of its own, or exactly here (which loads the float package). The tooltip says why LaTeX moves pictures. Position is on the Layout tab too, for tables.
- New lines added to the settings at the top now go after a package's own set-up lines (such as `\doublespacing` after setspace) rather than between them. A setting written in a way the app cannot change for certain is now refused with a message, rather than left as it was without a word.
- Fixed: compiling again while a compile was running could fail on Windows with "Access is denied", because the file being compiled could not be saved over.

## 0.16.0 - 2026-10-20

The page view formats like Word.

- The Home tab has Word's font tools: strikethrough, subscript (Ctrl+=), superscript (Ctrl+Shift+=), small capitals, highlight and font colour join bold, italic and underline, and each is drawn on the page as it will print. On a selection they work as in Word: if every word has the format it is taken off, otherwise all of them get it. The package each needs, and the name of each colour, is added to the settings at the top for you.
- **Clear formatting** takes every format off the selection, or the word the cursor is in. The **format painter** (Ctrl+Shift+C) copies the formatting at the cursor onto the next text you select.
- **Bullets** (Ctrl+Shift+L) and **Numbering** make paragraphs a list, and a list's items paragraphs again; the arrow beside Numbering chooses 1., a), i. or A. In a list, **Tab** and **Shift+Tab** move an item a level down or up, **Enter** on an empty item ends the list, and **Backspace** at the start of an item turns it into a paragraph (it used to join it to the item above).
- **Align left**, **Centre** (Ctrl+E), **Align right** and **Justify**, and **Line spacing** for the whole document. The styles gallery adds **Quote** and **Abstract**. Centred and quoted paragraphs and the abstract are drawn as they print.
- A small toolbar appears over words you select with the mouse, and a right-click (or Shift+F10) opens a menu with cut, copy, paste, paste words only, a new comment and Show LaTeX.
- **LaTeX marks** (Ctrl+Shift+8), like Word's ¶, show the commands faintly around formatted text and the names of lists and other blocks in the margin, while you keep working on the page.
- Fixed: a heading or other styled line just after a list was drawn without its style in the page view.

## 0.15.1 - 2026-10-19

Nothing changes for users: the checks run before a merge no longer count other working copies of the project kept inside it, and the timing test for typing in a long table cell no longer fails on a busy computer.

## 0.15.0 - 2026-10-19

Visual mode looks and types like Word: the page view.

- Visual mode now shows your document on a white page, with the paper, margins, size of type and line spacing your document sets, under a ribbon with Word's Home, Insert and View tabs. Zoom it from the View tab or the status line.
- Moving the cursor through the page no longer turns what it touches into LaTeX: bold stays bold, a formula stays a formula. To see or change the LaTeX of a paragraph, press **Ctrl+/** (or View ▸ Show LaTeX); Ctrl+/ again, Esc, or moving away draws it again. Going to a line, an error or a search result inside something drawn still shows it as LaTeX.
- Typing works as in a word processor: Enter starts a new paragraph, or the next item in a list, or goes on below a heading; Backspace and Delete remove the letter you see, never a hidden brace, and taking the last letter of a bold word takes the bold with it.
- Every ribbon tool's tooltip names its shortcut and the LaTeX it writes, so you learn LaTeX as you use it. The styles gallery shows and sets the heading the cursor is in.
- The status line says where the cursor is in LaTeX's terms, such as `\section{Method} › itemize › \item › \textbf`.
- The earlier visual mode is still there as View ▸ Draft, for those who prefer the LaTeX to show under the cursor.

## 0.14.0 - 2026-10-15

An equation editor like Word's.

- The equation editor (Insert ▸ Equation…, Alt+=) now shows the formula as it prints while you type, and you type it as in Word: `/` makes a fraction, `^` a power, `_` an index, names such as `alpha`, `sqrt`, `sum` or `infty` become what they name, and Tab moves between boxes.
- A ribbon like Word's Equation tab: fractions, scripts, radicals, integrals, large operators, brackets and cases, functions, accents, limits, operators and matrices, each written around what you selected, and a row of symbols by kind.
- New line (Shift+Enter) sets a formula over several lines, lined up at `=`.
- A double-click on a formula in visual mode opens the editor on it. A single click on a drawn formula leaves it drawn; the arrow keys, or a click beside it, still show its LaTeX.
- The packages a formula needs (amsmath, amssymb, mathtools) are added to the settings at the top for you.
- A Word file you open is read in Pandoc's sandbox, so it cannot make Pandoc read or fetch anything else.

## 0.13.1 - 2026-10-15

Nothing changes for users: the check run on a release build before an installer is made now expects a project to open in visual mode, as it has since 0.9.0.

## 0.13.0 - 2026-10-15

Working with people who use Word.

- File ▸ Send to Word… saves the document as a Word file, with its pictures and references. File ▸ Open a Word file… makes a new project from a Word file and opens it. Both use Pandoc, a free program installed separately from pandoc.org; Emquad finds it by itself, and says where to get it when it is missing.
- File ▸ Save PDF with comments… saves a copy of the PDF with each open comment on it, on its passage and with its replies, as any PDF viewer shows comments.
- History has PDF with changes since this version…: a copy of the PDF with what was written or changed since the chosen version highlighted, each mark saying what was there before, and a marker where text was taken out.
- A `%` just after `\\` is read as the start of a comment, as LaTeX reads it, when the equation editor looks for a formula, and a second paragraph of a list item pasted from a web page stays in its item.

## 0.12.0 - 2026-10-15

Pictures, formatting and equations, the way Word has them.

- Drag a picture from File Explorer onto the text, or paste one such as a screenshot: it is copied into the project's `figures` folder (or the folder `\graphicspath` names) and put in a figure where it was dropped, with the cursor in its caption. PNG, JPEG and PDF work, and `graphicx` is loaded if the document did not load it.
- A picture never replaces a file: one whose name is taken gets a name of its own, such as `plot-2.png`, and the same picture added twice is kept once.
- Other files dropped on the window are added to the project, and a bundle dropped on it is opened.
- Text pasted from Word, Google Docs or a web page keeps its bold, italic, underline, superscripts and subscripts, headings, bulleted and numbered lists and links, written as LaTeX. Ctrl+Shift+V pastes the words alone.
- Insert ▸ Equation… (Alt+=) opens an equation editor: buttons for fractions, roots, powers, sums, integrals, matrices, cases and common symbols, a preview of the formula as it will print, and a choice of in the line, on a line of its own, or numbered. With the cursor in a formula it changes that one.
- File ▸ Add files from disk no longer replaces a file of the project with the same name: it says which names are taken and copies nothing.

## 0.11.0 - 2026-10-15

References and citations, as Word's References tab has them.

- Insert ▸ Citation… opens a list of the project's references, found by an author, a word of the title or the year. Tick one or several and press Cite.
- Add a reference… is a form for a new reference: kind, authors, title, year, where it was published, pages, DOI and web address. Emquad writes it at the end of the project's `.bib` file, with a key such as `lovelace1843`, and cites it.
- Insert ▸ Citation from Zotero… opens Zotero's quick search when Zotero runs on this computer with the Better BibTeX add-on, adds the references chosen to the `.bib` file and cites them. It is the only connection Emquad makes itself, and only to your own computer.
- Insert ▸ Citation style… sets numbered, IEEE, author and year (Harvard), APA or abbreviated labels, adding the package an author-and-year style needs.
- With an author-and-year style a new citation is written to print in parentheses, as (Knuth, 1984).
- The choices in dialogs (Document setup, Settings, and the new ones) now look like the other fields, in every theme.
- A line Emquad adds to a file that is open in a tab but not on screen, such as `\addbibresource` from Insert ▸ Bibliography, now marks that tab as changed, so it is saved with the rest.

## 0.10.0 - 2026-10-15

Compile errors you can understand, and a page setup.

- Compile errors are explained in plain words, under LaTeX's own message, in the editor and in Logs and messages. Where the fix is certain there is a button for it: add the package a command or environment needs, write a stray `&`, `#` or `_` so that it prints, or go to the `{` or `\begin` that was never closed. Emquad compiles again after a fix.
- An error LaTeX reports at the end of the file, such as an unclosed brace, is marked where the brace was opened.
- Notes on how a line is set (a little too wide or too loose) are folded away in the logs and no longer counted as warnings.
- File ▸ Document setup sets the paper, the size of the text, margins, line spacing, typeface, page numbers and paragraph style, writing the ordinary LaTeX for each at the top of the main file.

## 0.9.0 - 2026-10-15

What someone coming from Word reaches for first.

- Ctrl+B, Ctrl+I and Ctrl+U set bold, italic and underline, in the text and in tables. The file panel moves to Ctrl+Shift+B. Format has Underline.
- A project opens in visual mode, and each project remembers whether it was left in Visual or Code. A newly opened file starts where the writing does, past the settings at the top.
- Visual mode now draws references as the numbers the PDF shows (after the first compile), footnotes as raised numbers whose text shows when pointed at, numbered lists with their numbers, and the title, table of contents, lists of figures and tables, page breaks and the bibliography as labelled blocks. The settings at the top are folded into one "Document settings" line, and lines that only begin or end a list are left out.
- The heading menu is now Style: Normal text, Chapter (in a report or thesis), Heading 1 to 3 and Run-in heading.
- Insert has Numbered list, Footnote, Table of contents, Page break and Bibliography. A project with no `.bib` file is given `references.bib`, with an example reference.
- A Thesis template: title page, abstract, acknowledgements, contents, chapters, margins and line spacing ready to change, and a bibliography.
- Text pasted from Word, a web page or an e-mail has `%`, `&`, `#`, `_`, `$` and the like written so that they print, and each paragraph kept as one (joined into one inside a command's braces, where a paragraph cannot end). LaTeX, text copied in Emquad, and anything pasted into an address, a label, a citation key or a code listing goes in as it is.
- A project never compiled is compiled as soon as it opens.
- The status line counts the words of the file on screen.
- While you write, a version is kept after a save at most every ten minutes, so History has your work even if you never take a snapshot.

## 0.8.2 - 2026-10-15

Deleting a file can be undone from History, and long documents stay quick to type in.

- Deleting a file or folder takes a snapshot first, as the confirmation always said, so History can bring it back.
- Typing and moving the cursor in visual mode no longer redraw the whole document: in a 5,000-line document with 50 tables, a keystroke went from about 50 ms to well under 1 ms. What is drawn catches up when typing pauses.
- Spelling no longer freezes the window: dictionaries load and words are checked in the background, and the document is read again only when typing pauses. A word taken out of your own dictionary is now really forgotten.
- The PDF preview no longer goes blank while a recompiled document is drawn, and uses far less memory on long documents.
- Long bibliographies are read about 90 times faster (a 3,000-entry `.bib` in 12 ms instead of 1.1 s), and saving no longer reads the project's files twice over.
- Visual mode typesets `alignat`, `flalign`, `eqnarray`, `gather` and the `math` environment.
- Typing in a long table cell, going between source and PDF, searching a project with pictures, and placing comments on open are quicker. The app starts lighter: the PDF viewer loads when first needed, and unused copies of the fonts (1.2 MB) are no longer installed.

## 0.8.1 - 2026-10-15

Emquad keeps a changelog and numbers each version.

- This file, with a section for every change set so far.
- The installer, and Windows' list of installed apps, carry the version: this one is `Emquad_0.8.1_x64-setup.exe`.

## 0.8.0 - 2026-10-15

A window for each project, more languages for spelling, and the items left open after 0.7.0.

- File ▸ New window (Ctrl+Shift+N) opens another window, for another project. A project open in one window cannot be opened in a second, and nor can a folder inside it or around it: the window that has it comes forward. A bundle for a project open in another window goes to that window.
- Opening another project, or closing a window, saves unsaved changes first. If they cannot be saved, the other project is not opened, and a window asks before it closes without them.
- Spelling in French, Spanish, Dutch and Russian as well as English (US and UK), chosen for the app and, if wanted, for each project. Words added to your own dictionary can be taken out again in Settings.
- Go to definition (F12) opens a file that is not open yet.
- A bundle with LaTeX packages carries only the package files its project reads, found by watching a compile, instead of every package on the computer.
- The project's own style and class files are read for the packages they load, `.bib` files named outside the project are read for their references, and pictures are found in the folders `\graphicspath` names.
- The heading menu has "Normal text", and Bold and Italic take the style away again when the text already has it.
- Tables: many more kinds can be edited (columns with a width, `@{…}` and `>{…}`, booktabs rules with their thickness, `\cmidrule`, `\addlinespace`, `\rowcolor`, comments between rows), and typing in a cell keeps a hand-made layout. Side lines can be drawn beside some rows only. A cell whose text is not complete stays open instead of being lost.
- The Caption tool works in the ordinary cases it used to decline, and takes a caption's label with it when nothing refers to the label.
- Symbols go inside the formula just before them, and the symbol panel can stay open.
- Licence: MIT.
- Fixes from four independent reviews, among them: a `.bib` file or main file named on another computer is never looked up; a failed import from a bundle never touches the folder you chose; a refused export leaves a file already at the destination as it was; a window that closes stops its compile.

## 0.7.0 - 2026-10-14

Tables and symbols that work the way a word processor does.

- Select cells by dragging with the mouse, a row or column by its handle, the whole table by its corner. Copy and paste cells, to and from Word and Excel.
- A tool bar over the table: alignment, merge and split, insert and delete rows and columns, borders (all, outer, inner, the book style, or one side), caption and source.
- Ω opens a symbol panel with search, categories and recently used symbols, drawn as they print.
- Bold, Italic and Ω on the main toolbar act on the table you are working in.

## 0.6.0 - 2026-10-13

A table editor in visual mode.

- A plain `tabular` is edited where it is drawn: type in cells, merge and split, add and remove rows and columns, align, draw borders and set the caption. A table copied from Word or Excel can be pasted as one.
- A table that could not be written back exactly as it was read is shown, but not edited.
- What you type in a cell is written so that it prints: `&`, `%`, `#` and `_` get their backslash in prose, and are left alone in mathematics and in the arguments of commands such as `\ref`.
- The Caption tool acts only where the document is certain to compile afterwards, and says why otherwise.

## 0.5.0 - 2026-10-12

LaTeX packages in bundles, spelling, comments, and more of visual mode.

- A bundle can carry the LaTeX packages its project compiles with, so the recipient can compile with no internet. Export first proves the project compiles from them alone.
- Spelling for English, in prose only.
- Comments on passages, kept in `.emquad/`, that follow their passage through edits, travel in bundles and merge without loss.
- Visual mode draws tables, figures and citations.

## 0.4.0 - 2026-10-12

Visual mode, texlab, themes and project search.

- Visual mode draws headings, emphasis, typeset mathematics and lists over the unchanged source.
- With texlab beside the app: completion that knows the packages in use, hover, go to definition, find references and rename.
- Glass and Onyx join Fieldwork as themes.
- The side panel searches the whole project.
- A conflict in a review can be settled by writing the passage by hand.
- Menus work from the keyboard.

## 0.3.0 - 2026-10-12

A compiler setting for each project, and one Emquad window.

- Settings offers Automatic, Tectonic or latexmk for the open project. A compiler chosen but missing is reported, not quietly replaced.
- Starting Emquad while it is open, including by double-clicking a bundle, brings the open window forward and hands it the file.

## 0.2.0 - 2026-10-12

Resizable panels, the user guide and the installer.

- Panels resize by dragging the gaps between them or with the arrow keys, remembered for each project.
- `docs/user-guide.md`, the guide for people using the app.
- A Windows installer that includes Tectonic and opens `.emquad` files in Emquad.

## 0.1.1 - 2026-10-12

- An error in an included file is shown against that file, not the main file, when compiling with Tectonic.

## 0.1.0 - 2026-10-12

The first version.

- Projects from templates, files, and an editor with completion of commands, environments, labels and citation keys.
- Compiling with errors shown in the text, the PDF beside it, and jumping between the source and the PDF.
- Settings: your name, compiling on save, and the editor's font size.
- Snapshots and History.
- Bundles: one `.emquad` file that carries a project's files and history, so the recipient can continue the work and the sender can review and merge what comes back, passage by passage.
