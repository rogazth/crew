#!/bin/sh
# A `tailscale` for tests: how it is stands in files beside it. `state` (Running, Stopped, NeedsLogin), `https` and `operator`, there or not;
# `member`, who is signed in is no admin; `no-certificate`, its address does not open yet (crewd looks at that one);
# `web/<port>`, what a port opens; `leaves`, it doesn't wait for HTTPS; `silent`, it doesn't answer; `signed`, someone signed in; `calls`, what
# it was asked.
cd "$(dirname "$0")" || exit 1
echo "$*" >> calls
denied() {
  echo "Access denied: $1 access denied" >&2
  echo >&2
  echo "Use 'sudo tailscale $2'." >&2
  exit 1
}
sign() { echo '"AuthURL": "'"$(cat sign 2>/dev/null)"'",'; }
case "$*" in
"status --json --peers=false")
  [ -e silent ] && { echo "failed to connect to local tailscaled" >&2; exit 1; }
  certs=null; [ -e https ] && certs='["box.tail1.ts.net"]'
  may='"https": null'; [ -e member ] || may="$may"', "https://tailscale.com/cap/is-owner": null'
  echo '{"TUN": true, "BackendState": "'"$(cat state)"'",' "$(sign)" '"Self": {"UserID": 7, "DNSName": "box.tail1.ts.net.", "TailscaleIPs": ["100.64.0.1"], "CapMap": {'"$may"'}},
    "User": {"7": {"LoginName": "ana@example.com"}, "8": {"LoginName": "tagged-devices"}}, "CertDomains": '"$certs"'}' ;;
"serve status --json")
  web=""; tcp=""
  for file in web/*; do
    [ -e "$file" ] || continue
    port=$(basename "$file")
    web="$web${web:+,}\"box.tail1.ts.net:$port\": {\"Handlers\": {\"/\": {\"Proxy\": \"$(cat "$file")\"}, \"/other\": {\"Text\": \"hi\"}}}"
    tcp="$tcp${tcp:+,}\"$port\": {\"HTTPS\": true}"
  done
  [ -z "$web" ] && { echo null; exit 0; }
  echo "{\"TCP\": {$tcp}, \"Web\": {$web}}" ;;
"serve --bg --yes --https="*)
  [ -e operator ] || denied "serve config" "serve --bg $5"
  port=${4#--https=}
  if [ ! -e https ]; then
    echo "Serve is not enabled on your tailnet."
    echo "To enable, visit:"
    echo
    echo "         https://login.tailscale.com/f/serve?node=n1"
    echo
    [ -e leaves ] && exit 0
    while [ ! -e https ]; do sleep 0.02; done
    echo "Success."
  fi
  echo "$5" > "web/$port" ;;
"serve --yes --https="*" --set-path=/ off")
  [ -e operator ] || denied "serve config" "serve off"
  port=${3#--https=}
  rm "web/$port" ;;
"up")
  [ -e operator ] || denied "prefs write" "up"
  if [ "$(cat state)" = NeedsLogin ]; then
    printf '\nTo authenticate, visit:\n\n\thttps://login.tailscale.com/a/1\n\n' >&2
    while [ ! -e signed ]; do sleep 0.02; done
  fi
  echo Running > state ;;
"set --operator="*) touch operator ;;
*) echo "unknown: $*" >&2; exit 2 ;;
esac
