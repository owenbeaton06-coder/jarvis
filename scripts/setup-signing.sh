#!/bin/sh
# One-time setup: a local code-signing certificate for JARVIS builds on this Mac.
#
# Why: macOS remembers privacy permissions (Calendar, Reminders, Microphone) per app identity.
# Unsigned (ad-hoc) builds get a new identity on every rebuild, so permissions keep resetting.
# Signing every build with the same certificate keeps one stable identity.
#
# This creates a self-signed certificate named "JARVIS Local Signing" in your login keychain,
# usable only for code signing. It is not an Apple Developer ID: other Macs will still warn
# about the app. Remove it any time in Keychain Access (search "JARVIS Local Signing").
set -e
NAME="JARVIS Local Signing"
if security find-identity -p codesigning | grep -q "\"$NAME\""; then
  echo "\"$NAME\" already exists. Nothing to do."
  exit 0
fi
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
cat > "$W/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
O = JARVIS (this Mac only)
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$W/key.pem" -out "$W/cert.pem" -days 3650 -config "$W/cert.cnf" 2>/dev/null
PASS=$(openssl rand -hex 12)
openssl pkcs12 -export -inkey "$W/key.pem" -in "$W/cert.pem" -name "$NAME" -out "$W/id.p12" -passout "pass:$PASS" 2>/dev/null
security import "$W/id.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$PASS" -T /usr/bin/codesign
echo
echo "macOS will now ask you to trust this certificate for code signing (enter your Mac password)."
security add-trusted-cert -p codeSign -k "$HOME/Library/Keychains/login.keychain-db" "$W/cert.pem"
echo
security find-identity -p codesigning | grep "$NAME" && echo "Done. Rebuild JARVIS; from now on its permissions survive rebuilds."
