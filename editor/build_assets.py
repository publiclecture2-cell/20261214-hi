import argparse
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parent
PAGES = ("index.html", "manifest.json")
SUFFIXES = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".webp"}


def copy(source, destination):
    if not source.is_file() or source.is_symlink():
        raise ValueError(f"일반 파일이 필요합니다. {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)


def build(site, editor, examples, out):
    copy(site / "index.html", out / "index.html")
    for name in PAGES[1:]:
        if (site / name).is_file():
            copy(site / name, out / name)
    for folder in ("assets", "articles"):
        for path in (site / folder).rglob("*"):
            if path.suffix.lower() in SUFFIXES and not any(part.startswith('.') for part in path.relative_to(site).parts):
                copy(path, out / path.relative_to(site))
    for name in ("index.html", "login.html", "editor.js", "editor.css"):
        copy(editor / name, out / "_editor" / name)
    for number in range(1, 5):
        name = f"{number:02d}.png"
        copy(examples / name, out / "_editor" / "examples" / name)


def main():
    parser = argparse.ArgumentParser(description="Worker에 올릴 공개 페이지와 편집기 자산을 준비합니다.")
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--editor", type=Path, required=True)
    parser.add_argument("--examples", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "public")
    args = parser.parse_args()
    build(args.site, args.editor, args.examples, args.output)


if __name__ == "__main__":
    main()
