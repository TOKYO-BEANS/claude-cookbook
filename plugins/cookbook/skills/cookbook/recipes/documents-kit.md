# Documents and notebooks

Scripted PDFs, Word files & notebooks on Linux laptop (owner's yes, 20 November 2026). Images/vector/3D: [creative-kit.md](creative-kit.md). Edit existing Office/PDF: bundled `docx`, `pdf`, `pptx`, `xlsx` skills.

- Designed PDF (report, one-pager, invoice layout, slides) -> **Typst**: `typst compile report.typ report.pdf`
- Markdown -> DOCX/HTML/EPUB -> **pandoc**: `pandoc notes.md -o notes.docx`
- Markdown -> PDF -> **pandoc** + Typst: `pandoc notes.md -o notes.pdf --pdf-engine=typst -V mainfont="Libertinus Serif"`
- Headless notebook keeping outputs -> **Jupyter**: `jupyter nbconvert --to notebook --execute --output out.ipynb in.ipynb`

- **Typst** (PDF engine; no LaTeX installed): write `.typ` from code (read adjacent JSON/CSV w/ `json()` or `csv()`), compile, verify page count or render PNG (`typst compile in.typ page-{p}.png`) when look is the check; live preview: `typst watch`. `@preview/...` packages are outside code fetched on 1st use: NONE until vetted like any install, then version-pinned.
- **pandoc 3.7 + Typst 0.15:** pandoc's Typst template passes empty font list -> Typst 0.15 rejects ("font fallback list must not be empty"). Always pass `-V mainfont=...` (embedded fonts: Libertinus Serif, New Computer Modern, DejaVu Sans Mono) or emit body `pandoc in.md -t typst -o body.typ` & compile that. House style: `--reference-doc=style.docx` (Word), Typst template (PDF).
- **Jupyter:** `jupyter`, `jupyter-nbconvert`, `jupyter-lab` from 1 uv tool (JupyterLab, nbconvert, ipykernel). Notebook from elsewhere = code -> run ONLY in sandbox ([sandboxes](sandboxes.md)). Secrets: read via `with-key.mjs`, NEVER from a cell.

## Install

- **Typst:** mise (`mise use -g typst@<version>`), newest release >24h old, after 3 scans & sandbox run ([vetting-sandbox](vetting-sandbox.md)); installed binary SHA-256 matched vetted one. NEVER `typst update` (self-update) because mise moves it.
- **Accepted findings (owner, 20 November 2026):** Typst 0.15.1 bundles zip 8.0.0 (1 critical, 3 high; self-update code only), quick-xml 0.38.3 (2 high: slow citation XML parse), time 0.3.37 (medium). Own docs ONLY (incl. pandoc Typst PDF path): NO outside bibliography or CSL file. New critical finding goes to owner.
- **pandoc:** Ubuntu apt pkg, updated w/ Ubuntu (3.7 covers all jobs here).
- **Jupyter:** `uv tool install --force --exclude-newer <now minus 24 h> --python 3.12 "jupyterlab==<version>" --with nbconvert --with ipykernel --with-executables-from jupyter-core,nbconvert` (after locked set scanned & run once in sandbox).
- **Evidence:** `~/.local/share/vetting/typst-0.15.1/`, `~/.local/share/vetting/jupyter-2026.11.19/`, `~/.local/share/claude-cookbook/evidence/creative-kit-2026-11-20/`.
