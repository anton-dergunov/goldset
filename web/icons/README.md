# Icons

`goldset.svg` is original artwork made for goldset (2026-12-07), dedicated to the public domain (CC0): reuse it freely. The PNGs are rendered from it:

```sh
rsvg-convert -w 512 -h 512 goldset.svg -o icon-512.png       # also the maskable icon; content sits in the safe zone
rsvg-convert -w 192 -h 192 goldset.svg -o icon-192.png
rsvg-convert -w 180 -h 180 goldset.svg -o apple-touch-icon.png
rsvg-convert -w 32 -h 32 goldset.svg -o favicon-32.png
```
