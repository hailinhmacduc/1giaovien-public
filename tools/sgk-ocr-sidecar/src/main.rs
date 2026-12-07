use std::cmp::Ordering;
use std::fs::{File, OpenOptions};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use clap::Parser;
use clap::error::ErrorKind;
use oar_ocr::core::traits::adapter::{AdapterBuilder, ModelAdapter};
use oar_ocr::core::traits::task::ImageTaskInput;
use oar_ocr::domain::adapters::{LayoutDetectionAdapterBuilder, LayoutModelConfig};
use oar_ocr::domain::structure::StructureResult;
use oar_ocr::domain::tasks::{FormulaRecognitionConfig, LayoutDetectionConfig};
use oar_ocr::oarocr::OARStructureBuilder;
use oar_ocr::predictors::FormulaRecognitionPredictor;
use oar_ocr::predictors::formula_recognition::FormulaModelKind;
use oar_ocr::processors::BoundingBox as OarBoundingBox;
use serde::Serialize;
use sha2::{Digest, Sha256};

const RESULT_VERSION: &str = "sgk-open-source-visual-v1";
const ENGINE: &str = "oar-ocr";
const ENGINE_VERSION: &str = "0.9.0";
const LAYOUT_MODEL_BYTES: u64 = 4_914_918;
const LAYOUT_MODEL_SHA256: &str =
    "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb";
const FORMULA_MODEL_BYTES: u64 = 231_878_904;
const FORMULA_MODEL_SHA256: &str =
    "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc";
const FORMULA_TOKENIZER_BYTES: u64 = 2_140_014;
const FORMULA_TOKENIZER_SHA256: &str =
    "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2";
const MAX_FORMULA_TEXT_BYTES: usize = 16 * 1024;
const MAX_PNG_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PNG_DIMENSION: u32 = 8_192;
const MAX_PNG_PIXELS: u64 = 40_000_000;
const PNG_RGB_CHANNELS: u64 = 3;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const PNG_IHDR_PREFIX_BYTES: usize = 24;

#[derive(Debug, Parser)]
#[command(
    name = "sgk-ocr-sidecar",
    version,
    about = "Offline OAR layout and optional FormulaNet extraction for SGK review staging"
)]
struct Args {
    /// Absolute path to one local PNG page.
    #[arg(long, value_name = "ABSOLUTE_PNG")]
    input: PathBuf,

    /// Expected SHA-256 of the exact PNG file bytes.
    #[arg(long, value_name = "LOWERCASE_SHA256")]
    expected_input_sha256: String,

    /// Absolute path to the pinned pp-doclayout-s.onnx model.
    #[arg(long, value_name = "ABSOLUTE_ONNX")]
    layout_model: PathBuf,

    /// Absolute path to the pinned pp-formulanet-s.onnx model.
    #[arg(long, value_name = "ABSOLUTE_ONNX", requires = "formula_tokenizer")]
    formula_model: Option<PathBuf>,

    /// Absolute path to the pinned pp-formulanet-tokenizer.json file.
    #[arg(long, value_name = "ABSOLUTE_JSON", requires = "formula_model")]
    formula_tokenizer: Option<PathBuf>,

    /// Pixel bbox X,Y,WIDTH,HEIGHT for an operator-selected formula on the input page.
    #[arg(
        long,
        value_name = "X,Y,WIDTH,HEIGHT",
        requires_all = ["formula_model", "formula_crop_rgb_sha256"]
    )]
    formula_crop_bbox: Option<String>,

    /// SHA-256 of the selected crop's decoded RGB bytes, binding it to the source page.
    #[arg(long, value_name = "LOWERCASE_SHA256", requires = "formula_crop_bbox")]
    formula_crop_rgb_sha256: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum AssetType {
    Formula,
    Image,
    Table,
    Diagram,
}

