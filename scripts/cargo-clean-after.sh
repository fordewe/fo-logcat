#!/bin/sh

"$@"
status=$?
cargo clean --manifest-path src-tauri/Cargo.toml
clean_status=$?

if [ "$status" -ne 0 ]; then
  exit "$status"
fi
exit "$clean_status"
