#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -x .sdk/cargo/bin/cargo ]]; then
 export CARGO_HOME="$PWD/.sdk/cargo" RUSTUP_HOME="$PWD/.sdk/rustup" PATH="$PWD/.sdk/cargo/bin:$PATH"
fi
export CARGO_TARGET_DIR="$PWD/.cache/rust-target"
target=()
src="$CARGO_TARGET_DIR/release/studio"
host_src="$CARGO_TARGET_DIR/release/studio-host"
host="$(dirname "$2")/studio-host"
if [[ ${1:-} == windows ]]; then
 export PATH="$PWD/.sdk/mingw/bin:$PATH"
 export CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER=x86_64-w64-mingw32-clang
 host="$(dirname "$2")/Ambilight Studio.exe"
 target=(--target x86_64-pc-windows-gnullvm)
 src="$CARGO_TARGET_DIR/x86_64-pc-windows-gnullvm/release/studio.exe"
 host_src="$CARGO_TARGET_DIR/x86_64-pc-windows-gnullvm/release/studio-host.exe"
else
 cargo test --locked --manifest-path native/Cargo.toml
 if [[ $2 == .cache/dev/* ]]; then
  cargo test --locked --manifest-path native/Cargo.toml --bin studio-host --no-run --message-format=json |
   python3 -c 'import json,sys,shutil
for line in sys.stdin:
 item=json.loads(line)
 if item.get("executable"): shutil.copy2(item["executable"],".cache/dev/test-host")'
 fi
fi
cargo build --locked --manifest-path native/Cargo.toml --release ${target[@]+"${target[@]}"}
cp "$src" "$2"
cp "$host_src" "$host"
if [[ $1 != windows ]]; then "$2" --check-output; fi
