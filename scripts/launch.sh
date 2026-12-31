#!/bin/bash
# SPDX-License-Identifier: MIT
# Deploys Rovelend to X Layer mainnet with launch limits.
# Makes two new wallets if they do not exist: "rovelend-admin" deploys and administers, "rovelend-guardian" can only pause
# and lower limits. Both are encrypted files on this computer. Only cast and forge ever see the passwords.
set -euo pipefail
cd "$(dirname "$0")/../contracts"
KEYS="${ROVE_KEYS:-$HOME/.foundry/keystores}"
RPC="${XLAYER_RPC_URL:-https://rpc.xlayer.tech}"
OUT=../keeper/deployments
RAW=$OUT/xlayer-raw.json
MIN_WEI=3000000000000000 # 0.003 OKB
mkdir -p "$KEYS" "$OUT"

if [ -e "$RAW" ] || [ -e "$OUT/xlayer.json" ]; then echo "A deployment file exists already. Not deploying twice."; exit 1; fi
[ "$(cast chain-id --rpc-url "$RPC")" = 196 ] || { echo "Not X Layer mainnet."; exit 1; }

wallet() { # name, purpose: sets ADDRESS
  local known="$OUT/$1.address"
  if [ ! -e "$KEYS/$1" ]; then
    rm -f "$known"
    echo; echo "NEW WALLET: $1 ($2). Choose a password and write it down. Nobody can reset it."
    cast wallet new "$KEYS" "$1" > /dev/null
  fi
  if [ ! -e "$known" ]; then
    echo "Enter the password of $1 once more, as a check."
    until ADDRESS=$(cast wallet address --keystore "$KEYS/$1"); do echo "Wrong password. Try again (Ctrl-C to stop)."; done
    echo "$ADDRESS" > "$known"
  fi
  ADDRESS=$(cat "$known")
}
wallet rovelend-admin "deploys and administers"; ADMIN=$ADDRESS
wallet rovelend-guardian "can only pause"; GUARDIAN=$ADDRESS
[ "$ADMIN" != "$GUARDIAN" ] || { echo "The two wallets must differ."; exit 1; }

echo; echo "ADMIN    $ADMIN"; echo "GUARDIAN $GUARDIAN"
enough() { python3 -c "import sys; sys.exit(int(sys.argv[1]) < $MIN_WEI)" "$(cast balance "$ADMIN" --rpc-url "$RPC" || echo 0)"; }
if ! enough; then
  echo; echo "Send 0.01 OKB on X Layer to the ADMIN address above. Waiting ..."
  until enough; do sleep 5; done
fi
echo "Funded. Simulating first, then forge asks for the rovelend-admin password. That one deploys."
export ROVE_ADMIN="$ADMIN" ROVE_GUARDIAN="$GUARDIAN"
unset ROVE_OPERATOR
if ! forge script script/DeployMainnet.s.sol --rpc-url "$RPC" --keystore "$KEYS/rovelend-admin" --sender "$ADMIN" --broadcast --slow; then
  # The file is written while simulating, so it says nothing about what is on chain.
  [ -e "$RAW" ] && mv "$RAW" "$RAW.failed"
  echo "FAILED. Do not run again before checking what was sent."; exit 1
fi
node ../keeper/src/import-main.ts
echo "DEPLOYED"
