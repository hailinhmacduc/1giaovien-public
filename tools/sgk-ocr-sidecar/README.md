# SGK OCR sidecar

This operator-only Rust binary runs OAR-OCR `0.9.0` with the pinned
`PP-DocLayout-S` model. FormulaNet is optional and is enabled only when both
its pinned ONNX file and tokenizer are supplied. The normal Railway worker
does not build or launch this tool.

Bootstrap the layout model into an explicit absolute directory:

```bash
node scripts/bootstrap-sgk-visual-models.mjs --target-dir /absolute/path/to/sgk-visual-models
```

Add the formula artifacts only when formula transcription is required:

```bash
node scripts/bootstrap-sgk-visual-models.mjs --target-dir /absolute/path/to/sgk-visual-models --with-formula
```

Build and run with the pinned lockfile:

```bash
cargo build --locked --release --manifest-path tools/sgk-ocr-sidecar/Cargo.toml
tools/sgk-ocr-sidecar/target/release/sgk-ocr-sidecar \
  --input /absolute/path/to/page.png \
  --layout-model /absolute/path/to/sgk-visual-models/pp-doclayout-s.onnx
```

Formula recognition requires both additional arguments:

```bash
tools/sgk-ocr-sidecar/target/release/sgk-ocr-sidecar \
  --input /absolute/path/to/page.png \
  --layout-model /absolute/path/to/sgk-visual-models/pp-doclayout-s.onnx \
  --formula-model /absolute/path/to/sgk-visual-models/pp-formulanet-s.onnx \
  --formula-tokenizer /absolute/path/to/sgk-visual-models/pp-formulanet-tokenizer.json
```

The process writes exactly one `sgk-open-source-visual-v1` JSON document to
stdout. Stderr contains only status/error codes, asset counts, enabled-model
metadata, and elapsed time. It never logs SGK pixels, OCR text, formula text,
or model output. Missing, relative, or checksum-mismatched model paths fail
closed. A detected formula without a non-empty FormulaNet transcript emits an
`unresolved` result with no assets.

The JSON provenance names `layoutModelSha256`, `formulaModelSha256`, and
`formulaTokenizerSha256`. Both FormulaNet hashes are non-null only when formula
mode is enabled; consumers must reject a missing or mismatched tokenizer hash,
not infer it from the ONNX hash.

Each PNG is bounded before OAR runs: at most 64 MiB encoded, 8192 pixels on
either axis, and 40,000,000 pixels total. It is decoded once to checked RGB
memory and passed to OAR in memory. Models are copied into a private per-run
snapshot and re-verified before OAR opens them, so later changes to the supplied
paths cannot change the inference artifacts. Formula recognition explicitly
uses batch size 1.

Model snapshot copies and bootstrap reuse verification read no more than each
pinned artifact's expected byte length plus one. Concurrent growth is rejected
before a snapshot is accepted or an existing download is reused.

Bootstrap requests have a 30-minute whole-request deadline and a 30-second
inactivity deadline. Failed streams are canceled and temporary bytes are
removed. Invalid sidecar arguments return a sanitized stable error with empty
stdout; `--help` and `--version` remain normal successful stdout operations.
A caller signal that is already aborted is checked before any fetch promise is
constructed.

The output is machine-review staging only. It does not attest, review, publish,
or make any SGK content eligible for lesson grounding.
