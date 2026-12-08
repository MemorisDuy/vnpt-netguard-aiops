
"""
HUẤN LUYỆN VÀ ĐÁNH GIÁ BỔ SUNG CQI CHO MÔ HÌNH XGBOOST VÀ LSTM

Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
Phụ trách phát triển: Lương Tâm Như (AI / ML Engineer)

Phạm vi:
- VNPT A1: XGBoost (Baseline)
- VNPT A4: LSTM (Deep Learning)
- Đánh giá ảnh hưởng của hai đặc trưng CQI:
    + cqi_avg
    + cqi_bad_ratio
"""

from pathlib import Path
import sys

import numpy as np
import pandas as pd
import torch
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier


# ============================================================
# 1. ĐƯỜNG DẪN VÀ CẤU HÌNH
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[1]

if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

import train_vnpt_models as training_pipeline


RAW_FILE = BASE_DIR / "data" / "vnpt_cell_simulated.csv"
CQI_FILE = BASE_DIR / "data" / "vnpt_cell_history_cqi_v2.csv"

OUTPUT_FILE = (
    BASE_DIR / "experiments" / "results" / "cqi_feature_eval.csv"
)

CQI_FEATURES = [
    "cqi_avg",
    "cqi_bad_ratio",
]


# ============================================================
# 2. ĐỌC VÀ GHÉP DỮ LIỆU CQI
# ============================================================

def load_data():
    """
    Đọc dữ liệu KPI/Counter và ghép thêm hai feature CQI.

    Khóa ghép:
    - cell_name
    - sta_datetime

    Không ghép theo vị trí dòng để tránh sai lệch dữ liệu.
    """

    raw = pd.read_csv(RAW_FILE)

    # Tái sử dụng cách tạo nhãn A1/A4.
    labeled = training_pipeline.build_labeled_frame(raw)

    cqi = pd.read_csv(CQI_FILE)

    # Chuẩn hóa kiểu dữ liệu của khóa thời gian.
    labeled["sta_datetime"] = pd.to_datetime(
        labeled["sta_datetime"]
    )
    cqi["sta_datetime"] = pd.to_datetime(
        cqi["sta_datetime"]
    )

    required_columns = [
        "cell_name",
        "sta_datetime",
        *CQI_FEATURES,
    ]

    missing_columns = [
        col for col in required_columns
        if col not in cqi.columns
    ]

    if missing_columns:
        raise ValueError(
            "File CQI thiếu cột: "
            + ", ".join(missing_columns)
        )

    cqi = cqi[required_columns].copy()

    # Kiểm tra khóa ghép không bị trùng.
    keys = ["cell_name", "sta_datetime"]

    if cqi.duplicated(keys).any():
        raise ValueError(
            "Dữ liệu CQI có khóa cell_name + sta_datetime bị trùng."
        )

    if labeled.duplicated(keys).any():
        raise ValueError(
            "Dữ liệu KPI/Counter có khóa cell_name + sta_datetime bị trùng."
        )

    # Ghép CQI vào dữ liệu đã có nhãn.
    frame = labeled.merge(
        cqi,
        on=keys,
        how="left",
        validate="one_to_one",
        indicator=True,
    )

    unmatched = frame["_merge"] != "both"

    if unmatched.any():
        raise ValueError(
            f"Có {int(unmatched.sum())} dòng không tìm thấy dữ liệu CQI."
        )

    frame = frame.drop(columns="_merge")

    if frame[CQI_FEATURES].isna().any().any():
        raise ValueError(
            "Dữ liệu CQI có giá trị thiếu, cần kiểm tra trước khi huấn luyện."
        )

    print("\nĐã ghép dữ liệu CQI thành công.")
    print(f"Số dòng dữ liệu: {len(frame)}")
    print(f"Số feature CQI bổ sung: {len(CQI_FEATURES)}")

    return frame


# ============================================================
# 3. TIỀN XỬ LÝ VÀ TẠO DỮ LIỆU CHO MÔ HÌNH
# ============================================================

