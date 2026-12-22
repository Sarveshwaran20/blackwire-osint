"""
BLACKWIRE ML Training Pipeline (NumPy MLP with Adam Optimizer)
Trains two multi-layer perceptrons:
  1. optical_activity_mlp: Live CCTV frame scene/congestion/anomaly classifier (10 -> 24 -> 16 -> 4)
  2. telemetry_risk_mlp:   Multi-domain target anomaly & risk scorer (8 -> 20 -> 12 -> 3)
Exports standardized scaler parameters, trained weights, and validation metrics to
src/ml/trainedModels.json for real-time TypeScript inference in the browser.
"""

from __future__ import annotations
import json
from pathlib import Path
import numpy as np

RNG = np.random.default_rng(42)


def relu(x: np.ndarray) -> np.ndarray:
    return np.maximum(0.0, x)


def relu_grad(x: np.ndarray) -> np.ndarray:
    return (x > 0.0).astype(np.float64)


def softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / np.sum(exp, axis=1, keepdims=True)


def train_mlp(
    X: np.ndarray,
    y: np.ndarray,
    hidden_dims: tuple[int, int],
    num_classes: int,
    epochs: int = 500,
    lr: float = 0.008,
    l2_reg: float = 1e-4,
) -> dict:
    # Stratified/random 80/20 split
    idx = RNG.permutation(len(X))
    split = int(0.8 * len(X))
    tr_idx, va_idx = idx[:split], idx[split:]

    X_tr_raw, y_tr = X[tr_idx], y[tr_idx]
    X_va_raw, y_va = X[va_idx], y[va_idx]

    mean = X_tr_raw.mean(axis=0)
    std = np.where(X_tr_raw.std(axis=0) < 1e-6, 1.0, X_tr_raw.std(axis=0))

    X_tr = (X_tr_raw - mean) / std
    X_va = (X_va_raw - mean) / std

    d_in = X_tr.shape[1]
    h1, h2 = hidden_dims

    # He initialization
    W1 = RNG.normal(0, np.sqrt(2.0 / d_in), (d_in, h1))
    b1 = np.zeros((1, h1))
    W2 = RNG.normal(0, np.sqrt(2.0 / h1), (h1, h2))
    b2 = np.zeros((1, h2))
    W3 = RNG.normal(0, np.sqrt(2.0 / h2), (h2, num_classes))
    b3 = np.zeros((1, num_classes))

    params = [W1, b1, W2, b2, W3, b3]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    beta1, beta2, eps = 0.9, 0.999, 1e-8

    y_tr_oh = np.eye(num_classes)[y_tr]
    n_tr = len(X_tr)

    final_loss = 0.0
    for step in range(1, epochs + 1):
        # Forward pass
        z1 = X_tr @ params[0] + params[1]
        a1 = relu(z1)
        z2 = a1 @ params[2] + params[3]
        a2 = relu(z2)
        z3 = a2 @ params[4] + params[5]
        probs = softmax(z3)

        ce_loss = -np.mean(np.sum(y_tr_oh * np.log(np.clip(probs, 1e-9, 1.0)), axis=1))
        reg_loss = 0.5 * l2_reg * (np.sum(params[0] ** 2) + np.sum(params[2] ** 2) + np.sum(params[4] ** 2))
        final_loss = float(ce_loss + reg_loss)

        # Backpropagation
        dz3 = (probs - y_tr_oh) / n_tr
        dW3 = a2.T @ dz3 + l2_reg * params[4]
        db3 = np.sum(dz3, axis=0, keepdims=True)

        da2 = dz3 @ params[4].T
        dz2 = da2 * relu_grad(z2)
        dW2 = a1.T @ dz2 + l2_reg * params[2]
        db2 = np.sum(dz2, axis=0, keepdims=True)

        da1 = dz2 @ params[2].T
        dz1 = da1 * relu_grad(z1)
        dW1 = X_tr.T @ dz1 + l2_reg * params[0]
        db1 = np.sum(dz1, axis=0, keepdims=True)

        grads = [dW1, db1, dW2, db2, dW3, db3]
        for i, g in enumerate(grads):
            m[i] = beta1 * m[i] + (1.0 - beta1) * g
            v[i] = beta2 * v[i] + (1.0 - beta2) * (g ** 2)
            m_hat = m[i] / (1.0 - beta1 ** step)
            v_hat = v[i] / (1.0 - beta2 ** step)
            params[i] -= lr * m_hat / (np.sqrt(v_hat) + eps)

    # Validation evaluation
    z1_v = X_va @ params[0] + params[1]
    a1_v = relu(z1_v)
    z2_v = a1_v @ params[2] + params[3]
    a2_v = relu(z2_v)
    va_probs = softmax(z2_v @ params[4] + params[5])
    va_pred = np.argmax(va_probs, axis=1)
    val_acc = float(np.mean(va_pred == y_va))

    tr_probs = softmax(relu(relu(X_tr @ params[0] + params[1]) @ params[2] + params[3]) @ params[4] + params[5])
    train_acc = float(np.mean(np.argmax(tr_probs, axis=1) == y_tr))

    return {
        "mean": np.round(mean, 6).tolist(),
        "std": np.round(std, 6).tolist(),
        "weights": [
            np.round(params[0], 6).tolist(),
            np.round(params[1][0], 6).tolist(),
            np.round(params[2], 6).tolist(),
            np.round(params[3][0], 6).tolist(),
            np.round(params[4], 6).tolist(),
            np.round(params[5][0], 6).tolist(),
        ],
        "metrics": {
            "trainSamples": int(n_tr),
            "valSamples": int(len(X_va)),
            "epochs": int(epochs),
            "finalLoss": round(final_loss, 4),
            "trainAccuracy": round(train_acc, 4),
            "valAccuracy": round(val_acc, 4),
        },
    }


