
# ==============================================================================
# SERVICE: API DỰ BÁO NGUY CƠ SUY GIẢM CHẤT LƯỢNG MẠNG
# FASTAPI + XGBOOST + LSTM
# Đề tài N3.2
# Phụ trách phát triển: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================

"""API dự báo nguy cơ suy giảm chất lượng mạng. Chạy: python app.py."""

from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import uvicorn

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from time_to_breach import estimate_time_to_breach
from son_optimizer import recommend_son_rebalance
from xai_explainer import explain_cell_risk
from what_if_simulator import simulate_what_if_surge


# ==============================================================================
# 1. CẤU HÌNH
# ==============================================================================

BASE_DIR = Path(__file__).resolve().parent

MODEL_FILE = BASE_DIR / "model.pkl"
DL_MODEL_FILE = BASE_DIR / "dl_model.pt"

# Đường dẫn bộ model kép VNPT NET (được sinh ra từ train_vnpt_models.py)
VNPT_MODEL_DIR = BASE_DIR / "models" / "vnpt"
VNPT_XGB_A1_FILE = VNPT_MODEL_DIR / "xgboost_vnpt_a1.joblib"
VNPT_LSTM_A4_FILE = VNPT_MODEL_DIR / "lstm_vnpt_a4.pt"

PORT = 8000
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

artifacts = {}


# ==============================================================================
# 2. KIẾN TRÚC CÁC MÔ HÌNH LSTM
# LSTMClassifier khớp với train_dl_model.py.
# VnptLSTMClassifier khớp với train_vnpt_models.py.
# ==============================================================================

class LSTMClassifier(nn.Module):

    def __init__(self):
        super().__init__()

        self.lstm = nn.LSTM(
            input_size=3,
            hidden_size=64,
            num_layers=1,
            batch_first=True
        )

        self.dropout = nn.Dropout(0.2)
        self.fc = nn.Linear(64, 1)

    def forward(self, x):
        output, _ = self.lstm(x)

        last_output = output[:, -1, :]
        last_output = self.dropout(last_output)

        return self.fc(last_output).squeeze(1)


class VnptLSTMClassifier(nn.Module):
    """Kiến trúc LSTM cho chuỗi thời gian 12 giờ KPI/Counter VNPT (khớp train_vnpt_models.py)."""

    def __init__(self, n_features: int, hidden_size: int = 48):
        super().__init__()
        self.lstm = nn.LSTM(n_features, hidden_size, batch_first=True)
        self.dropout = nn.Dropout(0.25)
        self.output = nn.Linear(hidden_size, 1)

    def forward(self, x):
        # Lấy đầu ra tại bước thời gian cuối của chuỗi 12 giờ để dự báo bất thường A4.
        sequence, _ = self.lstm(x)
        return self.output(self.dropout(sequence[:, -1, :])).squeeze(1)


# ==============================================================================
# 3. LOAD MODEL
# ==============================================================================

@asynccontextmanager
async def lifespan(_: FastAPI):

    # Kiểm tra XGBoost
    if not MODEL_FILE.is_file():
        raise RuntimeError(
            f"Không tìm thấy {MODEL_FILE}. "
            "Hãy chạy train_model.py trước."
        )

    # Kiểm tra LSTM
    if not DL_MODEL_FILE.is_file():
        raise RuntimeError(
            f"Không tìm thấy {DL_MODEL_FILE}. "
            "Hãy chạy train_dl_model.py trước."
        )

    # Load XGBoost
    artifacts.update(joblib.load(MODEL_FILE))

    # Load LSTM
    checkpoint = torch.load(
        DL_MODEL_FILE,
        map_location=DEVICE,
        weights_only=True
    )

    # Kiểm tra cấu hình model
    if (
        checkpoint.get("input_size") != 3
        or checkpoint.get("hidden_size") != 64
        or checkpoint.get("window_size") != 12
    ):
        raise RuntimeError("Cấu hình LSTM không tương thích.")

    dl_model = LSTMClassifier().to(DEVICE)

    dl_model.load_state_dict(
        checkpoint["model_state_dict"]
    )

    dl_model.eval()

    artifacts["dl_model"] = dl_model

    # Chỉ nạp model VNPT khi cả hai file trọng số XGBoost A1 và LSTM A4 đều tồn tại.
    if VNPT_XGB_A1_FILE.is_file() and VNPT_LSTM_A4_FILE.is_file():
        artifacts["vnpt_xgb_a1"] = joblib.load(VNPT_XGB_A1_FILE)
        # weights_only=False vì checkpoint lưu kèm bộ chuẩn hóa imputer và scaler của scikit-learn
        vnpt_ckpt = torch.load(
            VNPT_LSTM_A4_FILE,
            map_location=DEVICE,
            weights_only=False,
        )
        vnpt_lstm = VnptLSTMClassifier(n_features=len(vnpt_ckpt["features"])).to(DEVICE)
        vnpt_lstm.load_state_dict(vnpt_ckpt["state_dict"])
        vnpt_lstm.eval()
        artifacts["vnpt_lstm_a4"] = {
            "model": vnpt_lstm,
            "features": vnpt_ckpt["features"],
            "window": vnpt_ckpt["window"],
            "imputer": vnpt_ckpt["imputer"],
            "scaler": vnpt_ckpt["scaler"],
            "threshold": vnpt_ckpt["threshold"],
        }
        print("Đã tải bộ model kép VNPT (XGBoost A1 + LSTM A4) thành công.")

    print("Đã tải XGBoost thành công.")
    print("Đã tải LSTM thành công.")
    print("Thiết bị:", DEVICE)

    yield

    artifacts.clear()