def prepare_data(frame, splits, target, features):
    """
    Chuẩn bị dữ liệu cho XGBoost và LSTM.

    - Imputer chỉ fit trên Train.
    - Scaler chỉ fit trên dữ liệu Train.
    - LSTM sử dụng chuỗi 12 giờ.
    - XGBoost sử dụng feature tại thời điểm cuối chuỗi.
    """

    label_col = f"{target}_label"
    target_splits = splits[target]

    full_frame = (
        frame.sort_values(["cell_name", "sta_datetime"])
        .reset_index(drop=True)
    )

    # Kiểm tra các feature cần thiết.
    missing_features = [
        col for col in features
        if col not in full_frame.columns
    ]

    if missing_features:
        raise ValueError(
            "Thiếu feature: " + ", ".join(missing_features)
        )

    # --------------------------------------------------------
    # Imputer: chỉ học giá trị thay thế từ Train.
    # --------------------------------------------------------

    imputer = SimpleImputer(strategy="median")

    train_raw = target_splits["train"][features].replace(
        [np.inf, -np.inf], np.nan
    )

    imputer.fit(train_raw)

    full_raw = full_frame[features].replace(
        [np.inf, -np.inf], np.nan
    )

    full_imputed = np.asarray(
        imputer.transform(full_raw),
        dtype=np.float32,
    )

    if full_imputed.shape[1] != len(features):
        raise ValueError(
            "Số feature sau imputation không khớp với đầu vào."
        )

    # --------------------------------------------------------
    # Scaler: chỉ fit trên các dòng Train.
    # --------------------------------------------------------

    train_keys = set(
        zip(
            target_splits["train"]["cell_name"],
            target_splits["train"]["sta_datetime"],
        )
    )

    train_mask = np.array([
        (cell, time) in train_keys
        for cell, time in zip(
            full_frame["cell_name"],
            full_frame["sta_datetime"],
        )
    ])

    if not train_mask.any():
        raise ValueError("Không xác định được dữ liệu Train.")

    scaler = StandardScaler()
    scaler.fit(full_imputed[train_mask])

    full_scaled = np.asarray(
        scaler.transform(full_imputed),
        dtype=np.float32,
    )

    # --------------------------------------------------------
    # Tạo chuỗi và feature cho từng tập.
    # --------------------------------------------------------

    sequences = {}
    xgb_features = {}
    labels = {}

    split_info = {}
    sample_keys = {}

    for name, part in target_splits.items():

        x_seq, y_seq, row_idx = training_pipeline.make_sequences(
            full_frame=full_frame,
            full_values=full_scaled,
            target_frame=part,
            label_col=label_col,
            window=training_pipeline.WINDOW,
        )

        # XGBoost lấy feature tại thời điểm cuối chuỗi.
        part_raw = part[features].replace(
            [np.inf, -np.inf], np.nan
        )

        part_imputed = np.asarray(
            imputer.transform(part_raw),
            dtype=np.float32,
        )

        x_tabular = part_imputed[row_idx]

        # Đảm bảo nhãn của chuỗi khớp nhãn gốc.
        expected_labels = part[label_col].to_numpy()[row_idx]

        if not np.array_equal(y_seq, expected_labels):
            raise ValueError(
                f"Nhãn chuỗi không khớp với dữ liệu {name}."
            )

        sequences[name] = x_seq
        xgb_features[name] = x_tabular
        labels[name] = y_seq

        sample_keys[name] = (
            part.iloc[row_idx][["cell_name", "sta_datetime"]]
            .reset_index(drop=True)
        )

        split_info[name] = {
            "raw_rows": len(part),
            "samples": len(y_seq),
            "normal": int((y_seq == 0).sum()),
            "risk": int((y_seq == 1).sum()),
        }

        print(
            f"{target.upper()} - {name}: "
            f"samples={len(y_seq)}, "
            f"normal={split_info[name]['normal']}, "
            f"risk={split_info[name]['risk']}"
        )

    return {
        "sequences": sequences,
        "xgb_features": xgb_features,
        "labels": labels,
        "split_info": split_info,
        "sample_keys": sample_keys,
    }


# ============================================================
# 4. HUẤN LUYỆN VÀ ĐÁNH GIÁ MÔ HÌNH
# ============================================================

