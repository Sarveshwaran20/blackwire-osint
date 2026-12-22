"""
BLACKWIRE Deep Transfer-Learning Vehicle Type & Make/Model Trainer
Downloads real vehicle photographs from public Hugging Face datasets:
  - tanganke/stanford_cars (Make, Model & Body Type)
  - aryadytm/vehicle-classification (Bus, Truck, Motorcycle, Van, Car)
Extracts 1001-dim deep visual embeddings via MobileNetV2 (public/models/mobilenetv2_q.onnx),
trains two multi-layer perceptrons with Adam + L2 regularization on strict image-level
80/20 train/validation splits (with horizontal-flip augmentation on train only),
and exports weights + metrics + held-out sample images for live browser inference.
"""

from __future__ import annotations
import concurrent.futures
import io
import json
from pathlib import Path
import urllib.parse
import urllib.request

import numpy as np
import onnxruntime as ort
from PIL import Image

RNG = np.random.default_rng(42)

ROOT = Path(__file__).resolve().parent.parent
ONNX_PATH = ROOT / "public" / "models" / "mobilenetv2_q.onnx"
OUT_JSON = ROOT / "src" / "ml" / "vehicleModels.json"
SAMPLES_DIR = ROOT / "public" / "samples"
SAMPLES_MANIFEST = ROOT / "src" / "ml" / "sampleManifest.json"

TYPE_LABELS = [
    "Sedan",
    "SUV",
    "Coupe / Sports",
    "Pickup / Truck",
    "Van / Minivan",
    "Bus",
    "Motorcycle",
]

MODEL_LABELS = [
    "BMW (3/M3/X5)",
    "Mercedes-Benz (C/E/S)",
    "Audi (A5/S4/R8)",
    "Ford (F-150/Mustang)",
    "Chevrolet (Silverado/Corvette)",
    "Dodge (Charger/Ram)",
    "Toyota (Camry/4Runner)",
    "Honda (Accord/Odyssey)",
    "Jeep (Wrangler/Cherokee)",
    "Volkswagen (Golf/Beetle)",
    "Hyundai (Sonata/Tucson)",
    "Porsche / Exotic",
]


def fetch_json(url: str, timeout: int = 12) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "BLACKWIRE-ML-Trainer/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_image(url: str, timeout: int = 12) -> Image.Image | None:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "BLACKWIRE-ML-Trainer/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
        img = Image.open(io.BytesIO(raw)).convert("RGB")
        return img
    except Exception:
        return None


def preprocess_mobilenet(img: Image.Image) -> np.ndarray:
    """Matches onnx-community/mobilenet_v2_1.0_224 preprocessor_config.json."""
    w, h = img.size
    if w < h:
        new_w = 256
        new_h = int(round(h * (256 / w)))
    else:
        new_h = 256
        new_w = int(round(w * (256 / h)))
    resized = img.resize((new_w, new_h), Image.Resampling.BILINEAR)
    left = (new_w - 224) // 2
    top = (new_h - 224) // 2
    cropped = resized.crop((left, top, left + 224, top + 224))
    arr = np.asarray(cropped, dtype=np.float32)
    arr = (arr / 127.5) - 1.0  # mean=0.5, std=0.5 on [0,1]
    chw = np.transpose(arr, (2, 0, 1))[None, ...]  # [1, 3, 224, 224]
    return chw


def map_stanford_type(name: str) -> int | None:
    u = name.upper()
    if "SEDAN" in u:
        return 0  # Sedan
    if "SUV" in u:
        return 1  # SUV
    if "COUPE" in u or "CONVERTIBLE" in u or "ROADSTER" in u:
        return 2  # Coupe / Sports
    if "CAB" in u or "PICKUP" in u or "SUT" in u:
        return 3  # Pickup / Truck
    if "VAN" in u or "MINIVAN" in u:
        return 4  # Van / Minivan
    return None


def map_stanford_make(name: str) -> int | None:
    u = name.upper()
    if u.startswith("BMW "):
        return 0
    if u.startswith("MERCEDES-BENZ "):
        return 1
    if u.startswith("AUDI "):
        return 2
    if u.startswith("FORD "):
        return 3
    if u.startswith("CHEVROLET "):
        return 4
    if u.startswith("DODGE "):
        return 5
    if u.startswith("TOYOTA "):
        return 6
    if u.startswith("HONDA "):
        return 7
    if u.startswith("JEEP "):
        return 8
    if u.startswith("VOLKSWAGEN "):
        return 9
    if u.startswith("HYUNDAI "):
        return 10
    if (
        u.startswith("PORSCHE ")
        or u.startswith("FERRARI ")
        or u.startswith("LAMBORGHINI ")
        or u.startswith("ASTON MARTIN ")
        or u.startswith("MCLAREN ")
    ):
        return 11
    return None


