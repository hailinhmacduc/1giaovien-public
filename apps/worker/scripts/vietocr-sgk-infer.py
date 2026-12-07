"""VietOCR SGK inference engine: rendered page PNG -> line-evidence JSON.

Detection  : PaddleOCR PP-OCRv5_mobile_det (same detector as the primary engine).
Recognition: VietOCR vgg_transformer (Vietnamese-specialised), pinned local weights.

Invoked by the NativeVietOcrProvider as `python3 vietocr-sgk-infer.py <png>`.
Model/config locations come from environment (set by the provider):
  VIETOCR_MODEL_DIR  -> holds vgg_transformer.pth + base.yml + vgg-transformer.yml
  PADDLE_DET_DIR     -> PP-OCRv5_mobile_det model dir
Output (stdout, JSON only, NFC text, top-left pixel coordinates):
  {"imageWidth":W,"imageHeight":H,"lineCount":N,"minConfidence":..,"avgConfidence":..,
   "lineEvidence":[{"x","y","width","height","text","confidence"}, ...]}
"""
import sys, os, json, statistics, contextlib, unicodedata
from PIL import Image

MODEL_DIR = os.environ.get("VIETOCR_MODEL_DIR", "")
DET_DIR = os.environ.get("PADDLE_DET_DIR", "")
_null = open(os.devnull, "w")


def _load_vietocr():
    import yaml
    from vietocr.tool.config import Cfg
    from vietocr.tool.predictor import Predictor

    def merge(a, b):
        for k, v in b.items():
            if isinstance(v, dict) and isinstance(a.get(k), dict):
                merge(a[k], v)
            else:
                a[k] = v
        return a

    with open(os.path.join(MODEL_DIR, "base.yml")) as f:
        cfg = yaml.safe_load(f)
    with open(os.path.join(MODEL_DIR, "vgg-transformer.yml")) as f:
        merge(cfg, yaml.safe_load(f))
    cfg = Cfg(cfg)
    cfg["device"] = "cpu"
    weights = os.path.join(MODEL_DIR, "vgg_transformer.pth")
    cfg["weights"] = weights
    cfg["pretrain"] = weights
    cfg["cnn"]["pretrained"] = False
    cfg["predictor"]["beamsearch"] = False
    with contextlib.redirect_stdout(_null), contextlib.redirect_stderr(_null):
        return Predictor(cfg)


def infer(img_path):
    from paddleocr import TextDetection
    with contextlib.redirect_stdout(_null), contextlib.redirect_stderr(_null):
        det = TextDetection(model_name="PP-OCRv5_mobile_det", model_dir=DET_DIR, device="cpu")
        res = list(det.predict(img_path))[0].json.get("res", {})
    polys = res.get("dt_polys", [])
    img = Image.open(img_path).convert("RGB")
    W, H = img.size
    predictor = _load_vietocr()
    lines = []
    for poly in polys:
        xs = [float(p[0]) for p in poly]
        ys = [float(p[1]) for p in poly]
        x0, y0, x1, y1 = int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))
        if x1 - x0 < 3 or y1 - y0 < 3:
            continue
        crop = img.crop((x0, y0, x1, y1))
        with contextlib.redirect_stdout(_null), contextlib.redirect_stderr(_null):
            text, prob = predictor.predict(crop, return_prob=True)
        text = unicodedata.normalize("NFC", (text or "").strip())
        if not text:
            continue
        lines.append({"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0,
                      "text": text, "confidence": round(float(prob), 6)})
    scores = [ln["confidence"] for ln in lines]
    return {"imageWidth": W, "imageHeight": H, "lineCount": len(lines),
            "minConfidence": round(min(scores), 4) if scores else 0.0,
            "avgConfidence": round(statistics.mean(scores), 4) if scores else 0.0,
            "lineEvidence": lines}


if __name__ == "__main__":
    if not MODEL_DIR or not DET_DIR:
        sys.stderr.write("vietocr_model_dir_or_det_dir_unset\n")
        sys.exit(2)
    sys.stdout.write(json.dumps(infer(sys.argv[1]), ensure_ascii=False))
    sys.stdout.write("\n")
