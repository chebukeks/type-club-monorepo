"""Bounded CSV and XLSX interchange for owner-managed member imports."""
import csv
from io import BytesIO, StringIO
from typing import Literal
from zipfile import ZipFile

from fastapi import HTTPException, Response
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

Mode = Literal["invite", "register"]
Format = Literal["csv", "xlsx"]
MAX_BYTES = {"csv": 65536, "xlsx": 1024 * 1024}
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def columns(mode: Mode):
    return ["nickname", "email"] + (["password"] if mode == "register" else [])


def spreadsheet(content: bytes):
    with ZipFile(BytesIO(content)) as archive:
        files = archive.infolist()
        if len(files) > 128 or sum(f.file_size for f in files) > 4 * 1024 * 1024:
            raise ValueError
    book = load_workbook(BytesIO(content), read_only=True, data_only=False, keep_links=False)
    try:
        if len(book.worksheets) != 1:
            raise ValueError
        sheet = book.worksheets[0]
        sheet.reset_dimensions()
        for number, row in enumerate(sheet.iter_rows(), 1):
            if number > 51:
                raise ValueError
            values = []
            for cell in row:
                if cell.value is not None and (cell.data_type != "s" or not isinstance(cell.value, str)):
                    raise HTTPException(422, f"text:{number}")
                values.append(cell.value or "")
            while values and values[-1] == "":
                values.pop()
            yield values
    finally:
        book.close()


def parse(content: bytes, fmt: Format, mode: Mode):
    try:
        if fmt == "csv":
            text = content.decode("utf-8-sig")
            rows = csv.reader(StringIO(text, newline=""), delimiter=";" if text.startswith("nickname;") else ",", strict=True)
        else:
            rows = spreadsheet(content)
        header = columns(mode)
        if next(rows, []) != header:
            raise ValueError
        records = []
        for number, row in enumerate(rows, 2):
            if number > 51:
                raise ValueError
            if len(row) != len(header) or not all(row):
                raise HTTPException(422, f"fields:{number}")
            records.append(row)
        if not records:
            raise ValueError
        return records
    except HTTPException:
        raise
    except Exception:
        # Never echo parser diagnostics or cell values, including passwords.
        raise HTTPException(422, "format") from None


def download(fmt: Format, name: str, header: list[str], rows=(), status=200):
    if fmt == "csv":
        out = StringIO(newline="")
        writer = csv.writer(out)
        writer.writerow(header)
        for row in rows:
            writer.writerow(["'" + v if v.startswith(("=", "+", "-", "@")) else v for v in row])
        content = out.getvalue().encode("utf-8-sig")
        mime = "text/csv"
    else:
        book = Workbook()
        sheet = book.active
        sheet.title = name
        sheet.append(header)
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="244DA3")
            col = sheet.column_dimensions[get_column_letter(cell.column)]
            col.width = 75 if cell.value == "url" else 32
            col.number_format = "@"
        sheet.freeze_panes = "A2"
        for row in rows:
            sheet.append(row)
            for cell in sheet[sheet.max_row]:
                cell.data_type = "s"
        buffer = BytesIO()
        book.save(buffer)
        content = buffer.getvalue()
        mime = XLSX_MIME
    return Response(content, status_code=status, media_type=mime, headers={
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f'attachment; filename="{name}.{fmt}"',
    })