# ==============================================================================
# 4. KHỞI TẠO FASTAPI
# ==============================================================================

app = FastAPI(
    title="VNPT NetGuard AI Service",
    description="API dự báo nguy cơ suy giảm chất lượng mạng bằng XGBoost và LSTM.",
    version="1.0.0",
    lifespan=lifespan
)


# ==============================================================================
# 5. XỬ LÝ LỖI VALIDATION
# ==============================================================================

@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _: Request,
    exc: RequestValidationError
) -> JSONResponse:

    errors = [
        {
            key: value
            for key, value in error.items()
            if key != "input"
        }
        for error in exc.errors()
    ]

    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(errors)}
    )


# ==============================================================================
# 6. INPUT / OUTPUT XGBOOST
# ==============================================================================

class KpiInput(BaseModel):

    latency_ms: float = Field(
        gt=0,
        allow_inf_nan=False
    )

    packet_loss_rate: float = Field(
        ge=0,
        le=100,
        allow_inf_nan=False
    )

    jitter_ms: float = Field(
        ge=0,
        allow_inf_nan=False
    )

    throughput_mbps: float = Field(
        ge=0,
        allow_inf_nan=False
    )


class PredictionOutput(BaseModel):
    status: str
    is_anomaly: bool
    risk_level: str
    confidence: float


# ==============================================================================
# 7. INPUT LSTM
# ==============================================================================

class SequenceInput(BaseModel):

    sequence: list[list[float]]


# ==============================================================================
# 8. HÀM PHÂN LOẠI MỨC ĐỘ RỦI RO
# ==============================================================================

def risk_level_for(
    probability: float,
    threshold: float
) -> str:

    if probability >= threshold:
        return "HIGH"

    if probability >= threshold / 2:
        return "MEDIUM"

    return "LOW"


# ==============================================================================
# 9. API XGBOOST
# POST /predict
# Đầu vào: 4 KPI tại một thời điểm
# ==============================================================================

@app.post(
    "/predict",
    response_model=PredictionOutput
)
def predict(kpi: KpiInput) -> PredictionOutput:

    row = pd.DataFrame(
        [kpi.model_dump()]
    )[artifacts["features"]]

    probability = float(
        artifacts["model"].predict_proba(row)[0, 1]
    )

    threshold = artifacts["threshold"]

    return PredictionOutput(
        status="success",
        is_anomaly=probability >= threshold,
        risk_level=risk_level_for(
            probability,
            threshold
        ),
        confidence=round(probability, 4)
    )


# ==============================================================================
# 10. API LSTM
# POST /predict/dl
# Đầu vào: chuỗi 12 thời điểm x 3 đặc trưng
# Dữ liệu phải được chuẩn hóa giống lúc huấn luyện.
# ==============================================================================

