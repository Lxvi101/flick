# MathJax bundle

`assets/mathjax-flick.js` is MathJax 3.2.2 (TeX input → SVG output, plus the TeX packages
listed in `entry.mjs`) bundled into one script for flick's embedded QuickJS runtime.
It is loaded lazily, only for scenes that use `MathTex`/`Tex`.

Rebuild (reproduces the committed file byte for byte):

```sh
cd tools/mathjax
npm install
npm run build
```

MathJax is © The MathJax Consortium, licensed under the Apache License 2.0.
