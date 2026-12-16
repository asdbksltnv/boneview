#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ ! -x .venv/bin/python ]; then
    found=""
    for candidate in python3.12 python3.11 python3; do
        if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys;assert (3,11)<=sys.version_info[:2]<=(3,12)' 2>/dev/null; then
            found="$candidate"
            break
        fi
    done
    if [ -z "$found" ]; then
        echo "Please install Python 3.12 and relaunch. With Homebrew, run brew install python@3.12"
        exit 1
    fi
    "$found" -m venv .venv
fi
if ! cmp -s requirements.txt .venv/boneview-installed.txt; then
    echo "First run — installing local imaging dependencies. Internet is needed for setup."
    .venv/bin/python -m pip install --only-binary=:all: -r requirements.txt
    cp requirements.txt .venv/boneview-installed.txt
fi
exec .venv/bin/python app.py "$@"
