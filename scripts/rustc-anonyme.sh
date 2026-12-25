#!/bin/sh
# Ces programmes sont publics : les chemins de ce PC, donc mon nom, n'y sont pas écrits.
exec "$@" --remap-path-prefix="$HOME=/build"