def train_and_evaluate(
    frame,
    splits,
    target,
    feature_set,
    features,
):
    """
    Huấn luyện mô hình theo từng bài toán:

    - A1: XGBoost.
    - A4: LSTM.

    feature_set:
    - baseline: Bộ feature KPI và Counter ban đầu.
    - with_cqi: Bộ feature ban đầu kết hợp cqi_avg và cqi_bad_ratio.
    """

    print("\n" + "=" * 55)
    print(f"TARGET: {target.upper()}")
    print(f"FEATURE SET: {feature_set}")
    print(f"NUMBER OF FEATURES: {len(features)}")
    print("=" * 55)

    data = prepare_data(
        frame=frame,
        splits=splits,
        target=target,
        features=features,
    )

    x = data["xgb_features"]
    sequences = data["sequences"]
    y = data["labels"]

    y_train = y["train"]
    y_val = y["validation"]
    y_test = y["test"]

    if len(np.unique(y_train)) < 2:
        raise ValueError("Train cần có đủ hai lớp nhãn.")

    if len(np.unique(y_val)) < 2:
        raise ValueError("Validation cần có đủ hai lớp nhãn.")

    # --------------------------------------------------------
    # A1: XGBoost
    # --------------------------------------------------------

    if target == "a1":

        positive_count = int((y_train == 1).sum())
        negative_count = int((y_train == 0).sum())

        model = XGBClassifier(
            n_estimators=350,
            max_depth=4,
            learning_rate=0.04,
            subsample=0.9,
            colsample_bytree=0.9,
            min_child_weight=2,
            reg_lambda=2.0,
            objective="binary:logistic",
            eval_metric="logloss",
            scale_pos_weight=(
                negative_count / max(positive_count, 1)
            ),
            random_state=training_pipeline.SEED,
            n_jobs=4,
        )

        model.fit(x["train"], y_train)

        val_prob = model.predict_proba(
            x["validation"]
        )[:, 1]

        test_prob = model.predict_proba(
            x["test"]
        )[:, 1]

        model_name = "XGBoost"

        epochs_run = None

    # --------------------------------------------------------
    # A4: LSTM
    # --------------------------------------------------------

    elif target == "a4":

        # Đặt lại seed để các lần thử nghiệm có thể so sánh.
        training_pipeline.seed_everything(training_pipeline.SEED)

        model, epochs_run = training_pipeline.train_lstm(
            sequences["train"],
            y_train,
            sequences["validation"],
            y_val,
        )

        model.eval()

        with torch.no_grad():

            val_tensor = torch.from_numpy(
                sequences["validation"]
            ).to(training_pipeline.DEVICE)

            test_tensor = torch.from_numpy(
                sequences["test"]
            ).to(training_pipeline.DEVICE)

            val_logits = model(val_tensor)
            test_logits = model(test_tensor)

            val_prob = (
                torch.sigmoid(val_logits)
                .cpu()
                .numpy()
            )

            test_prob = (
                torch.sigmoid(test_logits)
                .cpu()
                .numpy()
            )

        model_name = "LSTM"

    else:
        raise ValueError(
            f"Target không được hỗ trợ: {target}"
        )

    # --------------------------------------------------------
    # Chọn threshold trên Validation.
    # Không sử dụng Test để điều chỉnh threshold.
    # --------------------------------------------------------

    threshold = training_pipeline.tune_threshold(
        y_val,
        val_prob,
    )

    # --------------------------------------------------------
    # Đánh giá cuối cùng trên Test.
    # --------------------------------------------------------

    result = training_pipeline.metric_row(
        name=model_name,
        y_true=y_test,
        probabilities=test_prob,
        threshold=threshold,
    )

    result.update({
        "target": target.upper(),
        "feature_set": feature_set,
        "feature_count": len(features),
        "test_samples": len(y_test),
        "epochs": epochs_run,
    })

    print(
        f"\n{model_name} - {feature_set}: "
        f"Precision={result['precision']:.4f}, "
        f"Recall={result['recall']:.4f}, "
        f"F1={result['f1']:.4f}"
    )

    return result, data


# ============================================================
# 5. KIỂM TRA TÍNH CÔNG BẰNG GIỮA HAI LẦN THỬ NGHIỆM
# ============================================================