@app.post("/predict/dl")
def predict_dl(data: SequenceInput):

    sequence = np.asarray(
        data.sequence,
        dtype=np.float32
    )

    # Kiểm tra kích thước chuỗi
    if sequence.shape != (12, 3):
        return JSONResponse(
            status_code=422,
            content={
                "detail": "Sequence phải có kích thước 12x3."
            }
        )

    # Kiểm tra dữ liệu hợp lệ
    if not np.isfinite(sequence).all():
        return JSONResponse(
            status_code=422,
            content={
                "detail": "Sequence chứa NaN hoặc Inf."
            }
        )

    # Chuyển thành Tensor
    tensor = torch.tensor(
        sequence,
        dtype=torch.float32
    ).unsqueeze(0).to(DEVICE)

    model = artifacts["dl_model"]

    model.eval()

    with torch.no_grad():

        logits = model(tensor)

        probability = float(
            torch.sigmoid(logits).item()
        )

    threshold = 0.5

    return {
        "status": "success",
        "model": "LSTM",
        "is_anomaly": probability >= threshold,
        "risk_level": risk_level_for(
            probability,
            threshold
        ),
        "confidence": round(probability, 4)
    }


# ==============================================================================
# 11. API DỰ BÁO CELL 4G LTE CHUẨN VNPT NET (XGBOOST A1 + LSTM A4)
# POST /predict/vnpt-cell
# Luồng xử lý:
# - Nhận 6 chỉ số KPI hiện tại và lịch sử dữ liệu 12 giờ (nếu có) từ Backend Gateway.
# - XGBoost A1 dự báo nguy cơ từ KPI hiện tại; imputer xử lý các feature còn thiếu.
# - LSTM A4 phân tích chuỗi 12 giờ sau khi imputer và scaler chuẩn hóa dữ liệu.
# - Nếu lịch sử chưa đủ 12 mẫu, API bổ sung bằng cách lặp lại dữ liệu hiện tại.
# - Kết hợp kết quả hai model với 5 luật A1 để xác định trạng thái rủi ro của Cell.
# ==============================================================================

class VnptCellInput(BaseModel):
    cell_name: str = Field(default="UNKNOWN_CELL")
    traffic_gb: float = Field(ge=0, allow_inf_nan=False)
    cssr: float = Field(ge=0, le=100, allow_inf_nan=False)
    service_drop_all: float = Field(ge=0, le=100, allow_inf_nan=False)
    traffic_percent_hour: float = Field(default=100.0, ge=0, allow_inf_nan=False)
    user_dl_avg_thput: float = Field(default=40.0, ge=0, allow_inf_nan=False)
    user_dl_avg_thput_percent_hour: float = Field(default=100.0, ge=0, allow_inf_nan=False)
    history_12h: list[dict] = Field(default_factory=list)


def _evaluate_vnpt_a1_rules(kpi: VnptCellInput) -> tuple[bool, str, list[dict]]:
    """Kiểm tra 5 điều kiện bất thường Tầng 1 (A1) để phân nhóm Vận hành / Kỹ thuật."""
    t = kpi.traffic_gb
    cssr = kpi.cssr
    drop = kpi.service_drop_all
    t_pct = kpi.traffic_percent_hour
    thput_pct = kpi.user_dl_avg_thput_percent_hour

    anomalies = []
    if (t >= 1 and cssr < 95) or (0.1 <= t < 1 and cssr < 90) or (t < 0.1 and cssr < 75):
        anomalies.append({"code": "Anomaly1", "kpi": "cssr", "group": "A1_rule_vh"})
    if (t >= 1 and drop > 5) or (0.1 <= t < 1 and drop > 10) or (t < 0.1 and drop > 20):
        anomalies.append({"code": "Anomaly2", "kpi": "service_drop_all", "group": "A1_rule_vh"})
    if (t >= 3 and t_pct < 10) or (1 <= t < 3 and t_pct < 5):
        anomalies.append({"code": "Anomaly3", "kpi": "traffic_down", "group": "A1_rule_vh"})
    if (t >= 0.5 and t_pct > 450) or (t < 0.5 and t_pct > 1000):
        anomalies.append({"code": "Anomaly4", "kpi": "traffic_up", "group": "A1_rule_kt"})
    if (
        (t >= 5 and thput_pct < 30)
        or (2 <= t < 5 and thput_pct < 20)
        or (1 <= t < 2 and thput_pct < 10)
        or (t < 1 and thput_pct < 5)
    ):
        anomalies.append({"code": "Anomaly5", "kpi": "user_dl_avg_thput", "group": "A1_rule_kt"})

    has_vh = any(a["group"] == "A1_rule_vh" for a in anomalies)
    has_kt = any(a["group"] == "A1_rule_kt" for a in anomalies)
    group = "A1_rule_vh" if has_vh else ("A1_rule_kt" if has_kt else "NORMAL")
    return len(anomalies) > 0, group, anomalies


