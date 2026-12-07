---
license: apache-2.0
library_name: onnx
pipeline_tag: object-detection
base_model:
- PaddlePaddle/PP-DocLayoutV4_safetensors
tags:
- onnx
- document-layout
- layout-detection
- reading-order
- int8
- quantized
- pdf
- key-app
---

# PP-DocLayoutV4 (ONNX, int8) for Key

The document-layout model the Key research workspace uses to find titles, paragraphs, columns,
tables, figures, footnotes, reference entries and the reading order of a page when it analyses
PDFs on the user's computer. Key downloads `model_int8.onnx` once, the first time it analyses a
PDF, from a pinned revision of this repository, checks its SHA-256 and keeps it on the device.

## What it is

A static int8 ONNX quantisation of **PP-DocLayoutV4** by the PaddlePaddle team (Baidu).

- Original model: <https://huggingface.co/PaddlePaddle/PP-DocLayoutV4_safetensors> (PaddleOCR /
  PaddlePaddle authors)
- int8 ONNX export: by stefanj0, taken unmodified from
  [`stefanj0/PP-DocLayoutV4-int8-onnx`](https://huggingface.co/stefanj0/PP-DocLayoutV4-int8-onnx)
  at revision `239d33140715256e6b41dc2b990396f4e903e8e8`, file
  [`PP-DocLayoutV4-int8-v2.onnx`](https://huggingface.co/stefanj0/PP-DocLayoutV4-int8-onnx/blob/239d33140715256e6b41dc2b990396f4e903e8e8/PP-DocLayoutV4-int8-v2.onnx)
  (here `model_int8.onnx`). Its card describes the quantisation recipe and its agreement with the
  fp32 export.
- Redistributed **unmodified** (byte for byte the file above) for the Key app. No weights were
  changed.
- On an Apple M2 Max CPU it runs about 2.5 times as fast as PP-DocLayoutV3 fp32 (about 175 ms
  a page at 8 threads).

## Files

| File | Size (bytes) | SHA-256 |
| --- | ---: | --- |
| `model_int8.onnx` | 63312950 | `1fb0d383267d168e4ce2d7970ad56264517d5538d149d24440f27cdbe01bd186` |

## Input and outputs

- Input `pixel_values`: float32 `[1, 3, 800, 800]`, RGB in `[0, 1]`, the page resized to 800×800
  without keeping its aspect ratio.
- Outputs: `logits` `[1, 300, 25]` (sigmoid), `pred_boxes` `[1, 300, 10]` (centre and four corner
  offsets), `relative_order_logits` and `successor_order_logits` `[1, 300, 300]`, `warp_params`
  `[1, 5]`.
- The reading order is decoded outside the graph. Key's port of the reference decoder is in
  `plugins/org.key.pdf/crates/opendataloader-pdf-rs/src/onnx_layout.rs`.
- The 25 classes are PP-DocLayoutV3's.

## Licence

Apache License 2.0, as the original model. The licence text is in [`LICENSE`](LICENSE).
Copyright for the model belongs to its original authors (PaddlePaddle); see the original model
card for details and citation (arXiv:2612.04209).

## Use outside Key

The file loads with ONNX Runtime. Key's own code that runs it is
`plugins/org.key.pdf/crates/opendataloader-pdf-rs` in the Key repository.
