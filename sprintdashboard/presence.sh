#!/bin/sh
# Is someone at this desk? Shared by all displays; each has its own small
# <name>-presence.sh that calls this from cron on the spark host:
#
#   presence.sh <display name> <MAC address of the desk's network adapter>
#
# Checks whether that adapter answers on the office LAN, and writes the result
# to data/<name>/presence.json for the feeds. An adapter on the dock identifies
# the desk, not necessarily the laptop.
#
# Windows drops ping, but the ARP reply to the probe still confirms the
# address: REACHABLE after a probe means present; FAILED or no entry means gone.

PATH=/usr/sbin:/usr/bin:/sbin:/bin

NAME="$1"
MAC=$(printf '%s' "$2" | tr 'A-F' 'a-f')
case "$NAME" in ''|*[!a-z0-9-]*) echo "usage: presence.sh <display name> <MAC address>" >&2; exit 2 ;; esac
case "$MAC" in ??:??:??:??:??:??) ;; *) echo "not a MAC address: '$2'" >&2; exit 2 ;; esac
DEV="${DESK_DEV:-{{SPARK_LAN_INTERFACE}}}"
SUBNET="${DESK_SUBNET:-{{OFFICE_SUBNET}}}"
DATA="${DESK_DATA_DIR:-{{SPARK_DASHBOARD_DIR}}/data/$NAME}"
OUT="$DATA/presence.json"
LAST="$DATA/presence.last-ip"
mkdir -p "$DATA"

probe() { ping -c 1 -W 1 "$1" >/dev/null 2>&1; }

# IP of the desk adapter if the kernel confirmed it just now.
reachable_ip() {
  ip neigh show dev "$DEV" | awk -v m="$MAC" 'tolower($3) == m && $NF == "REACHABLE" { print $1; exit }'
}

found=""
last_ip=$(cat "$LAST" 2>/dev/null)
if [ -n "$last_ip" ]; then
  probe "$last_ip"
  sleep 6
  found=$(reachable_ip)
fi
if [ -z "$found" ]; then
  # Not at the last known address: DHCP may have moved it, so probe the
  # whole /24 once (about a second, all in parallel).
  i=1
  while [ "$i" -le 254 ]; do
    probe "$SUBNET.$i" &
    i=$((i + 1))
  done
  wait
  sleep 6
  found=$(reachable_ip)
fi

now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
if [ -n "$found" ]; then
  echo "$found" > "$LAST"
  json="{\"atDesk\": true, \"ip\": \"$found\", \"mac\": \"$MAC\", \"checkedAt\": \"$now\"}"
else
  json="{\"atDesk\": false, \"ip\": null, \"mac\": \"$MAC\", \"checkedAt\": \"$now\"}"
fi
printf '%s\n' "$json" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