def _build_vnpt_feature_vector(
    record: dict,
    feature_names: list[str],
) -> pd.DataFrame:
    """Chuyển dữ liệu KPI/counter thành DataFrame theo đúng thứ tự feature của model."""
    return pd.DataFrame(
        [[
            float(record[col])
            if col in record and record[col] is not None
            else np.nan
            for col in feature_names
        ]],
        columns=feature_names,
    )


@app.post("/predict/vnpt-cell")
def predict_vnpt_cell(kpi: VnptCellInput):
    rule_anomaly, a1_group, triggered_anomalies = _evaluate_vnpt_a1_rules(kpi)

    # Nếu chưa nạp được bộ model VNPT thì trả về lỗi 503 rõ ràng
    if "vnpt_xgb_a1" not in artifacts or "vnpt_lstm_a4" not in artifacts:
        return JSONResponse(
            status_code=503,
            content={"detail": "Bộ model VNPT chưa sẵn sàng. Hãy chạy train_vnpt_models.py trước."},
        )

    xgb_bundle = artifacts["vnpt_xgb_a1"]
    lstm_bundle = artifacts["vnpt_lstm_a4"]
    current_dict = kpi.model_dump(exclude={"cell_name", "history_12h"})

    # 1. Dự báo Tầng 1 (A1) bằng XGBoost
    xgb_vec = _build_vnpt_feature_vector(
        current_dict,
        xgb_bundle["features"],
    )
    xgb_imputed = xgb_bundle["imputer"].transform(xgb_vec)
    a1_prob = float(
        xgb_bundle["model"].predict_proba(xgb_imputed)[0, 1]
    )

    # 2. Dự báo chuỗi Tầng 2 (A4) bằng LSTM trên cửa sổ 12 giờ
    window = int(lstm_bundle["window"])

    history_rows = list(kpi.history_12h[-window:])
    while len(history_rows) < window:
        history_rows.insert(0, current_dict)

    seq_frames = [
        _build_vnpt_feature_vector(row, lstm_bundle["features"])
        for row in history_rows
    ]

    seq_matrix = pd.concat(seq_frames, ignore_index=True)

    seq_imputed = lstm_bundle["imputer"].transform(seq_matrix)
    seq_scaled = lstm_bundle["scaler"].transform(
        seq_imputed
    ).astype(np.float32)

    seq_tensor = torch.from_numpy(seq_scaled).unsqueeze(0).to(DEVICE)

    with torch.no_grad():
        a4_prob = float(torch.sigmoid(lstm_bundle["model"](seq_tensor)).item())

    # 3. Kết hợp xác suất hai model và luật A1 để xác định trạng thái rủi ro của Cell.
    combined_prob = max(a1_prob, a4_prob) if rule_anomaly else (0.7 * a1_prob + 0.3 * a4_prob)
    is_anomaly = bool(rule_anomaly or a1_prob >= xgb_bundle["threshold"] or a4_prob >= lstm_bundle["threshold"])
    risk_level = "HIGH" if is_anomaly else ("MEDIUM" if combined_prob >= 0.35 else "LOW")

    return {
        "status": "success",
        "cell_name": kpi.cell_name.strip() or "UNKNOWN_CELL",
        "is_anomaly": is_anomaly,
        "a1_rule_group": a1_group,
        "risk_level": risk_level,
        "risk_probability": round(combined_prob, 4),
        "a1_xgb_probability": round(a1_prob, 4),
        "a4_lstm_probability": round(a4_prob, 4),
        "triggered_anomalies": triggered_anomalies,
        "model_used": "XGBoost_A1 + LSTM_A4",
    }


# ==============================================================================
# 12. API TIME-TO-BREACH
# POST /predict/time-to-breach
# - Sử dụng lịch sử KPI gần nhất để ước lượng xu hướng CSSR và Service Drop.
# - Dùng xu hướng hồi quy tuyến tính để dự báo KPI tại T+1h và T+3h.
# - Ước lượng thời gian KPI chạm ngưỡng cảnh báo theo lưu lượng traffic.
# - Phân loại mức độ rủi ro: CRITICAL, WARNING hoặc SAFE.
# - Trả về thời gian dự kiến chạm ngưỡng, KPI liên quan và độ tin cậy xu hướng.
# ==============================================================================