def map_aryadytm_type(name: str) -> int | None:
    u = name.upper()
    if u == "TRUCK":
        return 3
    if u in ("VAN", "AMBULANCE"):
        return 4
    if u == "BUS":
        return 5
    if u == "MOTORCYCLE":
        return 6
    return None


def collect_hf_samples() -> tuple[list[dict], list[dict]]:
    print("Querying Hugging Face datasets-server for vehicle datasets...")

    # 1. aryadytm/vehicle-classification (Bus, Motorcycle, Truck, Van)
    arya_meta = fetch_json(
        "https://datasets-server.huggingface.co/rows?dataset=aryadytm%2Fvehicle-classification&config=default&split=train&offset=0&length=1"
    )
    arya_names = arya_meta["features"][1]["type"]["names"]
    arya_offsets = list(range(0, arya_meta["num_rows_total"], 100))

    # 2. tanganke/stanford_cars (Make/Model + Sedan/SUV/Coupe/Pickup/Van)
    cars_meta = fetch_json(
        "https://datasets-server.huggingface.co/rows?dataset=tanganke%2Fstanford_cars&config=default&split=train&offset=0&length=1"
    )
    cars_names = cars_meta["features"][1]["type"]["names"]
    cars_offsets = list(range(0, cars_meta["num_rows_total"], 190))

    type_buckets: dict[int, list[dict]] = {i: [] for i in range(len(TYPE_LABELS))}
    model_buckets: dict[int, list[dict]] = {i: [] for i in range(len(MODEL_LABELS))}

    def grab_batch(ds: str, split: str, offset: int):
        url = (
            f"https://datasets-server.huggingface.co/rows?dataset={urllib.parse.quote(ds, safe='')}"
            f"&config=default&split={split}&offset={offset}&length=100"
        )
        try:
            return ds, fetch_json(url, timeout=14)
        except Exception:
            return ds, None

    tasks = [("aryadytm/vehicle-classification", "train", o) for o in arya_offsets] + [
        ("tanganke/stanford_cars", "train", o) for o in cars_offsets
    ]

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for ds, res in ex.map(lambda args: grab_batch(*args), tasks):
            if not res or "rows" not in res:
                continue
            for item in res["rows"]:
                row = item["row"]
                img_src = row.get("image", {}).get("src")
                lbl_idx = row.get("label")
                if not img_src or lbl_idx is None:
                    continue
                if ds == "aryadytm/vehicle-classification":
                    raw_name = arya_names[lbl_idx]
                    t_cls = map_aryadytm_type(raw_name)
                    if t_cls is not None and len(type_buckets[t_cls]) < 110:
                        type_buckets[t_cls].append(
                            {"url": img_src, "label": t_cls, "raw": raw_name, "dataset": ds}
                        )
                else:
                    raw_name = cars_names[lbl_idx]
                    t_cls = map_stanford_type(raw_name)
                    if t_cls is not None and len(type_buckets[t_cls]) < 110:
                        type_buckets[t_cls].append(
                            {"url": img_src, "label": t_cls, "raw": raw_name, "dataset": ds}
                        )
                    m_cls = map_stanford_make(raw_name)
                    if m_cls is not None and len(model_buckets[m_cls]) < 85:
                        model_buckets[m_cls].append(
                            {"url": img_src, "label": m_cls, "raw": raw_name, "dataset": ds}
                        )

    # Also grab stanford_cars test split if any make/model bucket is light
    cars_test_meta = fetch_json(
        "https://datasets-server.huggingface.co/rows?dataset=tanganke%2Fstanford_cars&config=default&split=test&offset=0&length=1"
    )
    test_offsets = list(range(0, cars_test_meta["num_rows_total"], 240))
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for _, res in ex.map(
            lambda o: grab_batch("tanganke/stanford_cars", "test", o), test_offsets
        ):
            if not res or "rows" not in res:
                continue
            for item in res["rows"]:
                row = item["row"]
                img_src = row.get("image", {}).get("src")
                lbl_idx = row.get("label")
                if not img_src or lbl_idx is None:
                    continue
                raw_name = cars_names[lbl_idx]
                m_cls = map_stanford_make(raw_name)
                if m_cls is not None and len(model_buckets[m_cls]) < 85:
                    model_buckets[m_cls].append(
                        {"url": img_src, "label": m_cls, "raw": raw_name, "dataset": "tanganke/stanford_cars:test"}
                    )

    type_records = [r for b in type_buckets.values() for r in b]
    model_records = [r for b in model_buckets.values() for r in b]

    print(
        "Collected candidate URLs -> Type:",
        {TYPE_LABELS[k]: len(v) for k, v in type_buckets.items()},
    )
    print(
        "Collected candidate URLs -> Make/Model:",
        {MODEL_LABELS[k]: len(v) for k, v in model_buckets.items()},
    )
    return type_records, model_records


