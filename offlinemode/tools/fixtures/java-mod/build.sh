#!/bin/sh
# Compiles the fixture against the official game jar, as a mod author would.
# Usage: build.sh <mindustry.jar> <output.jar>
set -e
game=$(realpath "$1"); out=$(realpath -m "$2"); cd "$(dirname "$0")"
classes=$(mktemp -d)
javac --release 17 -nowarn -cp "$game" -d "$classes" src/fixture/*.java
mkdir -p "$(dirname "$out")"
jar --create --file "$out" mod.hjson bundles content -C "$classes" .
rm -r "$classes"
