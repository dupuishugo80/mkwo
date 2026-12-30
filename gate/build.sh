#!/usr/bin/env bash
# build.sh [compiler]: builds gate(.exe), by default with CC, else cc. Any mingw compiler gives the Windows program.
set -e; CC=${1:-${CC:-cc}}; case $CC in /*|?:*) ;; */*) CC=$PWD/$CC;; esac
cd "$(dirname "$0")"; N=pitstop; M=monocypher
case $CC in *mingw*) L="-static -lws2_32 -lbcrypt" O=gate.exe;; *) L=-lpthread O=gate;; esac
"$CC" -std=gnu11 -O2 -Wall -Wextra -I $N -I $M gate.c $N/net_session.c $N/net_proto.c $N/net_lobby.c $N/net_udp.c $M/monocypher.c -o $O $L