class TimeToBreachHistoryPoint(BaseModel):
    sta_datetime: datetime
    cssr: float = Field(ge=0, le=100, allow_inf_nan=False)
    service_drop_all: float = Field(
        ge=0,
        le=100,
        allow_inf_nan=False,
    )


class TimeToBreachInput(BaseModel):
    traffic_gb: float = Field(ge=0, allow_inf_nan=False)
    history_12h: list[TimeToBreachHistoryPoint] = Field(
        default_factory=list
    )


class TimeToBreachForecast(BaseModel):
    cssr: float | None
    service_drop_all: float | None


class TimeToBreachOutput(BaseModel):
    status: str
    hours_to_breach: float | None
    kpi: str | None
    breach_at: str | None
    confidence: float
    t_plus_1h: TimeToBreachForecast
    t_plus_3h: TimeToBreachForecast
    severity: str


@app.post(
    "/predict/time-to-breach",
    response_model=TimeToBreachOutput,
)
def predict_time_to_breach(
    data: TimeToBreachInput,
) -> TimeToBreachOutput:
    # Chuyển lịch sử KPI sang dạng dữ liệu để hàm dự báo xử lý.
    result = estimate_time_to_breach(
        history=[
            point.model_dump()
            for point in data.history_12h
        ],
        traffic_gb=data.traffic_gb,
    )

    # Chuẩn hóa kết quả theo response schema v2 của API.
    return TimeToBreachOutput(
        status="success",
        **result,
    )


# ==============================================================================
# 13. API GỢP TUẦN 8-9: SON SAN TẢI (#9), XAI (#2b) & WHAT-IF LỄ TẾT (#3)
# Phụ trách: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================

class SonSourceCellInput(BaseModel):
    cell_name: str
    cssr: float = Field(ge=0, le=100, allow_inf_nan=False)
    service_drop_all: float = Field(ge=0, le=100, allow_inf_nan=False)
    traffic_gb: float = Field(ge=0, allow_inf_nan=False)
    traffic_percent_hour: float = Field(ge=0, le=300, allow_inf_nan=False)


class SonCandidateInput(BaseModel):
    cell_name: str
    node_name: str | None = None
    cssr: float = Field(default=98.0, ge=0, le=100, allow_inf_nan=False)
    service_drop_all: float = Field(default=1.0, ge=0, le=100, allow_inf_nan=False)
    traffic_gb: float = Field(default=8.0, ge=0, allow_inf_nan=False)
    traffic_percent_hour: float = Field(ge=0, le=300, allow_inf_nan=False)
    distance_m: float = Field(default=1200.0, gt=0, allow_inf_nan=False)


class SonRebalanceInput(BaseModel):
    source_cell: SonSourceCellInput
    candidates: list[SonCandidateInput] = Field(default_factory=list)


class XaiExplainInput(BaseModel):
    cell_name: str
    cssr: float = Field(ge=0, le=100, allow_inf_nan=False)
    service_drop_all: float = Field(ge=0, le=100, allow_inf_nan=False)
    traffic_gb: float = Field(default=10.0, ge=0, allow_inf_nan=False)
    traffic_percent_hour: float = Field(ge=0, le=300, allow_inf_nan=False)
    a1_rule_group: str | None = "NORMAL"
    a4_flags: list[str] = Field(default_factory=list)
    ai_risk_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)


class WhatIfInput(BaseModel):
    multiplier: float = Field(ge=1.0, le=10.0, allow_inf_nan=False)
    province: str = "ALL"
    cells: list[dict] | None = None


@app.post("/predict/son-rebalance")
def predict_son_rebalance(data: SonRebalanceInput) -> dict:
    return recommend_son_rebalance(
        source_cell=data.source_cell.model_dump(),
        candidates=[c.model_dump() for c in data.candidates],
    )


@app.post("/predict/xai-explain")
def predict_xai_explain(data: XaiExplainInput) -> dict:
    return explain_cell_risk(data.model_dump())


@app.post("/predict/what-if")
def predict_what_if(data: WhatIfInput) -> dict:
    return simulate_what_if_surge(
        multiplier=data.multiplier,
        province=data.province,
        cells=data.cells,
    )


# ==============================================================================
# 14. CHẠY SERVER
# ==============================================================================

if __name__ == "__main__":

    uvicorn.run(
        app,
        host="0.0.0.0",
        port=PORT
    )
