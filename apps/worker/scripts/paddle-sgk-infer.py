#!/usr/bin/env python3
"""Private Paddle layout/OCR runner. Batch raw results are stdout-only."""
import contextlib
from collections import Counter
import hashlib
import json
import math
import os
import re
import stat
import sys

SHA256 = re.compile(r"^[a-f0-9]{64}$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


class RunnerFailure(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def fail(code):
    raise RunnerFailure(code)


def stable_error(code):
    print(json.dumps({"error": code}))
    raise SystemExit(0)


def confidence_buckets(values):
    buckets = {"zero_to_quarter": 0, "quarter_to_half": 0, "half_to_high": 0, "high": 0}
    for raw in values:
        value = float(raw)
        if not math.isfinite(value) or value < 0 or value > 1:
            fail("paddle_runner_diagnostic_shape_invalid")
        if value < 0.25:
            buckets["zero_to_quarter"] += 1
        elif value < 0.5:
            buckets["quarter_to_half"] += 1
        elif value < 0.85:
            buckets["half_to_high"] += 1
        else:
            buckets["high"] += 1
    return buckets


def image_buckets(image_sha, image):
    import cv2
    import numpy as np
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    histogram = np.bincount(gray.reshape(-1), minlength=256).astype(float)
    probabilities = histogram[histogram > 0] / float(gray.size)
    entropy = float(-(probabilities * np.log2(probabilities)).sum())
    ink_coverage = float(np.mean(gray < 245))
    entropy_bucket = "near_blank" if entropy <= 0.02 else "low" if entropy < 1 else "medium" if entropy < 4 else "high"
    ink_bucket = "near_blank" if ink_coverage <= 0.0005 else "sparse" if ink_coverage < 0.05 else "moderate" if ink_coverage < 0.25 else "dense"
    return image_sha[:2], entropy_bucket, ink_bucket


def settings():
    return {"useDocOrientationClassify": False, "useDocUnwarping": False,
            "useTextlineOrientation": False, "useFormula": False, "useSeal": False,
            "useTable": False, "useChart": False}


def load_profiles(layout_dir, det_dir, rec_dir, include_strict=True, include_diagnostic=True):
    import paddle
    import paddleocr
    import paddlex
    from paddleocr import LayoutDetection, PaddleOCR, TextDetection
    with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        strict_layout = LayoutDetection(model_name="PP-DocLayout-S", model_dir=layout_dir,
                                        device="cpu", threshold=0.5) if include_strict else None
        diagnostic_layout = LayoutDetection(model_name="PP-DocLayout-S", model_dir=layout_dir,
                                            device="cpu", threshold=0.0) if include_diagnostic else None
        detector = TextDetection(model_name="PP-OCRv5_mobile_det", model_dir=det_dir,
                                 device="cpu", thresh=0.0, box_thresh=0.0) if include_diagnostic else None
        common = dict(text_detection_model_name="PP-OCRv5_mobile_det", text_detection_model_dir=det_dir,
                      text_recognition_model_name="latin_PP-OCRv5_mobile_rec", text_recognition_model_dir=rec_dir,
                      use_doc_orientation_classify=False, use_doc_unwarping=False,
                      use_textline_orientation=False, device="cpu")
        strict_ocr = PaddleOCR(**dict(common, text_rec_score_thresh=0.5)) if include_strict else None
        diagnostic_ocr = PaddleOCR(**dict(common, text_rec_score_thresh=0.0,
                                          text_det_thresh=0.0, text_det_box_thresh=0.0)) if include_diagnostic else None
    return {"strict_layout": strict_layout, "diagnostic_layout": diagnostic_layout,
            "detector": detector, "strict_ocr": strict_ocr, "diagnostic_ocr": diagnostic_ocr,
            "versions": (paddle.__version__, paddleocr.__version__, paddlex.__version__)}


def base_result(image_sha, image, versions):
    height, width = image.shape[:2]
    return {"imageSha256": image_sha, "width": int(width), "height": int(height),
            "paddleVersion": versions[0], "paddleOcrVersion": versions[1],
            "paddleXVersion": versions[2], "settings": settings()}


def predict_one(model, image):
    rows = list(model.predict(image))
    if len(rows) != 1:
        fail("paddle_runner_result_invalid")
    return rows[0].json.get("res", {})


def run_diagnostic(image_sha, image, profiles):
    with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        layout_res = predict_one(profiles["diagnostic_layout"], image)
        detector_res = predict_one(profiles["detector"], image)
        ocr_res = predict_one(profiles["diagnostic_ocr"], image)
    layout_boxes = layout_res.get("boxes", [])
    detector_boxes = detector_res.get("dt_polys", [])
    detector_scores = detector_res.get("dt_scores", [])
    final_polygons = ocr_res.get("rec_polys", [])
    final_boxes = ocr_res.get("rec_boxes", [])
    final_texts = ocr_res.get("rec_texts", [])
    recognizer_scores = ocr_res.get("rec_scores", [])
    layout_scores = [box.get("score") for box in layout_boxes]
    class_counts = Counter(box.get("label") for box in layout_boxes)
    selected_labels = {"doc_title", "title", "paragraph_title", "table_of_contents",
                       "number", "page_number", "header", "footer"}
    selected_boxes = [box for box in layout_boxes if box.get("label") in selected_labels]
    if (any(not isinstance(label, str) or not label for label in class_counts)
            or any(not isinstance(key, str) or not key for key in ocr_res)
            or len(detector_boxes) != len(detector_scores)):
        fail("paddle_runner_diagnostic_shape_invalid")
    class_json = json.dumps(dict(sorted(class_counts.items())), separators=(",", ":"), ensure_ascii=True)
    key_json = json.dumps(sorted(ocr_res.keys()), separators=(",", ":"), ensure_ascii=True)
    content_bucket, entropy_bucket, ink_bucket = image_buckets(image_sha, image)
    result = base_result(image_sha, image, profiles["versions"])
    result.update({"diagnosticMode": "zero_threshold", "diagnostic": {
        "width": result["width"], "height": result["height"],
        "imageContentHashBucket": content_bucket, "entropyBucket": entropy_bucket,
        "inkCoverageBucket": ink_bucket, "rawLayoutBoxCount": len(layout_boxes),
        "rawLayoutClassCount": len(class_counts),
        "rawLayoutClassHash": hashlib.sha256(class_json.encode("ascii")).hexdigest(),
        "selectedLayoutBoxCount": len(selected_boxes),
        "selectedLayoutAboveAcceptanceCount": sum(1 for box in selected_boxes if float(box.get("score")) >= 0.5),
        "rawTextDetectorBoxCount": len(detector_boxes), "recognizerResultCount": len(recognizer_scores),
        "ocrResultKeyCount": len(ocr_res),
        "ocrResultKeyHash": hashlib.sha256(key_json.encode("ascii")).hexdigest(),
        "finalPolygonCount": len(final_polygons), "finalBoxCount": len(final_boxes),
        "finalTextCount": len(final_texts), "finalScoreCount": len(recognizer_scores),
        "layoutConfidenceBuckets": confidence_buckets(layout_scores),
        "detectorConfidenceBuckets": confidence_buckets(detector_scores),
        "recognizerConfidenceBuckets": confidence_buckets(recognizer_scores)}})
    return result


def run_recognition(image_sha, image, profiles):
    with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        layout_res = predict_one(profiles["strict_layout"], image)
        ocr_res = predict_one(profiles["strict_ocr"], image)
    layout_boxes = layout_res.get("boxes", [])
    layout = [{"label": box.get("label"), "score": box.get("score"), "bbox": box.get("coordinate")}
              for box in layout_boxes]
    texts = ocr_res.get("rec_texts", [])
    scores = ocr_res.get("rec_scores", [])
    boxes = ocr_res.get("rec_boxes", [])
    final_polygons = ocr_res.get("rec_polys", [])
    if not (len(texts) == len(scores) == len(boxes) == len(final_polygons)):
        fail("paddle_runner_ocr_shape_invalid")
    ocr = [{"text": text, "score": float(score), "bbox": box.tolist() if hasattr(box, "tolist") else box}
           for text, score, box in zip(texts, scores, boxes)]
    result = base_result(image_sha, image, profiles["versions"])
    result.update({"finalPolygonCount": len(final_polygons), "finalBoxCount": len(boxes),
                   "finalTextCount": len(texts), "finalScoreCount": len(scores),
                   "layout": layout, "ocr": ocr})
    return result


def assert_private_file(path):
    value = os.lstat(path)
    if stat.S_ISLNK(value.st_mode) or not stat.S_ISREG(value.st_mode) or stat.S_IMODE(value.st_mode) != 0o600:
        fail("paddle_runner_batch_manifest_invalid")
    if hasattr(os, "getuid") and value.st_uid != os.getuid():
        fail("paddle_runner_batch_manifest_invalid")


def read_batch_manifest(path):
    if os.path.realpath(path) != os.path.abspath(path) or os.path.islink(path):
        fail("paddle_runner_batch_manifest_invalid")
    directory = os.path.dirname(path)
    directory_stat = os.lstat(directory)
    if not stat.S_ISDIR(directory_stat.st_mode) or stat.S_IMODE(directory_stat.st_mode) != 0o700:
        fail("paddle_runner_batch_manifest_invalid")
    if hasattr(os, "getuid") and directory_stat.st_uid != os.getuid():
        fail("paddle_runner_batch_manifest_invalid")
    assert_private_file(path)
    with open(path, "r", encoding="utf-8") as handle:
        raw = json.load(handle)
    if not isinstance(raw, dict) or set(raw) != {"version", "pages"} or raw.get("version") != 1:
        fail("paddle_runner_batch_manifest_invalid")
    pages = raw.get("pages")
    if not isinstance(pages, list) or not 1 <= len(pages) <= 25:
        fail("paddle_runner_batch_manifest_invalid")
    identities = set()
    page_ids = set()
    previous_page = 0
    for index, page in enumerate(pages):
        keys = {"ordinal", "pageNumber", "pageId", "pageContentHash", "imageFile", "imageSha256"}
        if (not isinstance(page, dict) or set(page) != keys or page.get("ordinal") != index + 1
                or not isinstance(page.get("pageNumber"), int) or page["pageNumber"] <= previous_page
                or not isinstance(page.get("pageId"), str) or not UUID.fullmatch(page["pageId"])
                or not isinstance(page.get("pageContentHash"), str) or not SHA256.fullmatch(page["pageContentHash"])
                or page.get("imageFile") != f"page-{index + 1:02d}.png"
                or not isinstance(page.get("imageSha256"), str) or not SHA256.fullmatch(page["imageSha256"])):
            fail("paddle_runner_batch_manifest_invalid")
        identity = (page["pageNumber"], page["pageId"], page["pageContentHash"], page["imageSha256"])
        if identity in identities or page["pageId"] in page_ids:
            fail("paddle_runner_batch_manifest_invalid")
        identities.add(identity)
        page_ids.add(page["pageId"])
        previous_page = page["pageNumber"]
        image_path = os.path.join(directory, page["imageFile"])
        if os.path.dirname(os.path.realpath(image_path)) != directory:
            fail("paddle_runner_batch_manifest_invalid")
        assert_private_file(image_path)
        with open(image_path, "rb") as handle:
            actual_sha = hashlib.sha256(handle.read()).hexdigest()
        if actual_sha != page["imageSha256"]:
            fail("paddle_render_identity_changed")
        page["imagePath"] = image_path
    return pages


def load_image(path):
    import cv2
    image = cv2.imread(path)
    if image is None or len(image.shape) != 3:
        fail("paddle_runner_image_invalid")
    return image


def strict_result_needs_diagnostic(recognition):
    canonical_layout_labels = {"doc_title", "title", "paragraph_title", "table_of_contents",
                               "number", "page_number", "header", "footer", "formula"}
    regions = recognition.get("layout", [])
    lines = recognition.get("ocr", [])
    has_region = any(region.get("label") in canonical_layout_labels
                     and isinstance(region.get("score"), (int, float))
                     and math.isfinite(float(region["score"])) and float(region["score"]) >= 0.5
                     for region in regions if isinstance(region, dict))
    image_regions = [region.get("bbox") for region in regions if isinstance(region, dict)
                     and region.get("label") == "image"
                     and isinstance(region.get("score"), (int, float))
                     and math.isfinite(float(region["score"])) and float(region["score"]) >= 0.5]

    def inside_image_region(line):
        bbox = line.get("bbox")
        if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
            return False
        try:
            center_x = (float(bbox[0]) + float(bbox[2])) / 2
            center_y = (float(bbox[1]) + float(bbox[3])) / 2
            return any(isinstance(region, (list, tuple)) and len(region) == 4
                       and float(region[0]) <= center_x <= float(region[2])
                       and float(region[1]) <= center_y <= float(region[3]) for region in image_regions)
        except (TypeError, ValueError):
            return False

    has_catalog_line = any(isinstance(line, dict) and isinstance(line.get("score"), (int, float))
                           and math.isfinite(float(line["score"])) and float(line["score"]) >= 0.85
                           and not inside_image_region(line) for line in lines)
    return not has_region and not has_catalog_line


def process_batch_pages(pages, layout_dir, det_dir, rec_dir):
    strict_profiles = load_profiles(layout_dir, det_dir, rec_dir, True, False)
    results = []
    diagnostic_indexes = []
    for page in pages:
        identity = {key: page[key] for key in ("ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256")}
        try:
            image = load_image(page["imagePath"])
            recognition = run_recognition(page["imageSha256"], image, strict_profiles)
            results.append(dict(identity, outcome="accepted", recognition=recognition))
            if strict_result_needs_diagnostic(recognition):
                diagnostic_indexes.append((len(results) - 1, page, image))
        except RunnerFailure as error:
            results.append(dict(identity, outcome="failed", reasonCode=error.code))
        except Exception:
            results.append(dict(identity, outcome="failed", reasonCode="paddle_inference_failed"))

    if diagnostic_indexes:
        try:
            diagnostic_profiles = load_profiles(layout_dir, det_dir, rec_dir, False, True)
        except RunnerFailure as error:
            for index, page, _image in diagnostic_indexes:
                identity = {key: page[key] for key in ("ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256")}
                results[index] = dict(identity, outcome="failed", reasonCode=error.code)
            return results
        except Exception:
            for index, page, _image in diagnostic_indexes:
                identity = {key: page[key] for key in ("ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256")}
                results[index] = dict(identity, outcome="failed", reasonCode="paddle_inference_failed")
            return results
        for index, page, image in diagnostic_indexes:
            identity = {key: page[key] for key in ("ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256")}
            try:
                results[index]["diagnostic"] = run_diagnostic(page["imageSha256"], image, diagnostic_profiles)
            except RunnerFailure as error:
                results[index] = dict(identity, outcome="failed", reasonCode=error.code)
            except Exception:
                results[index] = dict(identity, outcome="failed", reasonCode="paddle_inference_failed")
    return results


def batch_main():
    if len(sys.argv) != 7 or sys.argv[6] != "batch_v2":
        stable_error("paddle_runner_arguments_invalid")
    manifest_path, layout_dir, det_dir, rec_dir = sys.argv[2:6]
    try:
        pages = read_batch_manifest(manifest_path)
        results = process_batch_pages(pages, layout_dir, det_dir, rec_dir)
    except RunnerFailure as error:
        stable_error(error.code)
    except Exception:
        stable_error("paddle_inference_failed")
    print(json.dumps({"version": 2, "results": results}, ensure_ascii=False))


def legacy_main():
    if len(sys.argv) not in (6, 7):
        stable_error("paddle_runner_arguments_invalid")
    image_path, expected_sha, layout_dir, det_dir, rec_dir = sys.argv[1:6]
    diagnostic_mode = len(sys.argv) == 7 and sys.argv[6] == "diagnostic_zero_threshold"
    if len(sys.argv) == 7 and not diagnostic_mode:
        stable_error("paddle_runner_arguments_invalid")
    if not os.path.isfile(image_path) or not SHA256.fullmatch(expected_sha):
        stable_error("paddle_runner_input_invalid")
    with open(image_path, "rb") as handle:
        image_sha = hashlib.sha256(handle.read()).hexdigest()
    if image_sha != expected_sha:
        stable_error("paddle_render_identity_changed")
    try:
        image = load_image(image_path)
        profiles = load_profiles(layout_dir, det_dir, rec_dir, not diagnostic_mode, diagnostic_mode)
        output = run_diagnostic(image_sha, image, profiles) if diagnostic_mode else run_recognition(image_sha, image, profiles)
        print(json.dumps(output, ensure_ascii=diagnostic_mode))
    except RunnerFailure as error:
        stable_error(error.code)
    except Exception:
        stable_error("paddle_inference_failed")


def main():
    batch_main() if len(sys.argv) > 1 and sys.argv[1] == "batch" else legacy_main()


if __name__ == "__main__":
    main()
