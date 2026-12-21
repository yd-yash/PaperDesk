from datetime import datetime, timezone
import re
from typing import Callable

import typst

MITEX_IMPORT = '#import "@preview/mitex:0.2.6": *\n'


def _escape_typst_text(text: str) -> str:
    """Escape all special Typst markup characters in plain text."""
    escaped = []
    special = set("\\#*_`$@<>[]~=/+-")
    for idx, ch in enumerate(text):
        if ch in "\\#*_`$@<>[]~":
            escaped.append("\\" + ch)
        elif ch in "=+-" and (idx == 0 or text[idx - 1] == "\n"):
            escaped.append("\\" + ch)
        elif ch == "/" and idx + 1 < len(text) and text[idx + 1] in ("/", "*"):
            escaped.append("\\/")
        else:
            escaped.append(ch)
    return "".join(escaped)


def _escape_typst_string(raw: str) -> str:
    """Escape string content for double-quoted Typst string literals."""
    return (
        raw.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\r\n", "\n")
    )


def _render_inline(text: str, use_mitex: bool = True) -> str:
    """Convert a single line/span of Markdown + inline LaTeX into safe Typst markup."""
    placeholders: list[str] = []

    def stash(typst_fragment: str) -> str:
        token = f"\x00PDPH{len(placeholders)}END\x00"
        placeholders.append(typst_fragment)
        return token

    # 1. Inline code: `...`
    def replace_code(match: re.Match) -> str:
        code = match.group(1)
        return stash(f'#raw("{_escape_typst_string(code)}")')

    text = re.sub(r"`([^`\n]+)`", replace_code, text)

    # 2. Inline math: \( ... \) or $ ... $ (avoiding $$)
    def replace_inline_math(latex: str) -> str:
        cleaned = latex.strip()
        if not cleaned:
            return ""
        if use_mitex:
            return stash(f'#mi("{_escape_typst_string(cleaned)}")')
        return stash(
            f'#box(fill: rgb("#f1f5f9"), inset: (x: 3pt, y: 1pt), radius: 2pt)'
            f'[#text(font: "DejaVu Sans Mono", size: 9pt)[#raw("{_escape_typst_string(cleaned)}")]]'
        )

    text = re.sub(
        r"\\\((.+?)\\\)",
        lambda m: replace_inline_math(m.group(1)),
        text,
    )
    text = re.sub(
        r"(?<!\$)\$(?!\$)([^\$\n]+?)(?<!\\)\$(?!\$)",
        lambda m: replace_inline_math(m.group(1)),
        text,
    )

    # 3. Links: [label](url) — render internal #annot-N / #page-N citations as clean badges
    def replace_link(match: re.Match) -> str:
        label = _escape_typst_text(match.group(1))
        raw_url = match.group(2).strip()
        if raw_url.startswith("#annot-") or raw_url.startswith("#page-"):
            return stash(
                f'#box(fill: rgb("#eff6ff"), stroke: 0.4pt + rgb("#93c5fd"), '
                f'inset: (x: 4pt, y: 1.5pt), radius: 3pt)'
                f'[#text(size: 8.5pt, weight: "semibold", fill: rgb("#1d4ed8"))[{label}]]'
            )
        url = _escape_typst_string(raw_url)
        return stash(f'#link("{url}")[#text(fill: rgb("#1d4ed8"))[{label}]]')

    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", replace_link, text)

    # 4. Bold + Italic, Bold, Italic
    def wrap_styled(pattern: str, wrapper: Callable[[str], str], src: str) -> str:
        return re.sub(
            pattern,
            lambda m: stash(wrapper(_render_inline_plain_or_tokens(m.group(1), placeholders))),
            src,
        )

    text = wrap_styled(r"\*\*\*(.+?)\*\*\*", lambda inner: f"#strong[#emph[{inner}]]", text)
    text = wrap_styled(r"\*\*(.+?)\*\*", lambda inner: f"#strong[{inner}]", text)
    text = wrap_styled(r"(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)", lambda inner: f"#emph[{inner}]", text)
    text = wrap_styled(r"~~(.+?)~~", lambda inner: f"#strike[{inner}]", text)

    return _render_inline_plain_or_tokens(text, placeholders)


def _render_inline_plain_or_tokens(text: str, placeholders: list[str]) -> str:
    """Escape plain text segments while restoring stashed Typst placeholders."""
    token_re = re.compile(r"\x00PDPH(\d+)END\x00")
    parts: list[str] = []
    last = 0
    for match in token_re.finditer(text):
        if match.start() > last:
            parts.append(_escape_typst_text(text[last : match.start()]))
        idx = int(match.group(1))
        parts.append(placeholders[idx])
        last = match.end()
    if last < len(text):
        parts.append(_escape_typst_text(text[last:]))
    return "".join(parts)


