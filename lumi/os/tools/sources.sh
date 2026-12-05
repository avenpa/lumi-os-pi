#!/bin/bash
# Collects the sources of the packages in the image, to satisfy the GPL/LGPL written source offer (os/legal/SOURCE-OFFER.txt):
#   os/tools/sources.sh <lockfile> <outdir>
# lockfile = "package=version" lines such as versions-pi.lock, or /usr/share/doc/lumi/packages.txt from an image (tab separated: name, version, architecture, source, source version).
# If the version is in a live repository (deb.debian.org, archive.raspberrypi.com) it is fetched from there, otherwise from snapshot.debian.org, and the sha is verified.
# Output: <outdir>/pool/ (source files), INDEX.tsv, FAILED.txt, SHA256SUMS. Files already downloaded are skipped (safe to rerun). Nothing is uploaded.
set -euo pipefail
[ $# = 2 ] && [ -r "$1" ] || { echo "사용: $0 <lockfile> <outdir>" >&2; exit 1; }
exec node "$(dirname "$(readlink -f "$0")")/sources.mjs" "$@"
