---
license: apache-2.0
library_name: onnx
pipeline_tag: object-detection
base_model:
- PaddlePaddle/PP-DocLayoutV3
tags:
- onnx
- document-layout
- layout-detection
- pdf
- key-app
---

# PP-DocLayoutV3 (ONNX) for Key

This repository holds the document-layout model used by the
Key research workspace to find headings, paragraphs,
columns, tables, figures and reading order when it analyses PDFs on the user's computer.
Key downloads `model_fp32.onnx` once, the first time it analyses a PDF, from a pinned revision of
this repository, checks its SHA-256 and keeps it on the device.

## What it is

ONNX exports (fp32, and fp16 for older Key versions) of **PP-DocLayoutV3** by the PaddlePaddle team (Baidu).

- Original model: <https://huggingface.co/PaddlePaddle/PP-DocLayoutV3> (PaddleOCR / PaddlePaddle authors)
- ONNX exports: taken unmodified from the `embedpdf/embed-pdf-viewer` dataset at revision
  `0833193a430ce271aa434cf1eecfab19412ac6a0`:
  [`models/PP-DocLayoutV3-ONNX/model.onnx`](https://huggingface.co/datasets/embedpdf/embed-pdf-viewer/blob/0833193a430ce271aa434cf1eecfab19412ac6a0/models/PP-DocLayoutV3-ONNX/model.onnx) (here `model_fp32.onnx`) and
  [`models/PP-DocLayoutV3-ONNX/model_fp16.onnx`](https://huggingface.co/datasets/embedpdf/embed-pdf-viewer/blob/0833193a430ce271aa434cf1eecfab19412ac6a0/models/PP-DocLayoutV3-ONNX/model_fp16.onnx)
- Redistributed **unmodified** (byte-for-byte the files above) for the Key app. No weights were changed.
- On a CPU the fp32 file runs about a fifth faster than the fp16 one, with the same results.

## Files

| File | Size (bytes) | SHA-256 |
| --- | ---: | --- |
| `model_fp32.onnx` | 130502041 | `1f4d551d8ddedf9f34b9f682573456a78446181d7f8e9ce59c244b7b233da0fb` |
| `model_fp16.onnx` | 65546435 | `e549a04370b88c3f26fe8a975d7f15d76cb15876b54588270c977426793445ad` |

## Licence

Apache License 2.0, as the original model. The licence text is in [`LICENSE`](LICENSE).
Copyright for the model belongs to its original authors (PaddlePaddle); see the original
model card for details and citation.

## Use outside Key

The files load with ONNX Runtime. Key's own code that runs it is
`plugins/org.key.pdf/crates/opendataloader-pdf-rs` in the Key repository.