def _render_display_math(latex: str, use_mitex: bool = True) -> str:
    cleaned = latex.strip()
    if not cleaned:
        return ""
    if use_mitex:
        return f'\n#align(center)[#block(above: 10pt, below: 10pt)[#mitex("{_escape_typst_string(cleaned)}")]]\n'
    return (
        '\n#block(width: 100%, fill: rgb("#f8fafc"), stroke: 0.5pt + rgb("#cbd5e1"), '
        'inset: 10pt, radius: 4pt)'
        f'[#raw(block: true, "{_escape_typst_string(cleaned)}")]\n'
    )


def markdown_to_typst(markdown: str, title: str = "Study Notes", use_mitex: bool = True) -> str:
    """Convert Markdown + LaTeX notes into a full academic Typst document."""
    normalized = markdown.replace("\r\n", "\n")

    # Extract multi-line fenced code blocks and display math blocks first.
    blocks: list[str] = []

    def stash_block(fragment: str) -> str:
        token = f"\n@@PDBLOCK_{len(blocks)}@@\n"
        blocks.append(fragment)
        return token

    # Fenced code blocks ```lang ... ```
    def replace_fenced_code(match: re.Match) -> str:
        lang = (match.group(1) or "").strip()
        code = match.group(2)
        lang_arg = f'lang: "{_escape_typst_string(lang)}", ' if lang else ""
        return stash_block(
            '#block(width: 100%, fill: rgb("#f1f5f9"), stroke: 0.5pt + rgb("#cbd5e1"), '
            "inset: 10pt, radius: 5pt, breakable: true)"
            f'[#text(size: 9.5pt)[#raw(block: true, {lang_arg}"{_escape_typst_string(code)}")]]'
        )

    normalized = re.sub(
        r"```([A-Za-z0-9_+-]*)\n(.*?)```",
        replace_fenced_code,
        normalized,
        flags=re.DOTALL,
    )

    # Display math $$ ... $$ and \[ ... \]
    normalized = re.sub(
        r"\$\$(.*?)\$\$",
        lambda m: stash_block(_render_display_math(m.group(1), use_mitex=use_mitex)),
        normalized,
        flags=re.DOTALL,
    )
    normalized = re.sub(
        r"\\\[(.*?)\\\]",
        lambda m: stash_block(_render_display_math(m.group(1), use_mitex=use_mitex)),
        normalized,
        flags=re.DOTALL,
    )

    lines = normalized.split("\n")
    out: list[str] = []
    i = 0

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        # Blank line
        if not stripped:
            out.append("")
            i += 1
            continue

        # Stashed block placeholder
        block_match = re.fullmatch(r"@@PDBLOCK_(\d+)@@", stripped)
        if block_match:
            out.append(blocks[int(block_match.group(1))])
            i += 1
            continue

        # Horizontal rule
        if re.fullmatch(r"(-{3,}|\*{3,}|_{3,})", stripped):
            out.append('#v(6pt)\n#line(length: 100%, stroke: 0.6pt + rgb("#cbd5e1"))\n#v(6pt)')
            i += 1
            continue

        # ATX Headings (# .. ######)
        heading_match = re.match(r"^(#{1,6})\s+(.*)$", stripped)
        if heading_match:
            level = len(heading_match.group(1))
            heading_text = _render_inline(heading_match.group(2).strip(), use_mitex=use_mitex)
            out.append(f"\n{'=' * level} {heading_text}\n")
            i += 1
            continue

        # Blockquote / Theorem / Callout (> ...)
        if stripped.startswith(">"):
            quote_lines: list[str] = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                q_content = re.sub(r"^\s*>\s?", "", lines[i])
                quote_lines.append(q_content)
                i += 1
            rendered_quote = "\n".join(
                _render_inline(ql, use_mitex=use_mitex) if ql.strip() else ""
                for ql in quote_lines
            )
            out.append(
                '#block(width: 100%, fill: rgb("#f8fafc"), '
                'stroke: (left: 3pt + rgb("#2563eb")), '
                "inset: (left: 12pt, right: 10pt, y: 8pt), "
                "radius: (right: 4pt), above: 8pt, below: 8pt)"
                f"[{rendered_quote}]"
            )
            continue

        # GFM Pipe Table
        if (
            "|" in stripped
            and i + 1 < len(lines)
            and re.match(r"^\s*\|?[\s:-]+\|[\s|:-]*$", lines[i + 1])
        ):
            def split_row(raw_row: str) -> list[str]:
                trimmed = raw_row.strip().strip("|")
                return [cell.strip() for cell in trimmed.split("|")]

            headers = split_row(line)
            num_cols = max(1, len(headers))
            i += 2  # skip header + separator
            body_rows: list[list[str]] = []
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                row_cells = split_row(lines[i])
                # Pad or truncate to match header column count
                row_cells = (row_cells + [""] * num_cols)[:num_cols]
                body_rows.append(row_cells)
                i += 1

            cols_spec = ", ".join(["auto"] * num_cols)
            cells_typst: list[str] = [
                f"[#strong[{_render_inline(h, use_mitex=use_mitex)}]]" for h in headers
            ]
            for r in body_rows:
                for c in r:
                    cells_typst.append(f"[{_render_inline(c, use_mitex=use_mitex)}]")
            out.append(
                f'#table(columns: ({cols_spec}), inset: 7pt, stroke: 0.5pt + rgb("#cbd5e1"), '
                f'fill: (_, y) => if y == 0 {{ rgb("#f1f5f9") }} else {{ none }}, '
                f'{", ".join(cells_typst)})'
            )
            continue

        # Unordered list item (- / * / +)
        ul_match = re.match(r"^(\s*)[-*+]\s+(.*)$", line)
        if ul_match:
            indent = "  " * (len(ul_match.group(1)) // 2)
            item_body = _render_inline(ul_match.group(2), use_mitex=use_mitex)
            out.append(f"{indent}- {item_body}")
            i += 1
            continue

        # Ordered list item (1. ...)
        ol_match = re.match(r"^(\s*)\d+\.\s+(.*)$", line)
        if ol_match:
            indent = "  " * (len(ol_match.group(1)) // 2)
            item_body = _render_inline(ol_match.group(2), use_mitex=use_mitex)
            out.append(f"{indent}+ {item_body}")
            i += 1
            continue

        # Standard paragraph line
        out.append(_render_inline(line, use_mitex=use_mitex))
        i += 1

    date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    safe_title = _escape_typst_string(title or "Study Notes")
    rendered_title = _escape_typst_text(title or "Study Notes")
    header_import = MITEX_IMPORT if use_mitex else ""

    body = "\n".join(out).strip()
    if not body:
        body = '#emph[No notes written yet.]'

    return f"""{header_import}#set document(title: "{safe_title}")
#set page(
  paper: "a4",
  margin: (x: 2.2cm, y: 2.4cm),
  header: context {{
    if counter(page).get().first() > 1 [
      #set text(size: 8.5pt, fill: rgb("#64748b"))
      #grid(
        columns: (1fr, auto),
        [{rendered_title}],
        [PaperDesk Study Notes]
      )
      #v(-4pt)
      #line(length: 100%, stroke: 0.4pt + rgb("#e2e8f0"))
    ]
  }},
  footer: context [
    #set text(size: 8.5pt, fill: rgb("#64748b"))
    #align(center)[#counter(page).display("1 / 1", both: true)]
  ]
)
#set text(size: 10.5pt, fill: rgb("#0f172a"))
#set par(justify: false, leading: 0.68em)
#set heading(numbering: none)
#show heading.where(level: 1): it => block(above: 16pt, below: 9pt)[#text(size: 16pt, weight: "bold", fill: rgb("#0f172a"))[#it.body]]
#show heading.where(level: 2): it => block(above: 14pt, below: 7pt)[#text(size: 13pt, weight: "bold", fill: rgb("#1e293b"))[#it.body]]
#show heading.where(level: 3): it => block(above: 11pt, below: 6pt)[#text(size: 11.5pt, weight: "bold", fill: rgb("#334155"))[#it.body]]

#block(below: 16pt)[
  #text(size: 20pt, weight: "bold", fill: rgb("#0f172a"))[{rendered_title}] \\
  #v(2pt)
  #text(size: 9pt, fill: rgb("#64748b"))[Exported from PaperDesk · {date_str}]
  #v(6pt)
  #line(length: 100%, stroke: 0.8pt + rgb("#cbd5e1"))
]

{body}
"""


def compile_notes_to_pdf(markdown: str, title: str = "Study Notes") -> bytes:
    """
    Compile Markdown + LaTeX notes into PDF bytes using Typst + MiTeX.
    Falls back cleanly if an incomplete/unclosed LaTeX expression prevents MiTeX parsing.
    """
    typst_source = markdown_to_typst(markdown, title=title, use_mitex=True)
    try:
        return typst.compile(typst_source.encode("utf-8"))
    except Exception:
        fallback_source = markdown_to_typst(markdown, title=title, use_mitex=False)
        return typst.compile(fallback_source.encode("utf-8"))