def extract_embeddings(
    records: list[dict], sess: ort.InferenceSession, input_name: str
) -> list[dict]:
    """Downloads real images in parallel and extracts MobileNetV2 normal + flipped embeddings."""
    unique_urls = list({r["url"] for r in records})
    img_cache: dict[str, Image.Image] = {}

    print(f"Downloading {len(unique_urls)} unique real Hugging Face images...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        for url, img in ex.map(lambda u: (u, download_image(u)), unique_urls):
            if img is not None:
                img_cache[url] = img

    print(f"Successfully decoded {len(img_cache)}/{len(unique_urls)} images. Extracting ONNX embeddings...")
    emb_cache: dict[str, tuple[np.ndarray, np.ndarray]] = {}

    # Batch inference for speed
    urls_ready = list(img_cache.keys())
    batch_size = 32
    for i in range(0, len(urls_ready), batch_size):
        batch_urls = urls_ready[i : i + batch_size]
        tensors_orig = np.concatenate(
            [preprocess_mobilenet(img_cache[u]) for u in batch_urls], axis=0
        )
        tensors_flip = np.concatenate(
            [
                preprocess_mobilenet(img_cache[u].transpose(Image.Transpose.FLIP_LEFT_RIGHT))
                for u in batch_urls
            ],
            axis=0,
        )
        out_orig = sess.run(None, {input_name: tensors_orig})[0]
        out_flip = sess.run(None, {input_name: tensors_flip})[0]
        for j, u in enumerate(batch_urls):
            emb_cache[u] = (out_orig[j].astype(np.float64), out_flip[j].astype(np.float64))

    enriched: list[dict] = []
    for r in records:
        if r["url"] in emb_cache:
            e_orig, e_flip = emb_cache[r["url"]]
            enriched.append(
                {
                    **r,
                    "emb": e_orig,
                    "emb_flip": e_flip,
                    "img": img_cache[r["url"]],
                }
            )
    return enriched


def relu(x: np.ndarray) -> np.ndarray:
    return np.maximum(0.0, x)


def softmax(logits: np.ndarray) -> np.ndarray:
    s = logits - np.max(logits, axis=1, keepdims=True)
    e = np.exp(s)
    return e / np.sum(e, axis=1, keepdims=True)


def train_head(
    items: list[dict],
    labels: list[str],
    name: str,
    hidden_dims: tuple[int, int],
    epochs: int = 240,
    lr: float = 0.003,
    l2_reg: float = 2e-3,
) -> tuple[dict, list[dict]]:
    # Group-by-URL split so original & flipped never cross train/val boundary
    idx = RNG.permutation(len(items))
    split = int(0.8 * len(items))
    tr_items = [items[i] for i in idx[:split]]
    va_items = [items[i] for i in idx[split:]]

    # Train uses both original + horizontal flip embeddings; Val uses ONLY unseen original images
    X_tr_raw = np.vstack([it["emb"] for it in tr_items] + [it["emb_flip"] for it in tr_items])
    y_tr = np.array([it["label"] for it in tr_items] + [it["label"] for it in tr_items], dtype=np.int64)

    X_va_raw = np.vstack([it["emb"] for it in va_items])
    y_va = np.array([it["label"] for it in va_items], dtype=np.int64)

    # L2-normalize embeddings then standardize
    X_tr_l2 = X_tr_raw / np.maximum(np.linalg.norm(X_tr_raw, axis=1, keepdims=True), 1e-8)
    X_va_l2 = X_va_raw / np.maximum(np.linalg.norm(X_va_raw, axis=1, keepdims=True), 1e-8)

    mean = X_tr_l2.mean(axis=0)
    std = np.where(X_tr_l2.std(axis=0) < 1e-6, 1.0, X_tr_l2.std(axis=0))

    X_tr = (X_tr_l2 - mean) / std
    X_va = (X_va_l2 - mean) / std

    d_in = X_tr.shape[1]
    h1, h2 = hidden_dims
    c = len(labels)

    W1 = RNG.normal(0, np.sqrt(2.0 / d_in), (d_in, h1))
    b1 = np.zeros((1, h1))
    W2 = RNG.normal(0, np.sqrt(2.0 / h1), (h1, h2))
    b2 = np.zeros((1, h2))
    W3 = RNG.normal(0, np.sqrt(2.0 / h2), (h2, c))
    b3 = np.zeros((1, c))

    params = [W1, b1, W2, b2, W3, b3]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    beta1, beta2, eps = 0.9, 0.999, 1e-8

    y_tr_oh = np.eye(c)[y_tr]
    n_tr = len(X_tr)

    best_val_acc = -1.0
    best_params = [p.copy() for p in params]
    final_loss = 0.0

    for step in range(1, epochs + 1):
        # Inverted dropout (0.25) on hidden layers during training to prevent overfitting
        z1 = X_tr @ params[0] + params[1]
        a1 = relu(z1)
        mask1 = (RNG.random(a1.shape) > 0.25).astype(np.float64) / 0.75
        a1_d = a1 * mask1

        z2 = a1_d @ params[2] + params[3]
        a2 = relu(z2)
        mask2 = (RNG.random(a2.shape) > 0.20).astype(np.float64) / 0.80
        a2_d = a2 * mask2

        logits = a2_d @ params[4] + params[5]
        probs = softmax(logits)

        ce = -np.mean(np.sum(y_tr_oh * np.log(np.clip(probs, 1e-9, 1.0)), axis=1))
        reg = 0.5 * l2_reg * (np.sum(params[0] ** 2) + np.sum(params[2] ** 2) + np.sum(params[4] ** 2))
        final_loss = float(ce + reg)

        dz3 = (probs - y_tr_oh) / n_tr
        dW3 = a2_d.T @ dz3 + l2_reg * params[4]
        db3 = np.sum(dz3, axis=0, keepdims=True)

        da2 = (dz3 @ params[4].T) * mask2
        dz2 = da2 * (z2 > 0)
        dW2 = a1_d.T @ dz2 + l2_reg * params[2]
        db2 = np.sum(dz2, axis=0, keepdims=True)

        da1 = (dz2 @ params[2].T) * mask1
        dz1 = da1 * (z1 > 0)
        dW1 = X_tr.T @ dz1 + l2_reg * params[0]
        db1 = np.sum(dz1, axis=0, keepdims=True)

        for i, g in enumerate([dW1, db1, dW2, db2, dW3, db3]):
            m[i] = beta1 * m[i] + (1.0 - beta1) * g
            v[i] = beta2 * v[i] + (1.0 - beta2) * (g ** 2)
            m_h = m[i] / (1.0 - beta1 ** step)
            v_h = v[i] / (1.0 - beta2 ** step)
            params[i] -= lr * m_h / (np.sqrt(v_h) + eps)

        if step % 10 == 0 or step == epochs:
            va_logits = relu(relu(X_va @ params[0] + params[1]) @ params[2] + params[3]) @ params[4] + params[5]
            va_acc = float(np.mean(np.argmax(va_logits, axis=1) == y_va))
            if va_acc >= best_val_acc:
                best_val_acc = va_acc
                best_params = [p.copy() for p in params]

    tr_logits = relu(relu(X_tr @ best_params[0] + best_params[1]) @ best_params[2] + best_params[3]) @ best_params[4] + best_params[5]
    train_acc = float(np.mean(np.argmax(tr_logits, axis=1) == y_tr))

    va_logits = relu(relu(X_va @ best_params[0] + best_params[1]) @ best_params[2] + best_params[3]) @ best_params[4] + best_params[5]
    va_preds = np.argmax(va_logits, axis=1)
    top3_va = float(np.mean([y_va[i] in np.argsort(va_logits[i])[-3:] for i in range(len(y_va))]))

    model_dict = {
        "name": name,
        "labels": labels,
        "l2Normalize": True,
        "mean": np.round(mean, 5).tolist(),
        "std": np.round(std, 5).tolist(),
        "weights": [
            np.round(best_params[0], 5).tolist(),
            np.round(best_params[1][0], 5).tolist(),
            np.round(best_params[2], 5).tolist(),
            np.round(best_params[3][0], 5).tolist(),
            np.round(best_params[4], 5).tolist(),
            np.round(best_params[5][0], 5).tolist(),
        ],
        "metrics": {
            "trainImages": int(len(tr_items)),
            "valImages": int(len(va_items)),
            "epochs": int(epochs),
            "finalLoss": round(final_loss, 4),
            "trainAccuracy": round(train_acc, 4),
            "valAccuracy": round(best_val_acc, 4),
            "valTop3Accuracy": round(top3_va, 4),
        },
    }
    return model_dict, va_items


def save_validation_samples(va_type: list[dict], va_model: list[dict]) -> None:
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    picked: list[dict] = []
    seen_labels: set[str] = set()

    # Pick diverse unseen held-out images across Stanford Cars + Vehicle Classification
    for item in va_model + va_type:
        lbl = item["raw"]
        if lbl in seen_labels:
            continue
        seen_labels.add(lbl)
        idx = len(picked) + 1
        fname = f"hf_val_{idx}.jpg"
        out_img = item["img"].copy()
        out_img.thumbnail((640, 480))
        out_img.save(SAMPLES_DIR / fname, format="JPEG", quality=90)
        picked.append(
            {
                "id": f"hf-sample-{idx}",
                "path": f"/samples/{fname}",
                "trueLabel": lbl,
                "dataset": item["dataset"],
            }
        )
        if len(picked) >= 6:
            break

    SAMPLES_MANIFEST.write_text(json.dumps(picked, indent=2), encoding="utf-8")
    print(f"Saved {len(picked)} held-out validation samples to {SAMPLES_DIR}")


def main() -> None:
    if not ONNX_PATH.exists():
        raise FileNotFoundError(f"Missing backbone ONNX file: {ONNX_PATH}")

    sess = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    input_name = sess.get_inputs()[0].name

    type_records, model_records = collect_hf_samples()
    all_records = type_records + model_records
    enriched = extract_embeddings(all_records, sess, input_name)

    type_items = enriched[: len(type_records)]
    # Re-filter cleanly by checking original lists
    type_urls = {(r["url"], r["label"], "T") for r in type_records}
    model_urls = {(r["url"], r["label"], "M") for r in model_records}

    enriched_type = []
    enriched_model = []
    seen_t = set()
    seen_m = set()
    for it in enriched:
        kt = (it["url"], it["label"], "T")
        km = (it["url"], it["label"], "M")
        if kt in type_urls and kt not in seen_t and it["label"] < len(TYPE_LABELS):
            # Ensure type_items only uses records that came from type_records
            pass

    # Better: extract embeddings directly on deduplicated dict keyed by url
    by_url: dict[str, dict] = {it["url"]: it for it in enriched}
    enriched_type = [
        {**r, "emb": by_url[r["url"]]["emb"], "emb_flip": by_url[r["url"]]["emb_flip"], "img": by_url[r["url"]]["img"]}
        for r in type_records
        if r["url"] in by_url
    ]
    enriched_model = [
        {**r, "emb": by_url[r["url"]]["emb"], "emb_flip": by_url[r["url"]]["emb_flip"], "img": by_url[r["url"]]["img"]}
        for r in model_records
        if r["url"] in by_url
    ]

    print(f"Training BW-VEHICLE-TYPE-NET on {len(enriched_type)} real HF images...")
    type_model, va_type = train_head(
        enriched_type, TYPE_LABELS, "BW-VEHICLE-TYPE-NET", hidden_dims=(128, 64), epochs=220, lr=0.0025
    )

    print(f"Training BW-VEHICLE-MODEL-NET on {len(enriched_model)} real HF images...")
    model_model, va_model = train_head(
        enriched_model, MODEL_LABELS, "BW-VEHICLE-MODEL-NET", hidden_dims=(160, 80), epochs=260, lr=0.0025
    )

    save_validation_samples(va_type, va_model)

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(
        json.dumps(
            {
                "backbone": "onnx-community/mobilenet_v2_1.0_224 (quantized)",
                "datasets": [
                    "tanganke/stanford_cars",
                    "aryadytm/vehicle-classification",
                ],
                "vehicleTypeModel": type_model,
                "vehicleMakeModel": model_model,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print("\n=== TRAINING COMPLETE ===")
    print("Vehicle Type Metrics:", type_model["metrics"])
    print("Vehicle Make/Model Metrics:", model_model["metrics"])
    print("Saved models to:", OUT_JSON)


if __name__ == "__main__":
    main()
