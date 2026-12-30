/**
 * What the assistant knows before it starts (P027 WRK-12, WRK-13, T307 CW-40).
 * The computer's own skills come next to these, from its folders.
 */
interface WorkSkill {
  readonly about: string
  readonly text: string
}

const SKILLS: Readonly<Record<string, WorkSkill>> = {
  'agento-code': {
    about: 'Writing, fixing and testing code.',
    text: `# Code
1. Look before you write: the files around the change, how the project is run and tested, and its own instructions (AGENTS.md, CLAUDE.md, README). Follow the style that is there.
2. Small new program: plain files with no packages when that is enough. Write the program, then a test that would fail if it were wrong.
3. Run it for real, with a normal input, an empty or wrong one, and an edge. Read the whole error, find the cause, fix that, and run again. Never weaken a test to make it pass.
4. A server or a watcher never ends: run it with a short wait, test it from another command (curl), then stop_process.
5. Bug: make it happen first, then fix it, then show that it no longer happens.
6. After the last change, run the tests, the type check and the linter that the project has, once more. Report the numbers you saw.
7. Commit only when the user asked. Never push.`,
  },
  'agento-workers': {
    about:
      'Leading other AI programs (claude, codex, agy and others): splitting, briefing, following, reviewing.',
    text: `# Leading AI workers
You answer for the result. A worker's report is a claim, not proof.
When: the user asked for them, the work splits into parts that do not touch the same files, or a second opinion is worth it. Do small things yourself.
1. Split by files. Two workers never write the same file at the same time. Parts that depend on each other go one after the other. In a git repository, a big part can get its own worktree inside the session folder: git worktree add.
2. Brief completely, because a worker sees only your text: the goal, the exact files to make or change, the rules, what not to touch, how to test, "do not commit or push", and "end with a list of files changed and the test output".
3. Start the independent ones together, up to three. While they work, do your own part. Then check_process on each.
4. When one ends, look yourself: read its files or git diff, and run the tests yourself. Wrong or incomplete: start_worker again with its conversation id and exactly what to fix. After two failed rounds, do it yourself or give it to another worker.
5. A worker that says it is not signed in, has no quota left or was denied: say so in the summary, and go on with another one or alone. Never look for a way around its permissions.
6. "Model not found" or "not supported": start it again with a model it has. claude: haiku, sonnet, opus. codex: the slugs in ~/.codex/models_cache.json. agy: agy models.
7. agy may not run commands by itself: ask it for the files only, and run and test them yourself.
8. An AI program that is not on the list: run it with --help first, and use its mode without questions. Never use an option that skips permissions.
9. The summary says who did what, and what you checked.`,
  },
  'agento-pdf': {
    about: 'Making, reading, editing, joining and splitting PDF files.',
    text: `# PDF
Tools first: which uv python3 soffice pdftotext pdftoppm gs. A Python package without installing it for the system: uv run --with pypdf --with reportlab python script.py, or python3 -m venv .venv.
- Read: read_file gives the text; pdftotext -layout keeps the columns; pdfinfo gives the pages. No text at all means scanned pages: look_at_image with in.pdf#1 and so on.
- New, simple: write HTML or a document and convert it: soffice --headless --convert-to pdf --outdir out file.html. Exact layout: reportlab. Arabic needs a font that has it (fc-list :lang=ar) and shaping: with reportlab use arabic-reshaper and python-bidi, or go through HTML, where it is right by itself.
- Join, split, turn, remove pages, add a password: pypdf.
- Change text inside: a PDF has no paragraphs. Best is to change the source and make it again. Else cover the old text and draw the new (reportlab page merged with pypdf), or uv run --with pymupdf, whose redactions really remove it.
- Fill a form: pypdf, update_page_form_field_values, then check the fields.
- Keep the original, and write a new file unless the user wants it replaced.
Always end with look_at_image on all pages at once (file.pdf#1, file.pdf#2). Fix every fault, and look again.`,
  },
  'agento-slides': {
    about: 'Making and editing presentations (PPTX), and Word and Excel files.',
    text: `# Slides and office files
uv run --with python-pptx python script.py for PPTX, --with python-docx for DOCX, --with openpyxl for XLSX.
- New slides: 16:9 (13.333 x 7.5 inches). One idea a slide, a title that says it, few words, one font pair, two or three colours, margins of at least 0.5 inch. Use a chart or a picture where it says more than text. Arabic: right-to-left paragraphs (a:pPr rtl="1", algn="r") and a font that has it.
- Edit: open the file and list each slide, shape and text first. Change the runs, not the whole text frame, so the style stays. Keep the original as a copy unless the user wants it replaced.
- Excel: write formulas, not computed numbers, and keep the formats.
- See it: soffice --headless --convert-to pdf --outdir out file.pptx, then look_at_image on all slides at once (out/file.pdf#1, #2 and so on). Fix every fault, and look again. One text belongs in one text box: do not make a line of it a box of its own.`,
  },
  'agento-explore': {
    about: 'Finding things: files, programs, AI programs and how a project works.',
    text: `# Exploring
- A file somewhere: search_files with inNames, from the likely folder first (Documents, Desktop, Downloads, projects), then from the home folder. Never from / first.
- A program: which name; name --version; name --help. Its files: ~/.local/bin, /opt, /usr/share/applications.
- Using a program without its window: most have a way (soffice --headless, blender -b, gimp -i, inkscape --export-filename, code --list-extensions, ffmpeg, a browser with --headless --screenshot). Read its --help. open_program only opens it for the user.
- An AI program: the list you were given has the known ones. Others: search the names in the folders of PATH, then --help.
- A project: README, AGENTS.md, CLAUDE.md, package.json, pyproject.toml, Cargo.toml, composer.json, Makefile, then the entry point, then the tests. git log --oneline -10 tells what happens lately.
- Say what you found with its full path, and say when you did not find it.`,
  },
}

export function listWorkSkills(): string {
  return Object.entries(SKILLS)
    .map(([name, { about }]) => `- ${name}: ${about}`)
    .join('\n')
}

export function readWorkSkill(name: string): string | null {
  return SKILLS[name]?.text ?? null
}
