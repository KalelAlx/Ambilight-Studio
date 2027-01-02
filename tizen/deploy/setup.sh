#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export NUGET_PACKAGES="$PWD/.sdk/nuget"
"${DOTNET:-dotnet}" restore tizen/dotnet/AmbilightTV.csproj --source https://api.nuget.org/v3/index.json
