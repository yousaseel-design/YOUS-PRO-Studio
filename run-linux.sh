#!/bin/sh
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm install || exit 1
node scripts/fetch-ffmpeg.mjs || echo "FFmpeg fetch failed; PATH ffmpeg will be used"
npm start
