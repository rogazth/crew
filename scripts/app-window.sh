#!/bin/bash
# The native window for the code and the runtime on another machine, where
# `npm run app:host` runs. It is read from there, so this computer has no checkout:
#
#   bash <(ssh <host> cat crew/scripts/app-window.sh) <host>
#
# It copies what Electron runs from the host and carries the page and crewd over
# ssh. When the host has something new it copies it again: a new crewd reloads
# the window, as in `npm run app`, and new Electron code opens it again.
# macOS's own bash is 3.2, which this keeps to.
set -u

host="${1:-}"
case "$host" in "" | -*) echo "usage: app-window.sh <ssh host>" >&2; exit 2 ;; esac
home="$HOME/.crew-dev"
dir="$home/window"
port="${CREW_PORT:-1420}"
crewd_port=17881 # scripts/app-host.mjs
proxy_port=17882 # crewd's own, by which the host's localhost opens in the window's browser
umask 077

fail() { echo "crew: $*" >&2; exit 1; }

# What the host stopped sending must not stay: a machine's token, once it runs without --installed.
pull() { rm -f "$dir/remote-tokens.json"; ssh "$host" 'cd .crew-dev/window && tar -cf - .' | tar -C "$dir" -xf -; }

for taken in "$port" "$crewd_port" "$proxy_port"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$taken") 2>/dev/null; then fail "port $taken is in use here: is this window already open?"; fi
done
mkdir -p "$dir"
rm -f "$dir/port"
pull
[ -s "$dir/port" ] || fail "nothing to open on $host: run \`npm run app:host\` in its checkout"
page="$(cat "$dir/port")"

# Electron, once per version, checked against the sums its npm package carries.
version="$(cat "$dir/electron-version")"
case "$(uname -s)" in
  Darwin) os=darwin; binary=Electron.app/Contents/MacOS/Electron ;;
  *) os=linux; binary=electron ;;
esac
case "$(uname -m)" in arm64 | aarch64) arch=arm64 ;; *) arch=x64 ;; esac
electron="$home/electron/$version"
if [ ! -x "$electron/$binary" ]; then
  zip="electron-v$version-$os-$arch.zip"
  echo "crew: downloading Electron $version, only this once"
  rm -rf "$electron.new"
  mkdir -p "$electron.new"
  curl -fL --progress-bar -o "$electron.zip" "https://github.com/electron/electron/releases/download/v$version/$zip" || fail "could not download $zip"
  want="$(sed -n "s/.*\"$zip\": \"\([0-9a-f]*\)\".*/\1/p" "$dir/electron-checksums.json")"
  got="$( (shasum -a 256 "$electron.zip" || sha256sum "$electron.zip") 2>/dev/null | cut -d' ' -f1)"
  [ -n "$want" ] && [ "$want" = "$got" ] || fail "$zip is not the file Electron published"
  unzip -q "$electron.zip" -d "$electron.new" || fail "could not unpack $zip"
  rm -rf "$electron" "$electron.zip"
  mv "$electron.new" "$electron"
fi

app=
tunnel=
work="$(mktemp -d)"
cleanup() {
  trap - EXIT
  [ -n "$app" ] && kill "$app" 2>/dev/null
  [ -n "$tunnel" ] && kill "$tunnel" 2>/dev/null
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP

# One ssh carries the ports and says each time the host has something new. It
# opens again when it drops (the laptop slept); the page then reloads by itself.
# A connection of its own: a shared one would keep the ports after this ends.
connect() {
  local ssh=
  trap 'kill "$ssh" 2>/dev/null; exit' TERM
  while :; do
    ssh -o ControlMaster=no -o ControlPath=none -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=2 \
      -L "127.0.0.1:$port:127.0.0.1:$page" -L "127.0.0.1:$crewd_port:127.0.0.1:$crewd_port" -L "127.0.0.1:$proxy_port:127.0.0.1:$proxy_port" \
      "$host" 'exec tail -n 1 -F .crew-dev/window/stamp 2>/dev/null' &
    ssh=$!
    wait "$ssh"
    sleep 2
  done
}
mkfifo "$work/news"
connect >"$work/news" &
tunnel=$!
exec 3<"$work/news"

launch() {
  # A profile of its own, so it runs beside this computer's `npm run app`.
  env -u ELECTRON_RUN_AS_NODE -u CREW_RUST_WATCH CREW_PORT="$port" CREW_CDP_PORT="${CREW_CDP_PORT:-$((port + 8000))}" CREW_USER_DATA="$home/window-data" \
    "$electron/$binary" "$dir" 3<&- &
  app=$!
}

shell=
seen=
while :; do
  # Bash 3.2 does not tell a timeout from the end; the tunnel never ends.
  if read -r -t 1 now started <&3 && [ "$now $started" != "$seen" ]; then
    # The first says what was just copied, unless the host moved on meanwhile: copying again is cheap.
    pull || continue
    # The token of the host's installed Crew (app:host --installed), where Electron keeps its machines' tokens.
    if [ -s "$dir/remote-tokens.json" ]; then
      mkdir -p "$home/window-data"
      cp "$dir/remote-tokens.json" "$home/window-data/remote-tokens.json"
    fi
    seen="$now $started"
    if [ "$now" != "$shell" ]; then
      if [ -n "$app" ]; then
        echo "crew: electron changed on $host, opening the window again"
        kill "$app" 2>/dev/null
        wait "$app" 2>/dev/null
      fi
      shell="$now"
      launch
      echo "crew: the window is open on $host's code; close it or press Ctrl+C to end"
    fi
  fi
  [ -z "$app" ] || kill -0 "$app" 2>/dev/null || exit 0
done
