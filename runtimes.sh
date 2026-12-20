#!/bin/bash
# Download vendor ARM64 builds, checking pinned digests before extracting.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .cache/downloads
cd .cache/downloads
node=node-v24.24.0-darwin-arm64.tar.gz
dotnet=dotnet-runtime-8.0.34-osx-arm64.tar.gz
if [[ ! -f "$node" ]]; then
  curl --fail --location --retry 3 "https://nodejs.org/dist/v24.24.0/$node" -o "$node.part"
  mv "$node.part" "$node"
fi
if [[ ! -f "$dotnet" ]]; then
  curl --fail --location --retry 3 "https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.34/$dotnet" -o "$dotnet.part"
  mv "$dotnet.part" "$dotnet"
fi
echo "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14  $node" | shasum -a 256 -c -
echo "7f0eef5544daafc6e7674f86b2ac5291f59f1a060e5540c74be5f7fe8e76654297e8164e6cdc98e0c7a6bb76d9577578ec5452667077515380e5d45d9214d9d1  $dotnet" | shasum -a 512 -c -
mkdir -p ../runtime/node ../runtime/dotnet
tar -xzf "$node" -C ../runtime/node --strip-components 1 node-v24.24.0-darwin-arm64/{bin/node,LICENSE}
tar -xzf "$dotnet" -C ../runtime/dotnet