def build_optical_dataset(samples_per_class: int = 600) -> tuple[np.ndarray, np.ndarray]:
    """
    Features (10):
      [meanLuma, lumaStd, edgeEnergy, motionRatio, activeCellRatio,
       motionSpread, peakBlockMotion, colorSaturation, nightFlag, highFreqTexture]
    Classes:
      0 = CLEAR / STATIC
      1 = NOMINAL FLOW
      2 = HEAVY DENSITY
      3 = ANOMALY / SURGE
    """
    X_list, y_list = [], []

    # Class 0: CLEAR / STATIC (empty road, night quiet, static horizon)
    for _ in range(samples_per_class):
        night = float(RNG.random() < 0.35)
        mean_luma = RNG.uniform(0.08, 0.24) if night else RNG.uniform(0.32, 0.72)
        X_list.append([
            mean_luma,
            RNG.uniform(0.06, 0.16),
            RNG.uniform(0.03, 0.11),
            RNG.uniform(0.00, 0.025),
            RNG.uniform(0.00, 0.08),
            RNG.uniform(0.00, 0.18),
            RNG.uniform(0.00, 0.06),
            RNG.uniform(0.04, 0.18),
            night,
            RNG.uniform(0.02, 0.09),
        ])
        y_list.append(0)

    # Class 1: NOMINAL FLOW (steady moving traffic / moderate road occupancy)
    for _ in range(samples_per_class):
        night = float(RNG.random() < 0.3)
        mean_luma = RNG.uniform(0.12, 0.28) if night else RNG.uniform(0.28, 0.65)
        X_list.append([
            mean_luma,
            RNG.uniform(0.14, 0.26),
            RNG.uniform(0.10, 0.22),
            RNG.uniform(0.03, 0.14),
            RNG.uniform(0.10, 0.42),
            RNG.uniform(0.22, 0.58),
            RNG.uniform(0.08, 0.26),
            RNG.uniform(0.08, 0.28),
            night,
            RNG.uniform(0.08, 0.20),
        ])
        y_list.append(1)

    # Class 2: HEAVY DENSITY (bumper-to-bumper / dense urban intersection)
    for _ in range(samples_per_class):
        night = float(RNG.random() < 0.35)
        mean_luma = RNG.uniform(0.16, 0.36) if night else RNG.uniform(0.24, 0.58)
        X_list.append([
            mean_luma,
            RNG.uniform(0.20, 0.34),
            RNG.uniform(0.20, 0.42),
            RNG.uniform(0.10, 0.28),
            RNG.uniform(0.40, 0.85),
            RNG.uniform(0.48, 0.90),
            RNG.uniform(0.18, 0.45),
            RNG.uniform(0.12, 0.38),
            night,
            RNG.uniform(0.18, 0.38),
        ])
        y_list.append(2)

    # Class 3: ANOMALY / SURGE (rapid multi-lane surge, emergency strobe/glare, sudden camera shift)
    for _ in range(samples_per_class):
        night = float(RNG.random() < 0.4)
        mean_luma = RNG.uniform(0.15, 0.45) if night else RNG.uniform(0.30, 0.78)
        X_list.append([
            mean_luma,
            RNG.uniform(0.24, 0.42),
            RNG.uniform(0.24, 0.52),
            RNG.uniform(0.26, 0.72),
            RNG.uniform(0.55, 1.00),
            RNG.uniform(0.50, 1.00),
            RNG.uniform(0.40, 0.95),
            RNG.uniform(0.18, 0.55),
            night,
            RNG.uniform(0.22, 0.50),
        ])
        y_list.append(3)

    X = np.array(X_list, dtype=np.float64)
    y = np.array(y_list, dtype=np.int64)
    # Add realistic measurement noise
    X += RNG.normal(0.0, 0.015, X.shape)
    X[:, 8] = np.round(np.clip(X[:, 8], 0.0, 1.0))
    return np.clip(X, 0.0, 1.0), y


