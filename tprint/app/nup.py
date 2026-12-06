"""
Pages per sheet (N-up) for printing.

SumatraPDF's -print-settings has no pages-per-sheet option, so a job with
pages_per_sheet > 1 is laid out here first: a new PDF whose sheets are the
paper size of the job (A4/A3, portrait) with 2, 4, 6, 8, 9, 12 or 16 of the
customer's pages on each, in reading order. That file is then printed as an
ordinary 1-per-sheet job, so what comes out of the printer matches what the
customer chose and paid for (pricing already charges ceil(pages / pps)).

Layout (portrait sheet, columns x rows):
    2 -> 1 x 2      4 -> 2 x 2      6 -> 2 x 3      8 -> 2 x 4
    9 -> 3 x 3      12 -> 3 x 4     16 -> 4 x 4
When the pages fit their cells better turned a quarter turn (portrait pages
on 2, 6 or 8 per sheet), every page is turned 90 degrees clockwise and the
order follows the sheet as it is read after turning it anticlockwise (like
a landscape sheet): page 1 top-left in that view. Long/short-edge duplex
must then be swapped so the back still reads the right way up; the caller
gets `turned=True` for that.

Page content is placed as vectors (PyMuPDF show_pdf_page): text stays sharp
and nothing is rasterised.
"""
from __future__ import annotations

import fitz  # PyMuPDF

# PDF points (1/72 inch), portrait.
PAPER = {"A4": (595.28, 841.89), "A3": (841.89, 1190.55)}
GRID = {2: (1, 2), 4: (2, 2), 6: (2, 3), 8: (2, 4), 9: (3, 3), 12: (3, 4), 16: (4, 4)}  # columns, rows on the portrait sheet
MARGIN = 14.0   # ~5 mm: keeps content off the printer's unprintable edge
GAP = 6.0       # ~2 mm between pages


def selected_pages(pages_range: str, total: int) -> list[int]:
    """1-based page numbers, in document order, using the same rules as the
    order form ('' = all, '1-5,8,11-15')."""
    from .routes_customer import _parse_pages_range  # one parser for the whole app
    return _parse_pages_range(pages_range or "", total)


def _cells(paper: str, pps: int) -> list[fitz.Rect]:
    """Cell rectangles on the portrait sheet, row by row from the top-left."""
    w, h = PAPER[paper]
    cols, rows = GRID[pps]
    cw = (w - 2 * MARGIN - (cols - 1) * GAP) / cols
    ch = (h - 2 * MARGIN - (rows - 1) * GAP) / rows
    return [fitz.Rect(MARGIN + c * (cw + GAP), MARGIN + r * (ch + GAP),
                      MARGIN + c * (cw + GAP) + cw, MARGIN + r * (ch + GAP) + ch)
            for r in range(rows) for c in range(cols)]


def _reading_order(paper: str, pps: int, turned: bool) -> list[fitz.Rect]:
    cells = _cells(paper, pps)
    if not turned:
        return cells
    cols, rows = GRID[pps]
    # Sheet turned anticlockwise to read: its right-hand column becomes the top
    # row, and within it the sheet's top cell is on the left.
    return [cells[r * cols + c] for c in reversed(range(cols)) for r in range(rows)]


def _fit(page_w: float, page_h: float, cell: fitz.Rect) -> float:
    return min(cell.width / page_w, cell.height / page_h)


def should_turn(page_w: float, page_h: float, paper: str, pps: int) -> bool:
    cell = _cells(paper, pps)[0]
    return _fit(page_h, page_w, cell) > _fit(page_w, page_h, cell) * 1.01


def make_nup(src_path: str, dst_path: str, pps: int, paper: str = "A4", pages_range: str = "") -> dict:
    """Write the N-up PDF. Returns {'sheets_sides', 'pages', 'turned'}.
    Raises ValueError for options this layout does not support."""
    if pps not in GRID:
        raise ValueError(f"Unsupported pages per sheet: {pps}")
    if paper not in PAPER:
        raise ValueError(f"Unsupported paper size: {paper}")
    w, h = PAPER[paper]
    with fitz.open(src_path) as src:
        if src.needs_pass:
            raise ValueError("The PDF is password-protected")
        pages = selected_pages(pages_range, src.page_count)
        first = src[pages[0] - 1].rect          # as displayed (includes /Rotate)
        turned = should_turn(first.width, first.height, paper, pps)
        order = _reading_order(paper, pps, turned)
        out = fitz.open()
        for i, pno in enumerate(pages):
            if i % pps == 0:
                sheet = out.new_page(width=w, height=h)
            # rotate=-90: content turned a quarter turn clockwise on the sheet
            # (verified in tests/test_nup.py by the direction of the text).
            sheet.show_pdf_page(order[i % pps], src, pno - 1, keep_proportion=True, rotate=-90 if turned else 0)
        out.set_metadata({"producer": "T Print", "title": f"{pps} pages per sheet"})
        out.save(dst_path, garbage=3, deflate=True)
        n = out.page_count
        out.close()
    return {"sheets_sides": n, "pages": len(pages), "turned": turned}
