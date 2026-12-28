"""يبني قائمة الطلاب المنشورة من قاعدة التصحيح الآلي (ورقة: قاعدة التصحيح الآلي).

التشغيل:
  python scripts/build_students.py "C:\\path\\to\\students.xlsx"

يُنتج public/data/students.json، وهو المصدر الوحيد الذي يقرأه الخادم عند أول تشغيل.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "data" / "students.json"


def clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="بناء قائمة الطلاب من ملف Excel")
    parser.add_argument("input", type=Path, help="مسار ملف .xlsx")
    args = parser.parse_args()

    source = args.input.expanduser().resolve()
    if not source.is_file():
        print(f"الملف غير موجود: {source}", file=sys.stderr)
        return 1

    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    workbook = openpyxl.load_workbook(source, data_only=True, read_only=True)
    if "قاعدة التصحيح الآلي" not in workbook.sheetnames:
        print("الورقة المطلوبة «قاعدة التصحيح الآلي» غير موجودة.", file=sys.stderr)
        return 1
    sheet = workbook["قاعدة التصحيح الآلي"]
    rows = list(sheet.iter_rows(values_only=True))
    if not rows or clean(rows[0][0]) != "الاسم" or clean(rows[0][1]) != "الصف":
        print("ترويسة الملف غير متوقعة؛ يجب أن تكون الأعمدة: الاسم، الصف.", file=sys.stderr)
        return 1

    students: list[dict[str, object]] = []
    problems: list[str] = []
    for index, row in enumerate(rows[1:], start=2):
        name = clean(row[0] if row else "")
        class_name = clean(row[1] if len(row or ()) > 1 else "")
        if not name and not class_name:
            continue
        match = re.fullmatch(r"ثاني متوسط\s*-\s*([1-9])", class_name)
        if not name or not match:
            problems.append(f"الصف {index}: الاسم أو الصف غير مكتمل ({name!r} / {class_name!r})")
            continue
        students.append(
            {
                "id": f"S{len(students) + 1:03d}",
                "name": name,
                "className": f"ثاني متوسط - {match.group(1)}",
                "classNumber": int(match.group(1)),
                "row": index,
            }
        )

    names = Counter(s["name"] for s in students)
    duplicates = [n for n, count in names.items() if count > 1]
    if duplicates:
        problems.append("أسماء مكررة تحتاج تمييزًا: " + "، ".join(duplicates))

    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 2
    if not students:
        print("لا توجد أسماء طلاب في الملف.", file=sys.stderr)
        return 1

    for student in students:
        student.pop("row", None)

    payload = {
        "school": "مدرسة محمد الراشد المتوسطة",
        "academicYear": "1448هـ",
        "grade": "الصف الثاني المتوسط",
        "source": {
            "file": source.name,
            "sheet": "قاعدة التصحيح الآلي",
            "sha256": digest,
        },
        "count": len(students),
        "classes": sorted({int(s["classNumber"]) for s in students}),
        "students": students,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    counts = Counter(s["className"] for s in students)
    print(f"تمت كتابة {len(students)} طالبًا في {OUTPUT.relative_to(ROOT)}")
    for class_name, count in sorted(counts.items(), key=lambda kv: int(kv[0].rsplit(" ", 1)[1])):
        print(f"  {class_name}: {count}")
    print(f"بصمة المصدر: {digest[:16]}…")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
