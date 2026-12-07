use std::fs;
use std::path::Path;
use std::process::Command;

use sha2::{Digest, Sha256};

fn sidecar() -> Command {
    Command::new(env!("CARGO_BIN_EXE_sgk-ocr-sidecar"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn require_task6_directory(variable: &str) -> std::path::PathBuf {
    let value = std::env::var_os(variable)
        .unwrap_or_else(|| panic!("{variable} is required for the ignored real-SGK acceptance"));
    let path = std::path::PathBuf::from(value);
    assert!(path.is_absolute(), "{variable} must be absolute");
    path
}

fn run_formula_enabled(input: &Path, model_dir: &Path) -> Command {
    let input_sha256 = sha256_hex(&fs::read(input).expect("read input PNG"));
    let mut command = sidecar();
    command
        .arg("--input")
        .arg(input)
        .arg("--expected-input-sha256")
        .arg(input_sha256)
        .arg("--layout-model")
        .arg(model_dir.join("pp-doclayout-s.onnx"))
        .arg("--formula-model")
        .arg(model_dir.join("pp-formulanet-s.onnx"))
        .arg("--formula-tokenizer")
        .arg(model_dir.join("pp-formulanet-tokenizer.json"));
    command
}

fn synthetic_png() -> (tempfile::TempDir, std::path::PathBuf, String) {
    let directory = tempfile::tempdir().expect("create subprocess fixture directory");
    let path = directory.path().join("page.png");
    image::RgbImage::new(4, 4)
        .save(&path)
        .expect("save test PNG");
    let sha256 = sha256_hex(&fs::read(&path).expect("read test PNG"));
    (directory, path, sha256)
}

fn invalid_crop_command(input: &Path, input_sha256: &str) -> Command {
    let mut command = sidecar();
    command
        .arg("--input")
        .arg(input)
        .arg("--expected-input-sha256")
        .arg(input_sha256)
        .arg("--layout-model")
        .arg("/missing/layout.onnx")
        .arg("--formula-model")
        .arg("/missing/formula.onnx")
        .arg("--formula-tokenizer")
        .arg("/missing/tokenizer.json");
    command
}

#[test]
fn sanitizes_clap_parse_failures_and_keeps_stdout_empty() {
    let secret = "/private/teacher/SGK-Toan-12-page-14.png";
    let output = sidecar()
        .arg(format!("--unreviewed-input={secret}"))
        .output()
        .expect("run sidecar");

    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert_eq!(
        String::from_utf8(output.stderr).expect("UTF-8 stderr"),
        "sgk_ocr_sidecar_error code=invalid_arguments\n"
    );
}

#[test]
fn renders_help_to_stdout_without_loading_models() {
    let output = sidecar().arg("--help").output().expect("run sidecar help");

    assert!(output.status.success());
    assert!(output.stderr.is_empty());
    let stdout = String::from_utf8(output.stdout).expect("UTF-8 stdout");
    assert!(stdout.contains("Usage: sgk-ocr-sidecar"));
    assert!(stdout.contains("--formula-model"));
}

#[test]
fn renders_version_to_stdout_without_loading_models() {
    let output = sidecar()
        .arg("--version")
        .output()
        .expect("run sidecar version");

    assert!(output.status.success());
    assert!(output.stderr.is_empty());
    assert_eq!(
        String::from_utf8(output.stdout).expect("UTF-8 stdout"),
        "sgk-ocr-sidecar 0.1.0\n"
    );
}

#[test]
fn rejects_invalid_expected_input_sha_before_model_loading() {
    let (_directory, input, _sha256) = synthetic_png();
    let output = sidecar()
        .arg("--input")
        .arg(input)
        .arg("--expected-input-sha256")
        .arg("A".repeat(64))
        .arg("--layout-model")
        .arg("/missing/layout.onnx")
        .output()
        .expect("run invalid input SHA");

    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert_eq!(
        String::from_utf8(output.stderr).unwrap(),
        "sgk_ocr_sidecar_error code=input_sha256_invalid\n"
    );
}

#[test]
fn rejects_a_well_formed_but_stale_expected_input_sha_before_model_loading() {
    let (_directory, input, _sha256) = synthetic_png();
    let output = sidecar()
        .arg("--input")
        .arg(input)
        .arg("--expected-input-sha256")
        .arg("0".repeat(64))
        .arg("--layout-model")
        .arg("/missing/layout.onnx")
        .output()
        .expect("run stale input SHA");

    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert_eq!(
        String::from_utf8(output.stderr).unwrap(),
        "sgk_ocr_sidecar_error code=input_sha256_mismatch\n"
    );
}

#[test]
fn rejects_overflow_out_of_page_and_invalid_crop_sha_before_model_loading() {
    let (_directory, input, sha256) = synthetic_png();
    for (bbox, crop_sha, expected_code) in [
        (
            "4294967295,0,2,1",
            "d".repeat(64),
            "formula_crop_bbox_invalid",
        ),
        ("2,2,3,3", "d".repeat(64), "formula_crop_bbox_invalid"),
        ("0,0,1,1", "D".repeat(64), "formula_crop_sha256_invalid"),
    ] {
        let output = invalid_crop_command(&input, &sha256)
            .arg("--formula-crop-bbox")
            .arg(bbox)
            .arg("--formula-crop-rgb-sha256")
            .arg(crop_sha)
            .output()
            .expect("run invalid crop request");
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        assert_eq!(
            String::from_utf8(output.stderr).unwrap(),
            format!("sgk_ocr_sidecar_error code={expected_code}\n")
        );
    }
}

#[test]
fn rejects_incomplete_crop_and_model_combinations_at_clap_boundary() {
    let (_directory, input, sha256) = synthetic_png();
    let cases = [
        vec!["--formula-crop-bbox", "0,0,1,1"],
        vec![
            "--formula-crop-rgb-sha256",
            "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        ],
        vec![
            "--formula-crop-bbox",
            "0,0,1,1",
            "--formula-crop-rgb-sha256",
            "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        ],
    ];
    for extra in cases {
        let mut command = sidecar();
        command
            .arg("--input")
            .arg(&input)
            .arg("--expected-input-sha256")
            .arg(&sha256)
            .arg("--layout-model")
            .arg("/missing/layout.onnx");
        command.args(extra);
        let output = command.output().expect("run incomplete crop request");
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        assert_eq!(
            String::from_utf8(output.stderr).unwrap(),
            "sgk_ocr_sidecar_error code=invalid_arguments\n"
        );
    }
}

#[test]
#[ignore = "requires retained licensed Toan 12 page evidence and pinned local models"]
fn real_toan12_formula_crop_requires_exact_source_association_and_keeps_parent_unresolved() {
    const PAGE_SHA256: &str = "4fc2983fd99a8feb1958840ed1ac9153168d827ec5c6bffb3fbfd0b34153fdea";
    const CROP_RGB_SHA256: &str =
        "dfcd2a23211808b6a022922403a15d0d8a37d59c64d501170a32e730f87e9d46";
    const TRANSCRIPT_SHA256: &str =
        "b848c6e1551b38c93cb259f8743727f70121dedf368bbc842357b6c4ce4efbac";
    const CROP_BBOX: &str = "472,1470,360,66";

    let evidence_dir = require_task6_directory("SGK_TASK6_EVIDENCE_DIR");
    let model_dir = require_task6_directory("SGK_TASK6_MODEL_DIR");
    let page_path = evidence_dir.join("page-14.png");
    let page_bytes = fs::read(&page_path).expect("read retained page evidence");
    assert_eq!(sha256_hex(&page_bytes), PAGE_SHA256);

    let page = image::load_from_memory(&page_bytes)
        .expect("decode retained page evidence")
        .to_rgb8();
    let crop = image::imageops::crop_imm(&page, 472, 1470, 360, 66).to_image();
    assert_eq!(sha256_hex(crop.as_raw()), CROP_RGB_SHA256);

    let accepted = run_formula_enabled(&page_path, &model_dir)
        .arg("--formula-crop-bbox")
        .arg(CROP_BBOX)
        .arg("--formula-crop-rgb-sha256")
        .arg(CROP_RGB_SHA256)
        .output()
        .expect("run exact formula crop acceptance");
    assert!(
        accepted.status.success(),
        "exact source-associated formula crop must be accepted"
    );
    let accepted_json: serde_json::Value =
        serde_json::from_slice(&accepted.stdout).expect("parse accepted sidecar JSON");
    assert_eq!(accepted_json["status"], "complete");
    assert_eq!(accepted_json["inferenceMode"], "formula_crop");
    assert_eq!(accepted_json["pipelineVariant"], "formula_crop");
    assert_eq!(accepted_json["inputPngSha256"], PAGE_SHA256);
    assert_eq!(
        accepted_json["formulaCrop"],
        serde_json::json!({
            "bbox": { "x": 472, "y": 1470, "width": 360, "height": 66 },
            "rgbSha256": CROP_RGB_SHA256,
        })
    );
    assert_eq!(
        accepted_json["layoutModelSha256"],
        "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb"
    );
    assert_eq!(
        accepted_json["formulaModelSha256"],
        "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc"
    );
    assert_eq!(
        accepted_json["formulaTokenizerSha256"],
        "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2"
    );
    let assets = accepted_json["assets"]
        .as_array()
        .expect("accepted assets array");
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0]["assetType"], "formula");
    assert_eq!(assets[0]["confidence"], 0.0);
    let transcript = assets[0]["text"]
        .as_str()
        .expect("bounded formula transcript");
    assert!(!transcript.trim().is_empty());
    assert!(transcript.len() <= 16 * 1024);
    assert_eq!(sha256_hex(transcript.as_bytes()), TRANSCRIPT_SHA256);
    let bbox = &assets[0]["bbox"];
    assert!((bbox["x"].as_f64().expect("bbox x") - 39.663_867).abs() < 0.000_01);
    assert!((bbox["y"].as_f64().expect("bbox y") - 87.292_16).abs() < 0.000_01);
    assert!((bbox["width"].as_f64().expect("bbox width") - 30.252_102).abs() < 0.000_01);
    assert!((bbox["height"].as_f64().expect("bbox height") - 3.919_24).abs() < 0.000_01);

    let mismatched = run_formula_enabled(&page_path, &model_dir)
        .arg("--formula-crop-bbox")
        .arg(CROP_BBOX)
        .arg("--formula-crop-rgb-sha256")
        .arg("0".repeat(64))
        .output()
        .expect("run mismatched formula crop association");
    assert!(mismatched.status.success());
    let mismatched_json: serde_json::Value =
        serde_json::from_slice(&mismatched.stdout).expect("parse mismatched result");
    assert_eq!(mismatched_json["status"], "unresolved");
    assert_eq!(mismatched_json["assets"], serde_json::json!([]));
    assert_eq!(mismatched_json["inferenceMode"], "formula_crop");
    assert_eq!(mismatched_json["pipelineVariant"], "formula_crop");
    assert_eq!(mismatched_json["formulaCrop"]["bbox"]["x"], 472);
    assert_eq!(mismatched_json["formulaCrop"]["rgbSha256"], "0".repeat(64));

    let parent = run_formula_enabled(&page_path, &model_dir)
        .output()
        .expect("run unresolved parent-page evidence");
    assert!(parent.status.success());
    let parent_json: serde_json::Value =
        serde_json::from_slice(&parent.stdout).expect("parse parent result");
    assert_eq!(parent_json["status"], "unresolved");
    assert_eq!(parent_json["assets"], serde_json::json!([]));
    assert_eq!(parent_json["inferenceMode"], "page");
    assert_eq!(parent_json["pipelineVariant"], "structure");
    assert_eq!(parent_json["inputPngSha256"], PAGE_SHA256);
    assert_eq!(parent_json["formulaCrop"], serde_json::Value::Null);
}

#[test]
#[ignore = "requires retained licensed Toan 12 table-page evidence and pinned local models"]
fn real_toan12_table_page_uses_distinct_layout_fallback_and_fails_closed_on_formula() {
    const PAGE_SHA256: &str = "1e964e3dce928598358e3074de1122ad1552645c8e05882be4d98534c37e9d59";
    let evidence_dir = require_task6_directory("SGK_TASK6_TABLE_EVIDENCE_DIR");
    let model_dir = require_task6_directory("SGK_TASK6_MODEL_DIR");
    let page_path = evidence_dir.join("page-83.png");
    let page_bytes = fs::read(&page_path).expect("read retained table page evidence");
    assert_eq!(sha256_hex(&page_bytes), PAGE_SHA256);

    let output = run_formula_enabled(&page_path, &model_dir)
        .output()
        .expect("run exact table fallback acceptance");
    assert!(
        output.status.success(),
        "exact table fallback page must finish"
    );
    let json: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("parse table fallback JSON");
    assert_eq!(json["inferenceMode"], "page");
    assert_eq!(json["pipelineVariant"], "layout_only_table_fallback");
    assert_eq!(json["inputPngSha256"], PAGE_SHA256);
    assert_eq!(json["formulaCrop"], serde_json::Value::Null);
    assert_eq!(json["status"], "unresolved");
    assert_eq!(json["assets"], serde_json::json!([]));
}
