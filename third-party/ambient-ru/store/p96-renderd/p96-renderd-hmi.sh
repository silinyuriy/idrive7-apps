#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-renderd. See NOTICE.
#
# p96-renderd-hmi.sh [--build] DIR OUT - the whole-screen page template of p96-renderd (mgu-store PR 382's
# LT_State_A4A_StockExchange, for our own ivi surface), beside the Store renderer's page box template.
#
# DIR holds hmi_template.js and p96-renderd.conf (default: this script's directory); OUT keeps the template made for
# this HmiMain3D (default: hmi beside DIR, DIR being <root>/current).
#
# --build (the install runs it: component.json postInstall) makes the template from the installed HmiMain3D for the
# conf's embed_full_surface_id, unless OUT holds it for this stamp already (that binary, the generator and the id).
# The generator runs at nice 19 for at most 120 s; a failure leaves no template, and the apps draw as before.
#
# At boot (p96-renderd-hmi.service, after mgu-render-hmi.service and before the HMI) it mounts nothing of its own: the
# HMI loads one widget directory, and a second mount over it would hide the Store renderer's template, the Store's own
# page with it. It copies its template into the Store renderer's copy of the widgets (/run/mgu-render/hmi-widget, the
# directory mounted over the HMI's), and only when
#   - that copy is mounted (the Store renderer put its page box template in this boot), and
#   - it holds no whole-screen template yet (a Store renderer with PR 382 has its own: then that one serves it), and
#   - the HMI came up healthy the last times with ours (two starts in a row without that and ours stays out until it
#     is made again: a new HmiMain3D or p96-renderd version).
# Then the marker tells p96-renderd the template is there, with its layout, surface and box (pages.h).
DIR=${1:-$(dirname "$0")}
MODE=boot
if [ "$1" = --build ]; then MODE=build; shift; DIR=${1:-$(dirname "$0")}; fi
OUT=${2:-$(dirname "$DIR")/hmi}
HMI=${P96_HMI:-/usr/bin/HmiMain3D}
WIDGETS=${P96_WIDGETS:-/mnt/dataro/data/hmi/bmw/widget}
RUN=${P96_STORE_RUN:-/run/mgu-render/hmi-widget}
MARKER=${P96_MARKER:-/run/p96-renderd-hmi/hmi-template}
NODE=${P96_NODE:-node}
LIMIT=${P96_LIMIT:-120}
NAME=A4A_StockExchange
FILE=LT_State_$NAME.pbw
MAX=2

fid=$(sed -n 's/^[[:space:]]*embed_full_surface_id[[:space:]]*=[[:space:]]*\([0-9A-Fa-fx]*\).*/\1/p' \
	"$DIR/p96-renderd.conf" 2>/dev/null | tail -n 1)
fid=${fid:-0x50390501}

# at boot every exit leaves one line in $OUT/boot (time, then why), so the app report can say where it stopped;
# no file there after a boot means the unit never ran
say() {
	echo "p96-renderd-hmi: $1"
	[ "$MODE" = boot ] && [ -d "$OUT" ] && echo "$(date +%s) $1" > "$OUT/boot" 2>/dev/null
	:
}
if [ "$MODE" = boot ]; then
	rm -f "$MARKER"
	mkdir -p "$(dirname "$MARKER")"
fi
[ -e "$HMI" ] || { say "no HmiMain3D"; exit 0; }   # iDrive 8: no HmiMain3D, no page templates
stamp="$(stat -L -c '%s %Y' "$HMI") $(md5sum < "$DIR/hmi_template.js" | cut -d' ' -f1) $fid"

if [ "$MODE" = build ]; then
	if [ "$(cat "$OUT/stamp" 2>/dev/null)" = "$stamp" ] && [ -s "$OUT/$FILE" ]; then
		echo "p96-renderd-hmi: template already made for this HmiMain3D"
		exit 0
	fi
	NEW=$OUT.new
	rm -rf "$NEW"
	mkdir -p "$NEW"
	"$NODE" "$DIR/hmi_template.js" --hmi "$HMI" --only full --full-surface-id "$fid" --out "$NEW" >/dev/null 2>"$NEW/log" &
	gen=$!
	renice -n 19 -p $gen >/dev/null 2>&1 || :
	( sleep "$LIMIT"; kill $gen 2>/dev/null ) </dev/null >/dev/null 2>&1 &
	timer=$!
	wait $gen
	rc=$?
	kill $timer 2>/dev/null
	if [ $rc -ne 0 ] || [ ! -s "$NEW/$FILE" ] || [ ! -s "$NEW/boxes" ]; then
		echo "p96-renderd-hmi: no whole-screen template ($rc): $(head -c 200 "$NEW/log" 2>/dev/null)"
		rm -rf "$NEW"
		exit 0
	fi
	echo "$stamp" > "$NEW/stamp"
	chmod 0755 "$NEW" && chmod 0644 "$NEW"/*
	rm -rf "$OUT"
	mv "$NEW" "$OUT"
	echo "p96-renderd-hmi: $FILE made (surface $fid)"
	exit 0
fi

# ---- boot ----
if [ ! -s "$OUT/$FILE" ]; then
	say "no template made at install"
	exit 0
fi
if [ "$(cat "$OUT/stamp" 2>/dev/null)" != "$stamp" ]; then
	say "stamp differs: made for [$(cat "$OUT/stamp" 2>/dev/null)], now [$stamp]"
	exit 0
fi
if [ ! -d "$RUN" ]; then
	say "no Store widget copy ($RUN)"
	exit 0
fi
if ! grep -q " $WIDGETS " /proc/self/mountinfo 2>/dev/null && ! grep -q " $WIDGETS " /proc/mounts 2>/dev/null; then
	say "the Store widget copy is not mounted over $WIDGETS"
	exit 0
fi
if [ -e "$RUN/$FILE" ]; then
	say "the Store renderer has its own whole-screen template: ours stays out"
	exit 0
fi
N=$OUT/strikes
n=$(cat "$N" 2>/dev/null || echo 0)
case $n in ''|*[!0-9]*) n=0 ;; esac
if [ "$n" -ge $MAX ]; then
	say "left out: the HMI did not come up healthy with it $MAX times in a row"
	exit 0
fi
echo $((n + 1)) > "$N"
cp "$OUT/$FILE" "$RUN/$FILE" && chmod 0644 "$RUN/$FILE" || { rm -f "$RUN/$FILE"; say "copy into $RUN failed"; exit 0; }
cp "$OUT/boxes" "$MARKER.tmp" && mv -f "$MARKER.tmp" "$MARKER" || { say "marker not written"; exit 0; }
say "added (surface $fid)"
# the same HMI process running for a minute, checked two minutes after the start, clears the strike
( sleep 60; p=$(pidof HmiMain3D | cut -d' ' -f1); sleep 60
  [ -n "$p" ] && [ "$(pidof HmiMain3D | cut -d' ' -f1)" = "$p" ] && echo 0 > "$N"
) </dev/null >/dev/null 2>&1 &
exit 0
