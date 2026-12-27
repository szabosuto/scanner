# Scanner

A document scanner that runs as a Home Screen app on a phone and works offline. It finds the borders of the page, straightens it, whitens the paper while keeping colours, and shares the pages as one PDF. Scans stay on the device.

To run it, serve this folder over https (for example GitHub Pages). There is no build step.
When a file changes, raise the number in `V` in `sw.js` so that phones pick up the new version.

Text recognition: Tesseract.js 6.0.1 and tesseract.js-core 6.0.0 (Apache 2.0), with Hungarian and English data. `ocr/worker.min.js` has one fix: language data passed in directly is looked up by its code.
Font: Schibsted Grotesk, SIL Open Font License (see fonts/LICENSE.txt).
