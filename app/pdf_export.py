"""Editorial PDF export for recipes with multipage print and continuous layouts."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Literal
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    Flowable,
    HRFlowable,
    Image,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.models import RecipeRecord

PdfLayout = Literal["multipage", "continuous"]

# Editorial culinary palette (matches web app aesthetic, print-safe)
ACCENT = colors.HexColor("#c2410c")
ACCENT_SOFT = colors.HexColor("#fff7ed")
TEXT_DARK = colors.HexColor("#1f1a16")
TEXT_MUTED = colors.HexColor("#5c534a")
BORDER_COLOR = colors.HexColor("#ddd4c6")
SURFACE_MUTED = colors.HexColor("#f6f2eb")
SUCCESS_SOFT = colors.HexColor("#f0fdf4")


class CheckboxFlowable(Flowable):
    """Crisp hollow vector checkbox safe across all PDF viewers and printers."""

    def __init__(self, size: float = 9.0, stroke_color=ACCENT):
        super().__init__()
        self.size = size
        self.stroke_color = stroke_color
        self.width = size + 2
        self.height = size + 2

    def draw(self) -> None:
        self.canv.saveState()
        self.canv.setStrokeColor(self.stroke_color)
        self.canv.setLineWidth(1.0)
        self.canv.rect(1, 1, self.size, self.size, stroke=1, fill=0)
        self.canv.restoreState()


class NumberedPrintCanvas(canvas.Canvas):
    """Canvas adding crisp running headers (pages 2+) and Page X of Y footers."""

    def __init__(self, *args, recipe_title: str = "", **kwargs):
        self._recipe_title = recipe_title
        self._saved_page_states: list[dict] = []
        super().__init__(*args, **kwargs)

    def showPage(self) -> None:
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_chrome(total_pages)
            super().showPage()
        super().save()

    def _draw_chrome(self, total_pages: int) -> None:
        width, height = self._pagesize
        page_num = self._pageNumber

        # Top accent stripe on page 1
        if page_num == 1:
            self.setFillColor(ACCENT)
            self.rect(0, height - 6, width, 6, stroke=0, fill=1)
        else:
            self.saveState()
            self.setFont("Helvetica", 8)
            self.setFillColor(TEXT_MUTED)
            label = (self._recipe_title[:75] + "…") if len(self._recipe_title) > 78 else self._recipe_title
            self.drawString(0.65 * inch, height - 0.38 * inch, label)
            self.setStrokeColor(BORDER_COLOR)
            self.setLineWidth(0.5)
            self.line(0.65 * inch, height - 0.45 * inch, width - 0.65 * inch, height - 0.45 * inch)
            self.restoreState()

        # Footer on every page
        self.saveState()
        self.setStrokeColor(BORDER_COLOR)
        self.setLineWidth(0.5)
        self.line(0.65 * inch, 0.52 * inch, width - 0.65 * inch, 0.52 * inch)
        self.setFont("Helvetica", 8)
        self.setFillColor(TEXT_MUTED)
        self.drawString(0.65 * inch, 0.34 * inch, "TikTok Recipe Studio")
        self.drawRightString(width - 0.65 * inch, 0.34 * inch, f"Page {page_num} of {total_pages}")
        self.restoreState()


def _safe(text: str | None) -> str:
    return escape(str(text or "").strip())


def _build_styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "RecipeTitle",
            parent=base["Title"],
            fontName="Times-Bold",
            fontSize=24,
            leading=28,
            textColor=TEXT_DARK,
            spaceAfter=6,
            alignment=0,
        ),
        "meta": ParagraphStyle(
            "RecipeMeta",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=13,
            textColor=TEXT_MUTED,
            spaceAfter=4,
        ),
        "desc": ParagraphStyle(
            "RecipeDesc",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=10.5,
            leading=15,
            textColor=TEXT_DARK,
            spaceAfter=8,
        ),
        "h2": ParagraphStyle(
            "SectionH2",
            parent=base["Heading2"],
            fontName="Times-Bold",
            fontSize=14,
            leading=18,
            textColor=TEXT_DARK,
            spaceBefore=12,
            spaceAfter=6,
            keepWithNext=True,
        ),
        "group": ParagraphStyle(
            "IngredientGroup",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.5,
            leading=11,
            textColor=ACCENT,
            spaceBefore=7,
            spaceAfter=3,
            keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "BodyTextCustom",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9.8,
            leading=14,
            textColor=TEXT_DARK,
        ),
        "body_muted": ParagraphStyle(
            "BodyMuted",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=13,
            textColor=TEXT_MUTED,
        ),
        "stat_label": ParagraphStyle(
            "StatLabel",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=7,
            leading=9,
            textColor=TEXT_MUTED,
        ),
        "stat_val": ParagraphStyle(
            "StatVal",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=9.8,
            leading=12,
            textColor=TEXT_DARK,
        ),
        "step_num": ParagraphStyle(
            "StepNum",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=10,
            leading=12,
            textColor=colors.white,
            alignment=1,
        ),
        "step_head": ParagraphStyle(
            "StepHead",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=10,
            leading=13,
            textColor=TEXT_DARK,
            spaceAfter=2,
        ),
        "ts": ParagraphStyle(
            "Timestamp",
            parent=base["Normal"],
            fontName="Courier-Bold",
            fontSize=8.2,
            leading=11,
            textColor=ACCENT,
        ),
        "link": ParagraphStyle(
            "SourceLink",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=11,
            textColor=ACCENT,
        ),
        "checkbox": ParagraphStyle(
            "Checkbox",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=11,
            leading=13,
            textColor=ACCENT,
            alignment=1,
        ),
    }


def _load_thumbnail_flowable(recipe_dir: Path, filename: str, max_w: float, max_h: float) -> Image | None:
    if not filename:
        return None
    img_path = (recipe_dir / filename).resolve()
    if img_path.parent != recipe_dir.resolve() or not img_path.is_file():
        return None
    try:
        with PILImage.open(img_path) as im:
            rgb = im.convert("RGB")
            iw, ih = rgb.size
            if iw <= 0 or ih <= 0:
                return None
            scale = min(max_w / iw, max_h / ih)
            draw_w, draw_h = iw * scale, ih * scale
            buf = io.BytesIO()
            rgb.save(buf, format="JPEG", quality=85)
            buf.seek(0)
            return Image(buf, width=draw_w, height=draw_h)
    except Exception:
        return None


def _build_story(
    record: RecipeRecord,
    recipe_dir: Path,
    *,
    content_width: float,
    layout: PdfLayout,
    include_transcript: bool = True,
    include_notes: bool = True,
    include_thumbnail: bool = True,
) -> tuple[list, str]:
    styles = _build_styles()
    story: list = []

    title = (
        record.recipe.title
        if record.recipe and record.recipe.title
        else record.metadata.title or f"TikTok Recipe {record.id}"
    )

    meta_parts = []
    if record.metadata.uploader:
        meta_parts.append(f"@{_safe(record.metadata.uploader)}")
    if record.metadata.duration_string:
        meta_parts.append(f"Duration: {_safe(record.metadata.duration_string)}")
    if record.model_used:
        meta_parts.append(f"Model: {_safe(record.model_used)}")

    header_left: list = [Paragraph(_safe(title), styles["title"])]
    if meta_parts:
        header_left.append(Paragraph("  ·  ".join(meta_parts), styles["meta"]))
    if record.recipe and record.recipe.description:
        header_left.append(Paragraph(_safe(record.recipe.description), styles["desc"]))
    if record.source_url:
        header_left.append(
            Paragraph(
                f'<a href="{escape(record.source_url, {chr(34): "&quot;"})}" color="#c2410c">{_safe(record.source_url)}</a>',
                styles["link"],
            )
        )

    thumb = (
        _load_thumbnail_flowable(recipe_dir, record.metadata.local_thumbnail_filename, 1.35 * inch, 2.0 * inch)
        if include_thumbnail
        else None
    )
    if thumb is not None:
        thumb_col = 1.55 * inch
        header_tbl = Table(
            [[header_left, thumb]],
            colWidths=[content_width - thumb_col, thumb_col],
        )
        header_tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("ALIGN", (1, 0), (1, 0), "RIGHT"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("LEFTPADDING", (1, 0), (1, 0), 12),
                ]
            )
        )
        story.append(header_tbl)
    else:
        story.extend(header_left)

    story.append(Spacer(1, 6))

    # Stats bar
    if record.recipe:
        stats = [
            ("SERVINGS", record.recipe.servings),
            ("PREP TIME", record.recipe.prep_time),
            ("COOK TIME", record.recipe.cook_time),
            ("TOTAL TIME", record.recipe.total_time),
        ]
        stats = [(k, v) for k, v in stats if v]
        if stats:
            col_w = content_width / len(stats)
            cells = [
                [Paragraph(lbl, styles["stat_label"]), Paragraph(_safe(val), styles["stat_val"])]
                for lbl, val in stats
            ]
            stat_tbl = Table([cells], colWidths=[col_w] * len(stats))
            stat_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), SURFACE_MUTED),
                        ("BOX", (0, 0), (-1, -1), 0.7, BORDER_COLOR),
                        ("INNERGRID", (0, 0), (-1, -1), 0.5, BORDER_COLOR),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ]
                )
            )
            story.append(stat_tbl)
            story.append(Spacer(1, 6))

        # Ingredients
        if record.recipe.ingredients:
            story.append(Paragraph("Ingredients", styles["h2"]))
            story.append(HRFlowable(width="100%", thickness=0.75, color=BORDER_COLOR, spaceAfter=6))

            current_group = None
            group_rows: list[list] = []

            def flush_group():
                if not group_rows:
                    return
                ing_tbl = Table(group_rows, colWidths=[0.28 * inch, content_width - 0.28 * inch])
                ing_tbl.setStyle(
                    TableStyle(
                        [
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LEFTPADDING", (0, 0), (-1, -1), 2),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                            ("TOPPADDING", (0, 0), (-1, -1), 2.5),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
                            ("LINEBELOW", (0, 0), (-1, -2), 0.3, colors.HexColor("#ede7dd")),
                        ]
                    )
                )
                story.append(ing_tbl)
                group_rows.clear()

            for ing in record.recipe.ingredients:
                g = (ing.group or "").strip()
                if g and g != current_group:
                    flush_group()
                    current_group = g
                    story.append(Paragraph(_safe(g.upper()), styles["group"]))
                qty_unit = " ".join(p for p in [ing.quantity, ing.unit] if p).strip()
                line_html = (
                    f"<b>{_safe(qty_unit)}</b> {_safe(ing.item)}" if qty_unit else _safe(ing.item)
                )
                if ing.notes:
                    line_html += f' <font color="#5c534a">({_safe(ing.notes)})</font>'
                group_rows.append([CheckboxFlowable(8.5), Paragraph(line_html, styles["body"])])
            flush_group()

        # Equipment
        if record.recipe.equipment:
            eq_block = [
                Paragraph("Equipment", styles["h2"]),
                HRFlowable(width="100%", thickness=0.75, color=BORDER_COLOR, spaceAfter=5),
                Paragraph("  ·  ".join(_safe(e) for e in record.recipe.equipment), styles["body"]),
            ]
            story.append(KeepTogether(eq_block))

        # Step-by-step instructions
        if record.recipe.steps:
            story.append(Paragraph("Step-by-Step Instructions", styles["h2"]))
            story.append(HRFlowable(width="100%", thickness=0.75, color=BORDER_COLOR, spaceAfter=6))

            for step in record.recipe.steps:
                heading_parts = []
                if step.title:
                    heading_parts.append(_safe(step.title))
                if step.duration:
                    heading_parts.append(f'<font color="#5c534a" size="8.5">({_safe(step.duration)})</font>')
                if step.timestamp:
                    heading_parts.append(f'<font face="Courier-Bold" color="#c2410c" size="8.5">[{_safe(step.timestamp)}]</font>')

                step_body = []
                if heading_parts:
                    step_body.append(Paragraph("  ".join(heading_parts), styles["step_head"]))
                step_body.append(Paragraph(_safe(step.instruction), styles["body"]))

                badge_tbl = Table([[Paragraph(str(step.step_number), styles["step_num"])]], colWidths=[0.28 * inch])
                badge_tbl.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (0, 0), ACCENT),
                            ("TOPPADDING", (0, 0), (0, 0), 4),
                            ("BOTTOMPADDING", (0, 0), (0, 0), 4),
                            ("LEFTPADDING", (0, 0), (0, 0), 0),
                            ("RIGHTPADDING", (0, 0), (0, 0), 0),
                            ("VALIGN", (0, 0), (0, 0), "MIDDLE"),
                        ]
                    )
                )

                step_tbl = Table(
                    [[badge_tbl, step_body]],
                    colWidths=[0.4 * inch, content_width - 0.4 * inch],
                )
                step_tbl.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), SURFACE_MUTED),
                            ("BOX", (0, 0), (-1, -1), 0.5, BORDER_COLOR),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("TOPPADDING", (0, 0), (-1, -1), 7),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                            ("LEFTPADDING", (0, 0), (0, 0), 7),
                            ("RIGHTPADDING", (0, 0), (0, 0), 4),
                            ("LEFTPADDING", (1, 0), (1, 0), 6),
                            ("RIGHTPADDING", (1, 0), (1, 0), 10),
                        ]
                    )
                )
                block = [step_tbl, Spacer(1, 6)]
                story.append(KeepTogether(block))

        # Tips
        if record.recipe.tips:
            tips_block = [
                Paragraph("Tips", styles["h2"]),
                HRFlowable(width="100%", thickness=0.75, color=BORDER_COLOR, spaceAfter=5),
            ]
            for tip in record.recipe.tips:
                tips_block.append(Paragraph(f"•  {_safe(tip)}", styles["body"]))
                tips_block.append(Spacer(1, 2))
            story.append(KeepTogether(tips_block))

        # Missing / Assumed details
        if record.recipe.missing_or_assumed_details:
            miss_rows = [[Paragraph("•  " + _safe(n), styles["body_muted"])] for n in record.recipe.missing_or_assumed_details]
            miss_tbl = Table(miss_rows, colWidths=[content_width])
            miss_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), ACCENT_SOFT),
                        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#fdba74")),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(
                KeepTogether(
                    [
                        Paragraph("Details Not Explicitly Stated in Video", styles["h2"]),
                        miss_tbl,
                    ]
                )
            )

    # Personal notes
    if include_notes and record.notes.strip():
        notes_tbl = Table(
            [[Paragraph(_safe(record.notes).replace("\n", "<br/>"), styles["body"])]],
            colWidths=[content_width],
        )
        notes_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), SUCCESS_SOFT),
                    ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#86efac")),
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(KeepTogether([Paragraph("Personal Notes", styles["h2"]), notes_tbl]))

    # Verbatim Transcript
    if include_transcript and record.transcript_raw.strip():
        if layout == "multipage":
            story.append(PageBreak())
        else:
            story.append(Spacer(1, 10))

        story.append(Paragraph("Verbatim Transcript", styles["h2"]))
        if record.transcript_prompt:
            story.append(Paragraph(f'<i>Prompt: "{_safe(record.transcript_prompt)}"</i>', styles["body_muted"]))
            story.append(Spacer(1, 4))
        story.append(HRFlowable(width="100%", thickness=0.75, color=BORDER_COLOR, spaceAfter=6))

        if record.transcript_segments:
            tr_rows = []
            for seg in record.transcript_segments:
                text_html = f"<b>{_safe(seg.speaker)}:</b> {_safe(seg.text)}" if seg.speaker else _safe(seg.text)
                tr_rows.append([Paragraph(_safe(seg.timestamp), styles["ts"]), Paragraph(text_html, styles["body"])])
            tr_tbl = Table(tr_rows, colWidths=[0.68 * inch, content_width - 0.68 * inch])
            style_cmds = [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("LINEBELOW", (0, 0), (-1, -2), 0.25, colors.HexColor("#ede7dd")),
            ]
            for i in range(1, len(tr_rows), 2):
                style_cmds.append(("BACKGROUND", (0, i), (-1, i), SURFACE_MUTED))
            tr_tbl.setStyle(TableStyle(style_cmds))
            story.append(tr_tbl)
        else:
            story.append(Paragraph(_safe(record.transcript_raw).replace("\n", "<br/>"), styles["body"]))

    return story, title


def generate_recipe_pdf(
    record: RecipeRecord,
    recipe_dir: Path,
    *,
    layout: PdfLayout = "multipage",
    include_transcript: bool = True,
    include_notes: bool = True,
    include_thumbnail: bool = True,
) -> bytes:
    """Render a recipe record into either a multipage printable PDF or a single continuous PDF page."""
    buf = io.BytesIO()

    if layout == "continuous":
        page_w = 8.5 * inch
        side_margin = 0.6 * inch
        top_margin = 0.55 * inch
        bottom_margin = 0.55 * inch
        content_w = page_w - 2 * side_margin

        story, title = _build_story(
            record,
            recipe_dir,
            content_width=content_w,
            layout="continuous",
            include_transcript=include_transcript,
            include_notes=include_notes,
            include_thumbnail=include_thumbnail,
        )

        # Measure exact total content height using a scratch canvas before building the single tall page
        dummy_canv = canvas.Canvas(io.BytesIO(), pagesize=(page_w, 20000))
        total_h = 0.0
        avail_w = content_w
        prev_after = 0.0
        for flow in story:
            if isinstance(flow, PageBreak):
                continue
            space_before = float(getattr(flow, "getSpaceBefore", lambda: 0)() or 0)
            space_after = float(getattr(flow, "getSpaceAfter", lambda: 0)() or 0)
            if isinstance(flow, KeepTogether):
                inner_h = 0.0
                for sub in flow._content:
                    sub_before = float(getattr(sub, "getSpaceBefore", lambda: 0)() or 0)
                    sub_after = float(getattr(sub, "getSpaceAfter", lambda: 0)() or 0)
                    _sw, sh = sub.wrapOn(dummy_canv, avail_w, 20000)
                    inner_h += sub_before + sh + sub_after
                total_h += max(prev_after, space_before) + inner_h
                prev_after = space_after
            elif hasattr(flow, "wrapOn"):
                _w, h = flow.wrapOn(dummy_canv, avail_w, 20000)
                total_h += max(prev_after, space_before) + h
                prev_after = space_after
        total_h += prev_after
        # Small safety margin + PDF 200in max page height cap
        page_h = min(max(total_h + top_margin + bottom_margin + 0.65 * inch, 6.0 * inch), 198.0 * inch)

        def draw_continuous_accent(c: canvas.Canvas, doc):
            c.saveState()
            c.setFillColor(ACCENT)
            c.rect(0, doc.pagesize[1] - 6, doc.pagesize[0], 6, stroke=0, fill=1)
            c.setFont("Helvetica", 8)
            c.setFillColor(TEXT_MUTED)
            c.drawString(side_margin, 0.25 * inch, "TikTok Recipe Studio  ·  Continuous Layout")
            c.restoreState()

        # Rebuild story because Platypus mutates flowables during wrap()
        story_final, title = _build_story(
            record,
            recipe_dir,
            content_width=content_w,
            layout="continuous",
            include_transcript=include_transcript,
            include_notes=include_notes,
            include_thumbnail=include_thumbnail,
        )
        doc = SimpleDocTemplate(
            buf,
            pagesize=(page_w, page_h),
            leftMargin=side_margin,
            rightMargin=side_margin,
            topMargin=top_margin,
            bottomMargin=bottom_margin,
            title=title,
            author="TikTok Recipe Studio",
        )
        doc.build(story_final, onFirstPage=draw_continuous_accent, onLaterPages=draw_continuous_accent)
        return buf.getvalue()

    # Multipage US Letter layout for easy printing
    page_w, _page_h = letter
    side_margin = 0.65 * inch
    content_w = page_w - 2 * side_margin
    story, title = _build_story(
        record,
        recipe_dir,
        content_width=content_w,
        layout="multipage",
        include_transcript=include_transcript,
        include_notes=include_notes,
        include_thumbnail=include_thumbnail,
    )
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=side_margin,
        rightMargin=side_margin,
        topMargin=0.62 * inch,
        bottomMargin=0.68 * inch,
        title=title,
        author="TikTok Recipe Studio",
    )
    doc.build(
        story,
        canvasmaker=lambda *args, **kwargs: NumberedPrintCanvas(*args, recipe_title=title, **kwargs),
    )
    return buf.getvalue()