def check_same_test_set(baseline_data, cqi_data):
    """
    Đảm bảo baseline và with_cqi sử dụng cùng mẫu và cùng nhãn Test.
    """

    baseline_y = baseline_data["labels"]["test"]
    cqi_y = cqi_data["labels"]["test"]

    baseline_keys = baseline_data["sample_keys"]["test"]
    cqi_keys = cqi_data["sample_keys"]["test"]

    if not baseline_keys.equals(cqi_keys):
        raise ValueError(
            "Hai lần thử nghiệm không sử dụng cùng mẫu Test."
        )

    if not np.array_equal(baseline_y, cqi_y):
        raise ValueError(
            "Hai lần thử nghiệm không sử dụng cùng nhãn Test."
        )

    print("Kiểm tra Test: cùng mẫu và cùng nhãn.")


# ============================================================
# 6. CHẠY THỬ NGHIỆM
# ============================================================

def main():

    training_pipeline.seed_everything(training_pipeline.SEED)

    # Đọc dữ liệu và ghép CQI.
    frame = load_data()

    # Chia dữ liệu theo mốc thời gian đã thiết lập.
    splits = training_pipeline.chronological_split(frame)

    # Bộ feature KPI và Counter ban đầu.
    baseline_features = list(training_pipeline.FEATURES)

    # Bổ sung hai đặc trưng CQI.
    cqi_features = baseline_features + CQI_FEATURES

    print("\nSố lượng feature:")
    print(f"Baseline: {len(baseline_features)}")
    print(f"With CQI: {len(cqi_features)}")

    results = []

    # --------------------------------------------------------
    # A1: XGBoost - Baseline và With CQI.
    # --------------------------------------------------------

    a1_baseline, a1_baseline_data = train_and_evaluate(
        frame,
        splits,
        target="a1",
        feature_set="baseline",
        features=baseline_features,
    )

    a1_cqi, a1_cqi_data = train_and_evaluate(
        frame,
        splits,
        target="a1",
        feature_set="with_cqi",
        features=cqi_features,
    )

    check_same_test_set(
        a1_baseline_data,
        a1_cqi_data,
    )

    results.extend([
        a1_baseline,
        a1_cqi,
    ])

    # --------------------------------------------------------
    # A4: LSTM - Baseline và With CQI.
    # --------------------------------------------------------

    a4_baseline, a4_baseline_data = train_and_evaluate(
        frame,
        splits,
        target="a4",
        feature_set="baseline",
        features=baseline_features,
    )

    a4_cqi, a4_cqi_data = train_and_evaluate(
        frame,
        splits,
        target="a4",
        feature_set="with_cqi",
        features=cqi_features,
    )

    check_same_test_set(
        a4_baseline_data,
        a4_cqi_data,
    )

    results.extend([
        a4_baseline,
        a4_cqi,
    ])

    # --------------------------------------------------------
    # Lưu kết quả đánh giá.
    # --------------------------------------------------------

    result_frame = pd.DataFrame(results)

    OUTPUT_FILE.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    result_frame.to_csv(
        OUTPUT_FILE,
        index=False,
        encoding="utf-8-sig",
    )

    # --------------------------------------------------------
    # In bảng so sánh F1.
    # --------------------------------------------------------

    print("\n" + "=" * 65)
    print("KẾT QUẢ SO SÁNH F1-SCORE TRƯỚC VÀ SAU KHI BỔ SUNG CQI")
    print("=" * 65)

    for target in ("A1", "A4"):

        target_rows = result_frame[
            result_frame["target"] == target
        ]

        baseline_f1 = target_rows.loc[
            target_rows["feature_set"] == "baseline",
            "f1",
        ].iloc[0]

        cqi_f1 = target_rows.loc[
            target_rows["feature_set"] == "with_cqi",
            "f1",
        ].iloc[0]

        delta = cqi_f1 - baseline_f1

        print(f"\n{target}:")
        print(f"F1 Baseline : {baseline_f1:.4f}")
        print(f"F1 With CQI : {cqi_f1:.4f}")
        print(f"F1 Delta    : {delta:+.4f}")

        if delta > 0:
            print("Nhận xét: F1 tăng sau khi bổ sung CQI.")
        elif delta < 0:
            print("Nhận xét: F1 giảm sau khi bổ sung CQI.")
        else:
            print("Nhận xét: F1 không thay đổi.")

    print("\nĐã hoàn thành đánh giá CQI.")
    print(f"Kết quả được lưu tại: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
