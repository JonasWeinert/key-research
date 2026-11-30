#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

audit() {
    package=$1
    forbidden=$2
    # Audit declared, direct implementation ownership.
    tree=$(cargo tree --locked --offline -p "$package" --depth 1 --edges normal,build --prefix none --format '{p}')
    violations=$(printf '%s\n' "$tree" | awk -v forbidden="$forbidden" '
        BEGIN { count = split(forbidden, denied, " ") }
        {
            for (i = 1; i <= count; i++) {
                if ($1 == denied[i]) {
                    print
                    break
                }
            }
        }
    ')
    if [ -n "$violations" ]; then
        echo "$package crosses a forbidden dependency boundary:" >&2
        printf '%s\n' "$violations" >&2
        exit 1
    fi
}

# Runtime-neutral domain crates cannot acquire platform, network or
# executable-plugin implementations.
neutral_forbidden="pdfium-render reqwest zed-reqwest wasmtime key-extension-wasm key-pdfium key-safe-http"
audit key-pdf-core "$neutral_forbidden"
audit key-pdf-runtime "$neutral_forbidden"

# Plugin packages are verified without executing anything.
audit key-extension-package "wasmtime key-extension-wasm reqwest zed-reqwest key-safe-http"

echo "Workspace dependency boundaries passed"
