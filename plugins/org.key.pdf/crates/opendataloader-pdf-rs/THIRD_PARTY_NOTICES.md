# Third-party notices

## PP-DocLayoutV4 int8 ONNX model

The layout model Key downloads on demand (`model_int8.onnx`, not in the repository) is a
static int8 ONNX quantisation of PaddlePaddle PP-DocLayoutV4 by stefanj0, redistributed
unmodified at <https://huggingface.co/JonasWeinert/key-pp-doclayoutv4-int8-onnx>.

- File SHA-256: `1fb0d383267d168e4ce2d7970ad56264517d5538d149d24440f27cdbe01bd186`
- Source of the export: <https://huggingface.co/stefanj0/PP-DocLayoutV4-int8-onnx/resolve/239d33140715256e6b41dc2b990396f4e903e8e8/PP-DocLayoutV4-int8-v2.onnx>
- Upstream model: <https://huggingface.co/PaddlePaddle/PP-DocLayoutV4_safetensors>
- License: Apache License 2.0
- The reading-order decoder in `src/onnx_layout.rs` ports
  `PPDocLayoutV4ImageProcessor._decode_reading_order` from Hugging Face transformers
  (Apache License 2.0).

## PP-DocLayoutV3 ONNX model

The converter still reads the PP-DocLayoutV3 export an older Key downloaded
(`model_fp32.onnx` / `model_fp16.onnx`, from
<https://huggingface.co/JonasWeinert/key-pp-doclayoutv3-onnx>, Apache License 2.0;
original source <https://huggingface.co/datasets/embedpdf/embed-pdf-viewer/resolve/0833193a430ce271aa434cf1eecfab19412ac6a0/models/PP-DocLayoutV3-ONNX/model.onnx>)
until the V4 file is in.

## pdf-inspector (heading sequences)

`src/heading_sequences.rs` is adapted from pdf-inspector by Firecrawl,
<https://github.com/firecrawl/pdf-inspector>, version 1.27.2, rev
`72a3cdf9f2cc4f419ee5e9f8ccce806e92c30e2d`: the document-wide heading sequence pass in
`src/markdown/heading.rs` and the helpers it uses from `src/markdown/analysis.rs` and
`src/markdown/classify.rs`, rewritten for this crate's page blocks. The file header lists
what was changed.

- License: MIT License

```text
MIT License

Copyright (c) 2026 Firecrawl

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pdf-inspector (table detectors)

`src/inspector_tables.rs` calls pdf-inspector's table detectors
(`detect_tables_from_rects`, `detect_tables_from_lines`, `detect_tables`,
`detect_chart_regions`, `table_to_markdown`) as an unmodified crates.io dependency,
pinned to exactly version 1.27.2 in `Cargo.toml` (`default-features = false`).
Same project, copyright and MIT License as the section above.

## PDFium

The crate uses PDFium through `pdfium-render`. PDFium is not stored in this
crate; the build script downloads a pinned prebuilt binary from
`bblanchon/pdfium-binaries` unless the caller provides `PDFIUM_LIB_PATH` or
sets `PDFIUM_SKIP_DOWNLOAD=1`.

- Binary distribution: <https://github.com/bblanchon/pdfium-binaries>
- PDFium source: <https://pdfium.googlesource.com/pdfium/>
- License and notices: <https://pdfium.googlesource.com/pdfium/+/refs/heads/main/LICENSE>

The remaining Rust dependencies and their versions are recorded in
`Cargo.lock`; their own license terms apply.
