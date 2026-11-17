#!/usr/bin/env bash
# Builds portable Recall for Linux: dist/Recall-portable-linux.tar.gz, which unpacks to Recall/ with the app
# (Recall/Recall), portable.txt, data/ and Notes/. Everything Recall stores stays in that folder.
# Run from anywhere:  bash packaging/build-linux.sh
# The app runs on Linux with the same or a newer glibc than the build machine (build on the oldest distro you support).
set -euo pipefail
cd "$(dirname "$0")/.."

PY=${PYTHON:-python3}
[ -d .venv-linux ] || "$PY" -m venv .venv-linux
py=.venv-linux/bin/python
"$py" -m pip install --upgrade pip
"$py" -m pip install -r requirements.txt -r packaging/requirements-desktop.txt
# rapidocr also pulls in opencv-python; both install into cv2/, so keep just the headless one (no libGL needed)
"$py" -m pip uninstall -y opencv-python
"$py" -m pip install --force-reinstall --no-deps opencv-python-headless
# The search models ship inside the app, which never downloads anything
[ -d models ] && [ -n "$(ls -A models)" ] || "$py" -m recall.fetch_models
"$py" -m PyInstaller --noconfirm --clean packaging/recall.spec

rm -rf dist/portable
mkdir -p dist/portable
cp -a dist/Recall dist/portable/Recall
cp -a packaging/portable/. dist/portable/Recall/
mkdir -p dist/portable/Recall/data
tar -C dist/portable -czf dist/Recall-portable-linux.tar.gz Recall
echo "Built dist/Recall-portable-linux.tar.gz"
