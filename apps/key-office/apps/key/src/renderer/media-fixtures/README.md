# Offline media fixture

`sample.webm` is a generated 12-second, silent 320×180 VP9 test pattern. It
contains no third-party footage or audio. Regenerate headlessly with:

```sh
ffmpeg -hide_banner -loglevel error -f lavfi -i 'testsrc2=size=320x180:rate=10' \
  -t 12 -c:v libvpx-vp9 -b:v 80k -an -y sample.webm
```

The specimen's inline SVG is original document content. Its colors deliberately
stay the same in light and dark mode. Neither fixture uses a live media service.
