#!/bin/bash
# One local identity for all Ambilight Studio builds on this Mac.
set -euo pipefail
umask 077
name='Ambilight Studio Local Code Signing'
keychain="$HOME/Library/Keychains/login.keychain-db"
dir="$HOME/Library/Application Support/Ambilight Studio"
mkdir -p "$dir"
pin="$dir/signing.sha1"
if [[ -e "$pin" ]]; then
    echo "Signing is already configured. Refusing to replace the identity."
    exit 1
fi
if security find-certificate -c "$name" "$keychain" >/dev/null 2>&1; then
    echo "An Ambilight Studio certificate already exists. Restore its fingerprint instead of replacing it."
    exit 1
fi
tmp=$(mktemp -d)
trap 'rm -f "$tmp/key.pem" "$tmp/cert.pem" "$tmp/identity.p12"; rmdir "$tmp"' EXIT
openssl req -new -x509 -newkey rsa:3072 -nodes -days 7300 -sha256 \
    -subj "/CN=$name" -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" \
    -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
# A random, single-use password protects the transient PKCS#12 file.
password=$(openssl rand -hex 32)
openssl pkcs12 -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -name "$name" \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
    -out "$tmp/identity.p12" -passout stdin <<<"$password"
security import "$tmp/identity.p12" -k "$keychain" -f pkcs12 -x -T /usr/bin/codesign -P "$password"
openssl x509 -in "$tmp/cert.pem" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d : > "$pin"
echo "Ambilight Studio local signing identity created."
