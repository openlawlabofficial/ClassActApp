#!/bin/sh
# Runs a command with no network but loopback (a new Linux network
# namespace), to prove the packaged app works offline:
#   sudo scripts/desktop/offline.sh node scripts/desktop/packaged-e2e.mjs --app release/linux-unpacked/classact
# Needs root (or CAP_SYS_ADMIN) and python3 (to bring loopback up without iproute2).
set -e
exec unshare --net -- sh -c '
python3 - <<"PY"
import fcntl, socket, struct
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
flags = struct.unpack("16sH", fcntl.ioctl(s, 0x8913, struct.pack("16sH", b"lo", 0)))[1]
fcntl.ioctl(s, 0x8914, struct.pack("16sH", b"lo", flags | 1))
PY
exec "$@"' offline "$@"