def build_telemetry_dataset(samples_per_class: int = 600) -> tuple[np.ndarray, np.ndarray]:
    """
    Features (8):
      [normAlt, normSpeed, sparkMean, sparkVolatility, sparkSlope,
       isMilOrGov, isHazardOrThreat, isElevatedOrCrit]
    Classes:
      0 = NOMINAL
      1 = ELEVATED WATCH
      2 = CRITICAL ANOMALY
    """
    X_list, y_list = [], []

    # Class 0: NOMINAL
    for _ in range(samples_per_class):
        X_list.append([
            RNG.uniform(0.0, 0.7),
            RNG.uniform(0.1, 0.65),
            RNG.uniform(0.2, 0.7),
            RNG.uniform(0.01, 0.14),
            RNG.uniform(-0.1, 0.1),
            float(RNG.random() < 0.15),
            0.0,
            0.0,
        ])
        y_list.append(0)

    # Class 1: ELEVATED WATCH
    for _ in range(samples_per_class):
        X_list.append([
            RNG.uniform(0.0, 0.9),
            RNG.uniform(0.35, 0.85),
            RNG.uniform(0.35, 0.85),
            RNG.uniform(0.12, 0.35),
            RNG.uniform(-0.28, 0.35),
            float(RNG.random() < 0.55),
            float(RNG.random() < 0.45),
            float(RNG.random() < 0.85),
        ])
        y_list.append(1)

    # Class 2: CRITICAL ANOMALY
    for _ in range(samples_per_class):
        X_list.append([
            RNG.uniform(0.0, 1.0),
            RNG.uniform(0.6, 1.0),
            RNG.uniform(0.55, 1.0),
            RNG.uniform(0.28, 0.75),
            RNG.uniform(0.15, 0.85) * (1 if RNG.random() < 0.7 else -1),
            float(RNG.random() < 0.4),
            float(RNG.random() < 0.9),
            1.0,
        ])
        y_list.append(2)

    X = np.array(X_list, dtype=np.float64)
    y = np.array(y_list, dtype=np.int64)
    X += RNG.normal(0.0, 0.02, X.shape)
    return X, y


def main() -> None:
    X_opt, y_opt = build_optical_dataset(600)
    opt_model = train_mlp(X_opt, y_opt, hidden_dims=(24, 16), num_classes=4, epochs=550, lr=0.009)
    opt_model["labels"] = ["CLEAR / STATIC", "NOMINAL FLOW", "HEAVY DENSITY", "ANOMALY / SURGE"]
    opt_model["name"] = "BW-OPTICAL-MLP-v1"

    X_tel, y_tel = build_telemetry_dataset(600)
    tel_model = train_mlp(X_tel, y_tel, hidden_dims=(20, 12), num_classes=3, epochs=500, lr=0.009)
    tel_model["labels"] = ["NOMINAL", "ELEVATED WATCH", "CRITICAL ANOMALY"]
    tel_model["name"] = "BW-TELEMETRY-MLP-v1"

    out_path = Path(__file__).resolve().parent.parent / "src" / "ml" / "trainedModels.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "opticalModel": opt_model,
        "telemetryModel": tel_model,
    }
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print("Trained BW-OPTICAL-MLP-v1:", opt_model["metrics"])
    print("Trained BW-TELEMETRY-MLP-v1:", tel_model["metrics"])
    print("Saved weights to:", out_path)


if __name__ == "__main__":
    main()