impl AssetType {
    fn label(self) -> &'static str {
        match self {
            Self::Formula => "formula",
            Self::Image => "image",
            Self::Table => "table",
            Self::Diagram => "diagram",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum VisualStatus {
    Complete,
    Unresolved,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum InferenceMode {
    Page,
    FormulaCrop,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum PipelineVariant {
    Structure,
    LayoutOnlyTableFallback,
    FormulaCrop,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct PercentBox {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct VisualAsset {
    #[serde(rename = "assetType")]
    asset_type: AssetType,
    text: String,
    confidence: f32,
    bbox: PercentBox,
}

#[derive(Debug, Serialize)]
struct OpenSourceVisualResult {
    version: &'static str,
    engine: &'static str,
    #[serde(rename = "engineVersion")]
    engine_version: &'static str,
    #[serde(rename = "layoutModelSha256")]
    layout_model_sha256: &'static str,
    #[serde(rename = "formulaModelSha256")]
    formula_model_sha256: Option<&'static str>,
    #[serde(rename = "formulaTokenizerSha256")]
    formula_tokenizer_sha256: Option<&'static str>,
    #[serde(rename = "inferenceMode")]
    inference_mode: InferenceMode,
    #[serde(rename = "pipelineVariant")]
    pipeline_variant: PipelineVariant,
    #[serde(rename = "inputPngSha256")]
    input_png_sha256: String,
    #[serde(rename = "formulaCrop")]
    formula_crop: Option<FormulaCropProvenance>,
    status: VisualStatus,
    assets: Vec<VisualAsset>,
}

#[derive(Clone, Copy, Debug)]
struct RawBox {
    x_min: f32,
    y_min: f32,
    x_max: f32,
    y_max: f32,
}

#[derive(Clone, Debug)]
struct RawRegion {
    label: String,
    bbox: RawBox,
    confidence: f32,
    order_index: Option<u32>,
    transcript: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
struct PixelCropBox {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct FormulaCropProvenance {
    bbox: PixelCropBox,
    #[serde(rename = "rgbSha256")]
    rgb_sha256: String,
}

#[derive(Debug, PartialEq)]
struct MappedRegions {
    status: VisualStatus,
    assets: Vec<VisualAsset>,
}

#[derive(Clone, Copy, Debug)]
struct AppError(&'static str);

type AppResult<T> = Result<T, AppError>;

fn validate_absolute_file(path: &Path) -> AppResult<()> {
    if !path.is_absolute() {
        return Err(AppError("path_not_absolute"));
    }
    let metadata = path.metadata().map_err(|_| AppError("file_missing"))?;
    if !metadata.is_file() {
        return Err(AppError("path_not_file"));
    }
    Ok(())
}

fn verify_pinned_file(path: &Path, expected_bytes: u64, expected_sha256: &str) -> AppResult<()> {
    validate_absolute_file(path)?;
    let file = File::open(path).map_err(|_| AppError("model_open_failed"))?;
    let metadata = file.metadata().map_err(|_| AppError("model_stat_failed"))?;
    if metadata.len() != expected_bytes {
        return Err(AppError("model_size_mismatch"));
    }
    let mut reader = BufReader::new(file);
    let mut hash = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|_| AppError("model_read_failed"))?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    if format!("{:x}", hash.finalize()) != expected_sha256 {
        return Err(AppError("model_sha256_mismatch"));
    }
    Ok(())
}

fn snapshot_pinned_file(
    source: &Path,
    snapshot_dir: &Path,
    filename: &str,
    expected_bytes: u64,
    expected_sha256: &str,
) -> AppResult<PathBuf> {
    validate_absolute_file(source)?;
    let mut input = File::open(source).map_err(|_| AppError("model_open_failed"))?;
    let metadata = input
        .metadata()
        .map_err(|_| AppError("model_stat_failed"))?;
    if metadata.len() != expected_bytes {
        return Err(AppError("model_size_mismatch"));
    }
    let target = snapshot_dir.join(filename);
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|_| AppError("model_snapshot_failed"))?;
    copy_bounded_model_snapshot(&mut input, &mut output, expected_bytes)?;
    output
        .flush()
        .map_err(|_| AppError("model_snapshot_failed"))?;
    output
        .sync_all()
        .map_err(|_| AppError("model_snapshot_failed"))?;
    drop(output);
    verify_pinned_file(&target, expected_bytes, expected_sha256)?;
    Ok(target)
}

fn copy_bounded_model_snapshot(
    input: &mut File,
    output: &mut File,
    expected_bytes: u64,
) -> AppResult<()> {
    let read_limit = expected_bytes
        .checked_add(1)
        .ok_or(AppError("model_size_overflow"))?;
    let copied = std::io::copy(&mut input.take(read_limit), output)
        .map_err(|_| AppError("model_snapshot_failed"))?;
    if copied != expected_bytes {
        return Err(AppError("model_size_mismatch"));
    }
    Ok(())
}

fn checked_pixel_allocation(width: u64, height: u64, channels: u64) -> AppResult<(u64, u64)> {
    let pixels = width
        .checked_mul(height)
        .ok_or(AppError("png_geometry_overflow"))?;
    let decoded_bytes = pixels
        .checked_mul(channels)
        .ok_or(AppError("png_geometry_overflow"))?;
    Ok((pixels, decoded_bytes))
}

fn validate_png_geometry(width: u32, height: u32) -> AppResult<(u64, u64)> {
    if width == 0 || height == 0 {
        return Err(AppError("invalid_png_dimensions"));
    }
    if width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION {
        return Err(AppError("png_dimensions_too_large"));
    }
    let allocation =
        checked_pixel_allocation(u64::from(width), u64::from(height), PNG_RGB_CHANNELS)?;
    if allocation.0 > MAX_PNG_PIXELS {
        return Err(AppError("png_pixel_count_too_large"));
    }
    Ok(allocation)
}

fn png_header_dimensions(bytes: &[u8]) -> AppResult<(u32, u32)> {
    if bytes.len() < PNG_IHDR_PREFIX_BYTES
        || &bytes[..PNG_SIGNATURE.len()] != PNG_SIGNATURE
        || bytes[8..12] != 13_u32.to_be_bytes()
        || &bytes[12..16] != b"IHDR"
    {
        return Err(AppError("invalid_png"));
    }
    let width = u32::from_be_bytes(
        bytes[16..20]
            .try_into()
            .map_err(|_| AppError("invalid_png"))?,
    );
    let height = u32::from_be_bytes(
        bytes[20..24]
            .try_into()
            .map_err(|_| AppError("invalid_png"))?,
    );
    Ok((width, height))
}

fn load_bounded_png_with_sha256(path: &Path) -> AppResult<(image::RgbImage, String)> {
    validate_absolute_file(path)?;
    let file = File::open(path).map_err(|_| AppError("input_open_failed"))?;
    let metadata = file.metadata().map_err(|_| AppError("input_stat_failed"))?;
    if metadata.len() > MAX_PNG_FILE_BYTES {
        return Err(AppError("png_file_too_large"));
    }
    let capacity = usize::try_from(metadata.len()).map_err(|_| AppError("png_file_too_large"))?;
    let mut bytes = Vec::with_capacity(capacity);
    let mut bounded = file.take(MAX_PNG_FILE_BYTES + 1);
    bounded
        .read_to_end(&mut bytes)
        .map_err(|_| AppError("input_read_failed"))?;
    if bytes.len() as u64 > MAX_PNG_FILE_BYTES {
        return Err(AppError("png_file_too_large"));
    }
    let (header_width, header_height) = png_header_dimensions(&bytes)?;
    validate_png_geometry(header_width, header_height)?;
    let decoded = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map_err(|_| AppError("invalid_png"))?
        .to_rgb8();
    if decoded.dimensions() != (header_width, header_height) {
        return Err(AppError("invalid_png_dimensions"));
    }
    validate_png_geometry(decoded.width(), decoded.height())?;
    let sha256 = format!("{:x}", Sha256::digest(&bytes));
    Ok((decoded, sha256))
}

#[cfg(test)]
fn load_bounded_png(path: &Path) -> AppResult<image::RgbImage> {
    load_bounded_png_with_sha256(path).map(|(image, _sha256)| image)
}

fn formula_recognition_config() -> FormulaRecognitionConfig {
    FormulaRecognitionConfig {
        batch_size: 1,
        ..FormulaRecognitionConfig::default()
    }
}

fn parse_formula_crop_bbox(value: &str) -> AppResult<PixelCropBox> {
    let mut components = value.split(',');
    let mut next = || {
        components
            .next()
            .ok_or(AppError("formula_crop_bbox_invalid"))?
            .parse::<u32>()
            .map_err(|_| AppError("formula_crop_bbox_invalid"))
    };
    let x = next()?;
    let y = next()?;
    let width = next()?;
    let height = next()?;
    if components.next().is_some() {
        return Err(AppError("formula_crop_bbox_invalid"));
    }
    if width == 0 || height == 0 {
        return Err(AppError("formula_crop_bbox_invalid"));
    }
    Ok(PixelCropBox {
        x,
        y,
        width,
        height,
    })
}

fn is_lowercase_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn validate_formula_crop_box(
    crop_box: PixelCropBox,
    page_width: u32,
    page_height: u32,
) -> AppResult<()> {
    let x_max = crop_box
        .x
        .checked_add(crop_box.width)
        .ok_or(AppError("formula_crop_bbox_invalid"))?;
    let y_max = crop_box
        .y
        .checked_add(crop_box.height)
        .ok_or(AppError("formula_crop_bbox_invalid"))?;
    if x_max > page_width || y_max > page_height {
        return Err(AppError("formula_crop_bbox_invalid"));
    }
    Ok(())
}

fn recognize_source_associated_formula_crop(
    page_image: &image::RgbImage,
    crop_box: PixelCropBox,
    expected_rgb_sha256: &str,
    formula_model: &Path,
    formula_tokenizer: &Path,
) -> AppResult<MappedRegions> {
    if !is_lowercase_sha256(expected_rgb_sha256) {
        return Err(AppError("formula_crop_sha256_invalid"));
    }
    validate_formula_crop_box(crop_box, page_image.width(), page_image.height())?;
    let x_max = crop_box.x + crop_box.width;
    let y_max = crop_box.y + crop_box.height;

    let crop = image::imageops::crop_imm(
        page_image,
        crop_box.x,
        crop_box.y,
        crop_box.width,
        crop_box.height,
    )
    .to_image();
    if format!("{:x}", Sha256::digest(crop.as_raw())) != expected_rgb_sha256 {
        return Ok(MappedRegions {
            status: VisualStatus::Unresolved,
            assets: Vec::new(),
        });
    }

    let predictor = FormulaRecognitionPredictor::builder()
        .model_name("PP-FormulaNet-S")
        .model_kind(FormulaModelKind::PPFormulaNet)
        .tokenizer_path(formula_tokenizer)
        .with_config(formula_recognition_config())
        .build(formula_model)
        .map_err(|_| AppError("model_load_failed"))?;
    let prediction = predictor
        .predict(vec![crop])
        .map_err(|_| AppError("inference_failed"))?;
    if prediction.formulas.len() != 1 || prediction.scores.len() != 1 {
        return Ok(MappedRegions {
            status: VisualStatus::Unresolved,
            assets: Vec::new(),
        });
    }
    let transcript = prediction.formulas.into_iter().next();
    let confidence = prediction
        .scores
        .into_iter()
        .next()
        .flatten()
        .unwrap_or(0.0);
    map_regions(
        vec![RawRegion {
            label: "formula".to_string(),
            bbox: RawBox {
                x_min: crop_box.x as f32,
                y_min: crop_box.y as f32,
                x_max: x_max as f32,
                y_max: y_max as f32,
            },
            confidence,
            order_index: Some(0),
            transcript,
        }],
        page_image.width() as f32,
        page_image.height() as f32,
    )
}

fn supported_asset_type(label: &str) -> Option<AssetType> {
    match label.to_ascii_lowercase().as_str() {
        "formula" | "equation" | "display_formula" | "inline_formula" => Some(AssetType::Formula),
        "image" | "figure" => Some(AssetType::Image),
        "table" => Some(AssetType::Table),
        "chart" | "flowchart" | "diagram" | "algorithm" => Some(AssetType::Diagram),
        _ => None,
    }
}

fn validate_page_box(raw: RawBox, page_width: f32, page_height: f32) -> AppResult<PercentBox> {
    let values = [
        raw.x_min,
        raw.y_min,
        raw.x_max,
        raw.y_max,
        page_width,
        page_height,
    ];
    if values.iter().any(|value| !value.is_finite()) {
        return Err(AppError("non_finite_box"));
    }
    if page_width <= 0.0 || page_height <= 0.0 {
        return Err(AppError("invalid_page_dimensions"));
    }
    if raw.x_min < 0.0
        || raw.y_min < 0.0
        || raw.x_max > page_width
        || raw.y_max > page_height
        || raw.x_max <= raw.x_min
        || raw.y_max <= raw.y_min
    {
        return Err(AppError("invalid_box"));
    }
    let bbox = PercentBox {
        x: raw.x_min / page_width * 100.0,
        y: raw.y_min / page_height * 100.0,
        width: (raw.x_max - raw.x_min) / page_width * 100.0,
        height: (raw.y_max - raw.y_min) / page_height * 100.0,
    };
    if [bbox.x, bbox.y, bbox.width, bbox.height]
        .iter()
        .any(|value| !value.is_finite() || *value < 0.0 || *value > 100.0)
    {
        return Err(AppError("invalid_percent_box"));
    }
    Ok(bbox)
}

fn map_regions(
    regions: Vec<RawRegion>,
    page_width: f32,
    page_height: f32,
) -> AppResult<MappedRegions> {
    let mut mapped = Vec::new();
    let mut unresolved_formula = false;

    for (source_index, region) in regions.into_iter().enumerate() {
        let Some(asset_type) = supported_asset_type(&region.label) else {
            continue;
        };
        if !region.confidence.is_finite() || !(0.0..=1.0).contains(&region.confidence) {
            return Err(AppError("invalid_confidence"));
        }
        let bbox = validate_page_box(region.bbox, page_width, page_height)?;
        let text = if asset_type == AssetType::Formula {
            let transcript = match region.transcript {
                Some(value) => value.trim().to_string(),
                None => {
                    unresolved_formula = true;
                    String::new()
                }
            };
            if transcript.is_empty() || transcript.len() > MAX_FORMULA_TEXT_BYTES {
                unresolved_formula = true;
                String::new()
            } else {
                transcript
            }
        } else {
            asset_type.label().to_string()
        };
        mapped.push((
            region.order_index,
            source_index,
            VisualAsset {
                asset_type,
                text,
                confidence: region.confidence,
                bbox,
            },
        ));
    }

    if unresolved_formula {
        return Ok(MappedRegions {
            status: VisualStatus::Unresolved,
            assets: Vec::new(),
        });
    }

    mapped.sort_by(|left, right| match (left.0, right.0) {
        (Some(a), Some(b)) => a.cmp(&b).then_with(|| left.1.cmp(&right.1)),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => left
            .2
            .bbox
            .y
            .total_cmp(&right.2.bbox.y)
            .then_with(|| left.2.bbox.x.total_cmp(&right.2.bbox.x))
            .then_with(|| left.1.cmp(&right.1)),
    });

    Ok(MappedRegions {
        status: VisualStatus::Complete,
        assets: mapped.into_iter().map(|(_, _, asset)| asset).collect(),
    })
}

fn raw_box(bbox: &OarBoundingBox) -> RawBox {
    RawBox {
        x_min: bbox.x_min(),
        y_min: bbox.y_min(),
        x_max: bbox.x_max(),
        y_max: bbox.y_max(),
    }
}

fn same_box(left: RawBox, right: RawBox) -> bool {
    const EPSILON: f32 = 0.01;
    (left.x_min - right.x_min).abs() <= EPSILON
        && (left.y_min - right.y_min).abs() <= EPSILON
        && (left.x_max - right.x_max).abs() <= EPSILON
        && (left.y_max - right.y_max).abs() <= EPSILON
}

fn oar_regions(result: StructureResult) -> Vec<RawRegion> {
    let mut formula_used = vec![false; result.formulas.len()];
    let mut regions = Vec::with_capacity(result.layout_elements.len());

    for element in result.layout_elements {
        let bbox = raw_box(&element.bbox);
        let label = element.element_type.as_str().to_string();
        let mut confidence = element.confidence;
        let transcript = if supported_asset_type(&label) == Some(AssetType::Formula) {
            let matching = result.formulas.iter().enumerate().find(|(index, formula)| {
                !formula_used[*index] && same_box(bbox, raw_box(&formula.bbox))
            });
            if let Some((index, formula)) = matching {
                formula_used[index] = true;
                confidence = formula.confidence;
                Some(formula.latex.clone())
            } else {
                None
            }
        } else {
            None
        };
        regions.push(RawRegion {
            label,
            bbox,
            confidence,
            order_index: element.order_index,
            transcript,
        });
    }

    if formula_used.iter().any(|used| !used) {
        regions.push(RawRegion {
            label: "formula".to_string(),
            bbox: RawBox {
                x_min: 0.0,
                y_min: 0.0,
                x_max: 1.0,
                y_max: 1.0,
            },
            confidence: 0.0,
            order_index: None,
            transcript: None,
        });
    }
    regions
}

fn should_fallback_to_layout_only(error: &str) -> bool {
    const PREFIX: &str = "configuration: table_structure_recognition: table ";
    const SUFFIX: &str =
        " (Unknown): no structure adapter available and cells->html conversion is disabled";
    let Some(middle) = error
        .strip_prefix(PREFIX)
        .and_then(|value| value.strip_suffix(SUFFIX))
    else {
        return false;
    };
    !middle.is_empty() && middle.bytes().all(|byte| byte.is_ascii_digit())
}

fn detect_layout_only_regions(
    page_image: image::RgbImage,
    layout_model: &Path,
) -> AppResult<Vec<RawRegion>> {
    let adapter = LayoutDetectionAdapterBuilder::new()
        .model_config(LayoutModelConfig::pp_doclayout_s())
        .with_config(LayoutDetectionConfig::with_pp_structurev3_defaults())
        .build(layout_model)
        .map_err(|_| AppError("model_load_failed"))?;
    let output = adapter
        .execute(ImageTaskInput::new(vec![page_image]), None)
        .map_err(|_| AppError("inference_failed"))?;
    let elements = output.elements.into_iter().next().unwrap_or_default();
    Ok(elements
        .into_iter()
        .enumerate()
        .map(|(index, element)| RawRegion {
            label: element.element_type,
            bbox: raw_box(&element.bbox),
            confidence: element.score,
            order_index: if output.is_reading_order_sorted {
                u32::try_from(index).ok()
            } else {
                None
            },
            transcript: None,
        })
        .collect())
}

fn run(args: Args) -> AppResult<OpenSourceVisualResult> {
    validate_absolute_file(&args.input)?;
    if args
        .input
        .extension()
        .and_then(|value| value.to_str())
        .is_none_or(|value| !value.eq_ignore_ascii_case("png"))
    {
        return Err(AppError("input_must_be_png"));
    }
    if !is_lowercase_sha256(&args.expected_input_sha256) {
        return Err(AppError("input_sha256_invalid"));
    }
    let (page_image, input_png_sha256) = load_bounded_png_with_sha256(&args.input)?;
    if input_png_sha256 != args.expected_input_sha256 {
        return Err(AppError("input_sha256_mismatch"));
    }
    let (page_width, page_height) = page_image.dimensions();

    let crop_request = match (&args.formula_crop_bbox, &args.formula_crop_rgb_sha256) {
        (Some(bbox), Some(sha256)) => {
            let crop_box = parse_formula_crop_bbox(bbox)?;
            if !is_lowercase_sha256(sha256) {
                return Err(AppError("formula_crop_sha256_invalid"));
            }
            validate_formula_crop_box(crop_box, page_width, page_height)?;
            Some(FormulaCropProvenance {
                bbox: crop_box,
                rgb_sha256: sha256.clone(),
            })
        }
        (None, None) => None,
        _ => return Err(AppError("formula_crop_arguments_incomplete")),
    };

    let model_snapshots = tempfile::Builder::new()
        .prefix("sgk-ocr-model-snapshots-")
        .tempdir()
        .map_err(|_| AppError("model_snapshot_failed"))?;
    let layout_model = snapshot_pinned_file(
        &args.layout_model,
        model_snapshots.path(),
        "pp-doclayout-s.onnx",
        LAYOUT_MODEL_BYTES,
        LAYOUT_MODEL_SHA256,
    )?;

    let formula_enabled = args.formula_model.is_some();
    let formula_paths = match (&args.formula_model, &args.formula_tokenizer) {
        (Some(model), Some(tokenizer)) => Some((
            snapshot_pinned_file(
                model,
                model_snapshots.path(),
                "pp-formulanet-s.onnx",
                FORMULA_MODEL_BYTES,
                FORMULA_MODEL_SHA256,
            )?,
            snapshot_pinned_file(
                tokenizer,
                model_snapshots.path(),
                "pp-formulanet-tokenizer.json",
                FORMULA_TOKENIZER_BYTES,
                FORMULA_TOKENIZER_SHA256,
            )?,
        )),
        _ => None,
    };

    let (mapped, pipeline_variant) = if let Some(crop) = crop_request.as_ref() {
        let Some((formula_model, formula_tokenizer)) = formula_paths.as_ref() else {
            return Err(AppError("formula_crop_models_required"));
        };
        (
            recognize_source_associated_formula_crop(
                &page_image,
                crop.bbox,
                &crop.rgb_sha256,
                formula_model,
                formula_tokenizer,
            )?,
            PipelineVariant::FormulaCrop,
        )
    } else {
        let mut builder = OARStructureBuilder::new(layout_model.clone())
            .layout_model_name("PP-DocLayout-S")
            .image_batch_size(1)
            .region_batch_size(1);
        if let Some((model, tokenizer)) = formula_paths {
            builder = builder
                .with_formula_recognition(model, tokenizer, "pp_formulanet")
                .formula_recognition_config(formula_recognition_config());
        }
        let analyzer = builder.build().map_err(|_| AppError("model_load_failed"))?;
        let (regions, pipeline_variant) = match analyzer.predict_image(page_image.clone()) {
            Ok(result) => (oar_regions(result), PipelineVariant::Structure),
            Err(error) if should_fallback_to_layout_only(&error.to_string()) => (
                detect_layout_only_regions(page_image, &layout_model)?,
                PipelineVariant::LayoutOnlyTableFallback,
            ),
            Err(_) => return Err(AppError("inference_failed")),
        };
        (
            map_regions(regions, page_width as f32, page_height as f32)?,
            pipeline_variant,
        )
    };

    Ok(OpenSourceVisualResult {
        version: RESULT_VERSION,
        engine: ENGINE,
        engine_version: ENGINE_VERSION,
        layout_model_sha256: LAYOUT_MODEL_SHA256,
        formula_model_sha256: formula_enabled.then_some(FORMULA_MODEL_SHA256),
        formula_tokenizer_sha256: formula_enabled.then_some(FORMULA_TOKENIZER_SHA256),
        inference_mode: if crop_request.is_some() {
            InferenceMode::FormulaCrop
        } else {
            InferenceMode::Page
        },
        pipeline_variant,
        input_png_sha256,
        formula_crop: crop_request,
        status: mapped.status,
        assets: mapped.assets,
    })
}

fn main() -> ExitCode {
    let started = Instant::now();
    let args = match Args::try_parse() {
        Ok(args) => args,
        Err(error) => {
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) {
                return match error.print() {
                    Ok(()) => ExitCode::SUCCESS,
                    Err(_) => {
                        eprintln!("sgk_ocr_sidecar_error code=argument_output_failed");
                        ExitCode::FAILURE
                    }
                };
            }
            eprintln!("sgk_ocr_sidecar_error code=invalid_arguments");
            return ExitCode::FAILURE;
        }
    };
    match run(args) {
        Ok(result) => match serde_json::to_string(&result) {
            Ok(json) => {
                println!("{json}");
                eprintln!(
                    "sgk_ocr_sidecar status={:?} assets={} formula={} elapsed_ms={}",
                    result.status,
                    result.assets.len(),
                    if result.formula_model_sha256.is_some() {
                        "enabled"
                    } else {
                        "disabled"
                    },
                    started.elapsed().as_millis()
                );
                ExitCode::SUCCESS
            }
            Err(_) => {
                eprintln!("sgk_ocr_sidecar_error code=json_serialization_failed");
                ExitCode::FAILURE
            }
        },
        Err(error) => {
            eprintln!("sgk_ocr_sidecar_error code={}", error.0);
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::Write as _;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    use image::{Rgb, RgbImage};
    use oar_ocr::domain::structure::{
        FormulaResult, LayoutElement, LayoutElementType, StructureResult,
    };
    use oar_ocr::processors::BoundingBox as OarBoundingBox;
    use sha2::{Digest, Sha256};

    use super::{
        AssetType, FORMULA_MODEL_SHA256, FORMULA_TOKENIZER_SHA256, InferenceMode,
        LAYOUT_MODEL_SHA256, MAX_PNG_FILE_BYTES, OpenSourceVisualResult, PipelineVariant,
        PixelCropBox, RawBox, RawRegion, VisualStatus, checked_pixel_allocation,
        copy_bounded_model_snapshot, formula_recognition_config, is_lowercase_sha256,
        load_bounded_png, map_regions, oar_regions, parse_formula_crop_bbox,
        recognize_source_associated_formula_crop, should_fallback_to_layout_only,
        snapshot_pinned_file, validate_absolute_file, validate_png_geometry,
    };

    static TEMP_ID: AtomicU64 = AtomicU64::new(0);

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "sgk-ocr-sidecar-{}-{}-{name}",
            std::process::id(),
            TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ))
    }

    fn region(
        label: &str,
        bbox: [f32; 4],
        confidence: f32,
        order_index: Option<u32>,
        transcript: Option<&str>,
    ) -> RawRegion {
        RawRegion {
            label: label.to_string(),
            bbox: RawBox {
                x_min: bbox[0],
                y_min: bbox[1],
                x_max: bbox[2],
                y_max: bbox[3],
            },
            confidence,
            order_index,
            transcript: transcript.map(str::to_string),
        }
    }

    #[test]
    fn maps_only_supported_oar_labels_without_fabricating_non_formula_text() {
        let mapped = map_regions(
            vec![
                region("image", [0.0, 0.0, 10.0, 10.0], 0.9, Some(1), None),
                region("table", [10.0, 0.0, 20.0, 10.0], 0.8, Some(2), None),
                region("chart", [20.0, 0.0, 30.0, 10.0], 0.7, Some(3), None),
                region("algorithm", [30.0, 0.0, 40.0, 10.0], 0.6, Some(4), None),
                region(
                    "formula",
                    [40.0, 0.0, 50.0, 10.0],
                    0.95,
                    Some(5),
                    Some("x^2"),
                ),
                region("text", [50.0, 0.0, 60.0, 10.0], 0.99, Some(6), None),
                region("header", [60.0, 0.0, 70.0, 10.0], 0.99, Some(7), None),
            ],
            100.0,
            100.0,
        )
        .expect("supported regions should map");

        assert_eq!(mapped.status, VisualStatus::Complete);
        assert_eq!(
            mapped
                .assets
                .iter()
                .map(|asset| asset.asset_type)
                .collect::<Vec<_>>(),
            vec![
                AssetType::Image,
                AssetType::Table,
                AssetType::Diagram,
                AssetType::Diagram,
                AssetType::Formula,
            ]
        );
        assert_eq!(mapped.assets[0].text, "image");
        assert_eq!(mapped.assets[1].text, "table");
        assert_eq!(mapped.assets[2].text, "diagram");
        assert_eq!(mapped.assets[3].text, "diagram");
        assert_eq!(mapped.assets[4].text, "x^2");
    }

    #[test]
    fn converts_pixel_boxes_to_page_relative_percentages() {
        let mapped = map_regions(
            vec![region(
                "image",
                [20.0, 40.0, 100.0, 200.0],
                0.75,
                Some(1),
                None,
            )],
            200.0,
            400.0,
        )
        .expect("valid box should map");

        assert_eq!(mapped.assets[0].bbox.x, 10.0);
        assert_eq!(mapped.assets[0].bbox.y, 10.0);
        assert_eq!(mapped.assets[0].bbox.width, 40.0);
        assert_eq!(mapped.assets[0].bbox.height, 40.0);
    }

    #[test]
    fn marks_formula_without_a_non_empty_transcript_unresolved_and_emits_no_assets() {
        for transcript in [None, Some(""), Some("   ")] {
            let mapped = map_regions(
                vec![region(
                    "formula",
                    [1.0, 2.0, 9.0, 8.0],
                    0.8,
                    Some(1),
                    transcript,
                )],
                10.0,
                10.0,
            )
            .expect("missing transcript is an unresolved result, not malformed geometry");
            assert_eq!(mapped.status, VisualStatus::Unresolved);
            assert!(mapped.assets.is_empty());
        }
    }

    #[test]
    fn preserves_stable_reading_order_then_uses_spatial_order_for_unordered_regions() {
        let mapped = map_regions(
            vec![
                region("image", [80.0, 80.0, 90.0, 90.0], 0.7, None, None),
                region("image", [20.0, 20.0, 30.0, 30.0], 0.8, Some(2), None),
                region("image", [10.0, 10.0, 20.0, 20.0], 0.9, Some(1), None),
                region("image", [5.0, 80.0, 15.0, 90.0], 0.6, None, None),
            ],
            100.0,
            100.0,
        )
        .expect("regions should map");

        assert_eq!(
            mapped
                .assets
                .iter()
                .map(|asset| asset.bbox.x)
                .collect::<Vec<_>>(),
            vec![10.0, 20.0, 5.0, 80.0]
        );
    }

    #[test]
    fn rejects_empty_out_of_page_and_non_finite_boxes() {
        for bbox in [
            [1.0, 1.0, 1.0, 2.0],
            [1.0, 1.0, 2.0, 1.0],
            [-1.0, 1.0, 2.0, 2.0],
            [1.0, 1.0, 11.0, 2.0],
            [f32::NAN, 1.0, 2.0, 2.0],
            [1.0, 1.0, f32::INFINITY, 2.0],
        ] {
            assert!(
                map_regions(vec![region("image", bbox, 0.8, Some(1), None)], 10.0, 10.0,).is_err()
            );
        }
    }

    #[test]
    fn rejects_relative_or_missing_model_and_input_paths() {
        assert!(validate_absolute_file(Path::new("relative/model.onnx")).is_err());
        assert!(validate_absolute_file(Path::new("/definitely/missing/model.onnx")).is_err());
    }

    #[test]
    fn formula_enabled_configuration_forces_single_item_batches() {
        let config = formula_recognition_config();

        assert_eq!(config.batch_size, 1);
        assert_eq!(config.score_threshold, 0.0);
        assert_eq!(config.max_length, 1536);
    }

    #[test]
    fn parses_only_one_positive_four_integer_formula_crop_bbox() {
        assert_eq!(
            parse_formula_crop_bbox("12,34,56,78").expect("valid crop bbox"),
            PixelCropBox {
                x: 12,
                y: 34,
                width: 56,
                height: 78,
            }
        );
        for invalid in ["12,34,56", "12,34,56,78,90", "12,34,0,78", "-1,34,56,78"] {
            assert!(parse_formula_crop_bbox(invalid).is_err());
        }
    }

    #[test]
    fn requires_lowercase_formula_crop_sha_and_resolves_mismatched_pixels_without_inference() {
        assert!(is_lowercase_sha256(&"a".repeat(64)));
        assert!(!is_lowercase_sha256(&"A".repeat(64)));
        assert!(!is_lowercase_sha256(&"a".repeat(63)));

        let page = RgbImage::from_pixel(8, 6, Rgb([12, 34, 56]));
        let mapped = recognize_source_associated_formula_crop(
            &page,
            PixelCropBox {
                x: 1,
                y: 1,
                width: 4,
                height: 3,
            },
            &"0".repeat(64),
            Path::new("/missing/formula.onnx"),
            Path::new("/missing/tokenizer.json"),
        )
        .expect("a source-hash mismatch is unresolved before model inference");

        assert_eq!(mapped.status, VisualStatus::Unresolved);
        assert!(mapped.assets.is_empty());
    }

    #[test]
    fn formula_enabled_json_names_both_exact_formulanet_artifacts() {
        let result = OpenSourceVisualResult {
            version: "sgk-open-source-visual-v1",
            engine: "oar-ocr",
            engine_version: "0.9.0",
            layout_model_sha256: LAYOUT_MODEL_SHA256,
            formula_model_sha256: Some(FORMULA_MODEL_SHA256),
            formula_tokenizer_sha256: Some(FORMULA_TOKENIZER_SHA256),
            inference_mode: InferenceMode::Page,
            pipeline_variant: PipelineVariant::Structure,
            input_png_sha256: "a".repeat(64),
            formula_crop: None,
            status: VisualStatus::Complete,
            assets: Vec::new(),
        };

        let json = serde_json::to_value(result).expect("serialize visual result");
        assert_eq!(
            json.get("formulaTokenizerSha256")
                .and_then(|value| value.as_str()),
            Some(FORMULA_TOKENIZER_SHA256)
        );
    }

    #[test]
    fn associates_oar_formula_results_with_layout_regions() {
        let formula_box = OarBoundingBox::from_coords(10.0, 20.0, 80.0, 60.0);
        let image_box = OarBoundingBox::from_coords(0.0, 70.0, 90.0, 100.0);
        let mut formula_element =
            LayoutElement::new(formula_box.clone(), LayoutElementType::Formula, 0.61);
        formula_element.order_index = Some(1);
        let mut image_element = LayoutElement::new(image_box, LayoutElementType::Image, 0.82);
        image_element.order_index = Some(2);
        let result = StructureResult::new("in-memory", 0)
            .with_layout_elements(vec![formula_element, image_element])
            .with_formulas(vec![FormulaResult::new(formula_box, "x^2 + y^2", 0.97)]);

        let regions = oar_regions(result);

        assert_eq!(regions.len(), 2);
        assert_eq!(regions[0].label, "formula");
        assert_eq!(regions[0].transcript.as_deref(), Some("x^2 + y^2"));
        assert_eq!(regions[0].confidence, 0.97);
        assert_eq!(regions[0].order_index, Some(1));
        assert_eq!(regions[1].label, "image");
        assert_eq!(regions[1].transcript, None);
    }

    #[test]
    fn falls_back_only_for_missing_table_structure_adapter() {
        assert!(should_fallback_to_layout_only(
            "configuration: table_structure_recognition: table 0 (Unknown): no structure adapter available and cells->html conversion is disabled"
        ));
        assert!(!should_fallback_to_layout_only(
            "inference failed in model 'Scale-Aware Detector': failed to run inference"
        ));
        assert!(!should_fallback_to_layout_only(
            "configuration: formula_recognition: no structure adapter available"
        ));
        assert!(!should_fallback_to_layout_only(
            "configuration: table_structure_recognition: table 0 (Unknown): no structure adapter available for another conversion"
        ));
    }

    #[test]
    fn rejects_unassociated_oar_formula_results() {
        let layout_box = OarBoundingBox::from_coords(10.0, 20.0, 80.0, 60.0);
        let recognition_box = OarBoundingBox::from_coords(11.0, 20.0, 80.0, 60.0);
        let result = StructureResult::new("in-memory", 0)
            .with_layout_elements(vec![LayoutElement::new(
                layout_box,
                LayoutElementType::Formula,
                0.61,
            )])
            .with_formulas(vec![FormulaResult::new(recognition_box, "x", 0.97)]);

        let mapped = map_regions(oar_regions(result), 100.0, 100.0)
            .expect("unassociated formula evidence should fail closed as unresolved");

        assert_eq!(mapped.status, VisualStatus::Unresolved);
        assert!(mapped.assets.is_empty());
    }

    #[test]
    fn loads_a_small_png_only_after_bounded_geometry_validation() {
        let path = temp_path("valid.png");
        RgbImage::from_pixel(8, 6, Rgb([12, 34, 56]))
            .save(&path)
            .expect("write test PNG");

        let image = load_bounded_png(&path).expect("bounded PNG should decode");

        assert_eq!(image.dimensions(), (8, 6));
        fs::remove_file(path).expect("remove test PNG");
    }

    #[test]
    fn rejects_png_file_bytes_before_reading_or_decoding() {
        let path = temp_path("oversized.png");
        let file = fs::File::create(&path).expect("create sparse fixture");
        file.set_len(MAX_PNG_FILE_BYTES + 1)
            .expect("set sparse fixture length");
        drop(file);

        let error = load_bounded_png(&path).expect_err("oversized PNG must fail closed");

        assert_eq!(error.0, "png_file_too_large");
        fs::remove_file(path).expect("remove sparse fixture");
    }

    #[test]
    fn rejects_png_dimension_and_pixel_count_limits() {
        assert_eq!(
            validate_png_geometry(8_193, 1)
                .expect_err("width must be bounded")
                .0,
            "png_dimensions_too_large"
        );
        assert_eq!(
            validate_png_geometry(8_000, 5_001)
                .expect_err("pixel count must be bounded")
                .0,
            "png_pixel_count_too_large"
        );
        assert_eq!(
            validate_png_geometry(0, 1)
                .expect_err("zero width must fail")
                .0,
            "invalid_png_dimensions"
        );
    }

    #[test]
    fn checked_pixel_arithmetic_rejects_overflow() {
        assert_eq!(
            checked_pixel_allocation(u64::MAX, 2, 3)
                .expect_err("pixel multiplication must be checked")
                .0,
            "png_geometry_overflow"
        );
        assert_eq!(
            checked_pixel_allocation(8, 6, 3).expect("valid geometry"),
            (48, 144)
        );
    }

    #[test]
    fn rejects_invalid_png_payload_before_inference() {
        let path = temp_path("invalid.png");
        let mut bytes = vec![0_u8; 33];
        bytes[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        bytes[8..12].copy_from_slice(&13_u32.to_be_bytes());
        bytes[12..16].copy_from_slice(b"IHDR");
        bytes[16..20].copy_from_slice(&1_u32.to_be_bytes());
        bytes[20..24].copy_from_slice(&1_u32.to_be_bytes());
        fs::write(&path, bytes).expect("write malformed PNG");

        let error = load_bounded_png(&path).expect_err("malformed PNG must not reach OAR");

        assert_eq!(error.0, "invalid_png");
        fs::remove_file(path).expect("remove malformed fixture");
    }

    #[test]
    fn inference_uses_a_verified_private_model_snapshot() {
        let root = temp_path("model-snapshot");
        fs::create_dir(&root).expect("create snapshot root");
        let source = root.join("source.onnx");
        let snapshot_dir = root.join("private");
        fs::create_dir(&snapshot_dir).expect("create private snapshot directory");
        let original = b"verified model fixture";
        fs::write(&source, original).expect("write source model");
        let expected_sha = format!("{:x}", Sha256::digest(original));

        let snapshot = snapshot_pinned_file(
            &source,
            &snapshot_dir,
            "pinned.onnx",
            original.len() as u64,
            &expected_sha,
        )
        .expect("snapshot verified model");
        fs::write(&source, b"changed after verification").expect("replace source model");

        assert_eq!(fs::read(snapshot).expect("read snapshot"), original);
        fs::remove_dir_all(root).expect("remove snapshot fixture");
    }

    #[test]
    fn bounded_model_copy_rejects_append_after_metadata_check() {
        let root = temp_path("growing-model-snapshot");
        fs::create_dir(&root).expect("create model root");
        let source = root.join("source.onnx");
        let target = root.join("snapshot.onnx");
        let original = b"verified model";
        fs::write(&source, original).expect("write original model");
        let mut input = fs::OpenOptions::new()
            .read(true)
            .open(&source)
            .expect("open model before growth");
        assert_eq!(
            input.metadata().expect("stat original model").len(),
            original.len() as u64
        );
        let mut appender = fs::OpenOptions::new()
            .append(true)
            .open(&source)
            .expect("open append handle");
        appender
            .write_all(b"concurrent append")
            .expect("append after stat");
        appender.sync_all().expect("sync append");
        let mut output = fs::File::create(&target).expect("create snapshot");

        let error = copy_bounded_model_snapshot(&mut input, &mut output, original.len() as u64)
            .expect_err("growth after stat must fail closed");

        assert_eq!(error.0, "model_size_mismatch");
        assert_eq!(
            output.metadata().expect("stat bounded snapshot").len(),
            original.len() as u64 + 1
        );
        fs::remove_dir_all(root).expect("remove growing model fixture");
    }

    #[test]
    fn bounded_model_copy_rejects_expected_size_overflow() {
        let root = temp_path("overflow-model-snapshot");
        fs::create_dir(&root).expect("create model root");
        let source = root.join("source.onnx");
        let target = root.join("snapshot.onnx");
        fs::write(&source, []).expect("write empty source");
        let mut input = fs::File::open(&source).expect("open empty source");
        let mut output = fs::File::create(&target).expect("create empty target");

        let error = copy_bounded_model_snapshot(&mut input, &mut output, u64::MAX)
            .expect_err("expected bytes plus one must use checked arithmetic");

        assert_eq!(error.0, "model_size_overflow");
        assert_eq!(output.metadata().expect("stat empty target").len(), 0);
        fs::remove_dir_all(root).expect("remove overflow fixture");
    }
}
