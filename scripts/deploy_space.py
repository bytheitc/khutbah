"""Deploy the web app to a Hugging Face Space (Docker SDK).

    uv run hf auth login                       # once, with a token that can write
    uv run python scripts/deploy_space.py      # -> https://huggingface.co/spaces/<you>/khutbah
    uv run python scripts/deploy_space.py --space org/name --model medium

The Space builds the repository's Dockerfile on Hugging Face's machines. Only
what the image needs is uploaded. The README gets the Space's settings block
in front; the copy in this repository is left as it is.
"""

from __future__ import annotations

import argparse
import pathlib
import subprocess

from huggingface_hub import CommitOperationAdd, CommitOperationDelete, HfApi

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILES = ["Dockerfile", ".dockerignore", "pyproject.toml", "LICENSE"]

HEADER = """---
title: khutbah
emoji: 📖
colorFrom: green
colorTo: yellow
sdk: docker
app_port: 8000
license: mit
short_description: Restore the Qur'an quoted in khutbah transcripts
---

"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--space", help="owner/name (default: <you>/khutbah)")
    p.add_argument("--model", help="Whisper model to bake in (default: the Dockerfile's)")
    p.add_argument("--private", action="store_true")
    args = p.parse_args()

    api = HfApi()
    space = args.space or f"{api.whoami()['name']}/khutbah"
    api.create_repo(space, repo_type="space", space_sdk="docker", private=args.private, exist_ok=True)

    paths = FILES + [str(f.relative_to(ROOT)) for f in sorted((ROOT / "khutbah").rglob("*"))
                     if f.is_file() and "__pycache__" not in f.parts]
    ops = [CommitOperationAdd(path, str(ROOT / path)) for path in paths]
    ops.append(CommitOperationAdd("README.md", (HEADER + (ROOT / "README.md").read_text(encoding="utf-8")).encode()))
    # Remove anything uploaded before that no longer exists here.
    keep = set(paths) | {"README.md", ".gitattributes"}
    ops += [CommitOperationDelete(f) for f in api.list_repo_files(space, repo_type="space") if f not in keep]

    rev = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    api.create_commit(space, ops, repo_type="space", commit_message=f"Deploy {rev or 'working tree'}")
    if args.model:
        api.add_space_variable(space, "WHISPER_MODEL", args.model)  # exposed as a build arg
    print(f"https://huggingface.co/spaces/{space}")


if __name__ == "__main__":
    main()
