import json
import os
import re
import time
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import pandas as pd
import requests
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="Telesales Lead Engine API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

CONFIG_PATH = Path("config.json")

DEFAULT_PATHS: Dict[str, str] = {
    # Segment 1: Retention Lead Raw File
    "main_cohort": "H:/My Drive/Python/Telesales_Lead/Main Cohort.xlsx",
    # Segment 2: Acquisition Lead Raw File
    "new_reg": "H:/My Drive/Python/Telesales_Lead/new_reg.xlsx",
    "internal_cold_raw": "H:/My Drive/Python/Telesales_Lead/Internal Cold Call Raw.xlsx",
    "external_cold_main_raw": r"H:\My Drive\Python\Telesales_Lead\Extra_File\All City Cold.csv",
    "plus_45": r"H:\My Drive\Python\Telesales_Lead\Extra_File\plus_45.csv",
    "ib_call": r"H:\My Drive\Python\Telesales_Lead\ib_called_non_ordered_lead.csv",
    "info_call": "H:/My Drive/Python/Telesales_Lead/info_calls.xlsx",
    # Segment 3: System Exclude File
    "metabase_DND": "H:/My Drive/Python/Telesales_Lead/metabase dnd list.xlsx",
    "kam": "H:/My Drive/Python/Telesales_Lead/KAM Tagged Customer List.xlsx",
    "recent_ordered_customer": "H:/My Drive/Python/Telesales_Lead/recent_ordered_customer.xlsx",
    "extra_dnd_list_lead": "H:/My Drive/Python/Telesales_Lead/extra_dnd_list_lead.xlsx",
    "manual_exclude": "https://docs.google.com/spreadsheets/d/1CHppcj1IU6oI2H35_P74GmJMag70e85lx3mYatAXpUE/export?format=csv",
    "manual_exclude_xlsx": "H:/My Drive/Python/Telesales_Lead/Manual Exclude list.xlsx",
    # Segment 4: Telesales Called Customers File
    "previous_month": "H:/My Drive/Python/Telesales_Lead/Extra_File/Call_Details_For_TS_Cohort.xlsx",
    # Segment 5: For Acquisition Lead Exclude File
    "ordered_customer": "H:/My Drive/Python/Telesales_Lead/Partner Ordered Customer list.xlsx",
    "out_of_area": "H:/My Drive/Python/Telesales_Lead/Extra_File/Out Of Area & S Manager Customer.xlsx",
}

SEGMENT_MAP: Dict[str, str] = {
    "main_cohort": "retention_raw",
    "new_reg": "acquisition_raw",
    "internal_cold_raw": "acquisition_raw",
    "external_cold_main_raw": "acquisition_raw",
    "plus_45": "acquisition_raw",
    "ib_call": "acquisition_raw",
    "info_call": "acquisition_raw",
    "metabase_DND": "system_excludes",
    "kam": "system_excludes",
    "recent_ordered_customer": "system_excludes",
    "extra_dnd_list_lead": "system_excludes",
    "manual_exclude": "system_excludes",
    "manual_exclude_xlsx": "system_excludes",
    "previous_month": "previous_month",
    "ordered_customer": "acquisition_excludes",
    "out_of_area": "acquisition_excludes",
}

FILE_TYPE_MAP: Dict[str, str] = {
    "main_cohort": "XLSX",
    "new_reg": "XLSX",
    "internal_cold_raw": "XLSX",
    "external_cold_main_raw": "CSV",
    "plus_45": "CSV",
    "ib_call": "CSV",
    "info_call": "XLSX",
    "metabase_DND": "XLSX",
    "kam": "XLSX",
    "recent_ordered_customer": "XLSX",
    "extra_dnd_list_lead": "XLSX",
    "manual_exclude": "URL",
    "manual_exclude_xlsx": "XLSX",
    "previous_month": "XLSX",
    "ordered_customer": "XLSX",
    "out_of_area": "XLSX",
}

CACHED_DFS: Dict[str, pd.DataFrame] = {}
CACHED_RESULTS: Dict[str, Any] = {}
CACHED_COLUMN_MAPPINGS: List[Dict[str, str]] = []


class PathPayload(BaseModel):
    paths: Optional[Dict[str, str]] = None
    selectedKeys: Optional[List[str]] = None
    columnMappings: Optional[List[Dict[str, Any]]] = None


class SingleProcessPayload(BaseModel):
    key: str
    paths: Optional[Dict[str, str]] = None


def sanitize_paths(raw: Optional[Dict[str, str]]) -> Dict[str, str]:
    merged = dict(DEFAULT_PATHS)
    if raw:
        for k, v in raw.items():
            if k in merged and isinstance(v, str):
                merged[k] = v.strip()
    return merged


def sanitize_column_mappings(raw: Optional[List[Dict[str, Any]]]) -> List[Dict[str, str]]:
    if not isinstance(raw, list):
        return []
    clean: List[Dict[str, str]] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        target_key = str(item.get("targetKey", "")).strip()
        col_name = str(item.get("columnName", "")).strip()
        expr = str(item.get("expression", ""))
        item_id = str(item.get("id", "")).strip() or f"{target_key}_{col_name}_{idx}"
        if target_key in DEFAULT_PATHS and col_name:
            clean.append({
                "id": item_id,
                "targetKey": target_key,
                "columnName": col_name,
                "expression": expr,
            })
    return clean


def read_full_config() -> Dict[str, Any]:
    global CACHED_COLUMN_MAPPINGS
    if CONFIG_PATH.exists():
        try:
            with CONFIG_PATH.open("r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and "paths" in data:
                paths = sanitize_paths(data.get("paths"))
                mappings = sanitize_column_mappings(data.get("columnMappings"))
                CACHED_COLUMN_MAPPINGS = mappings
                return {"paths": paths, "columnMappings": mappings}
            if isinstance(data, dict):
                return {"paths": sanitize_paths(data), "columnMappings": CACHED_COLUMN_MAPPINGS}
        except Exception:
            pass
    write_full_config(DEFAULT_PATHS, CACHED_COLUMN_MAPPINGS)
    return {"paths": dict(DEFAULT_PATHS), "columnMappings": CACHED_COLUMN_MAPPINGS}


def read_config() -> Dict[str, str]:
    return read_full_config()["paths"]


def write_full_config(paths: Dict[str, str], mappings: List[Dict[str, str]]) -> None:
    global CACHED_COLUMN_MAPPINGS
    CACHED_COLUMN_MAPPINGS = mappings
    with CONFIG_PATH.open("w", encoding="utf-8") as f:
        json.dump({"paths": paths, "columnMappings": mappings}, f, indent=2)


def write_config(paths: Dict[str, str]) -> None:
    write_full_config(paths, CACHED_COLUMN_MAPPINGS)


def load_source(key: str, target_path: str) -> Dict[str, Any]:
    start = time.perf_counter()
    segment = SEGMENT_MAP[key]
    file_type = FILE_TYPE_MAP[key]

    if not target_path:
        return {
            "result": {
                "key": key,
                "segment": segment,
                "fileType": file_type,
                "path": target_path,
                "status": "error",
                "rowCount": 0,
                "loadTimeMs": int((time.perf_counter() - start) * 1000),
                "columns": [],
                "error": "Path is empty.",
            },
            "df": None,
        }

    try:
        if file_type == "URL":
            resp = requests.get(target_path, timeout=15)
            resp.raise_for_status()
            df = pd.read_csv(BytesIO(resp.content), dtype=str).fillna("").astype(str)
        elif not os.path.isfile(target_path):
            raise FileNotFoundError(f"File not found at path: {target_path}")
        elif key == "external_cold_main_raw":
            df = pd.read_csv(
                target_path,
                encoding="latin1",
                engine="python",
                sep=None,
                dtype=str,
            ).fillna("")
        elif file_type == "CSV":
            df = pd.read_csv(target_path, dtype=str).fillna("")
        elif key == "previous_month":
            df_sheet1 = pd.read_excel(target_path, sheet_name="Sheet1", dtype=str).fillna("")
            df_sheet1["call_status"] = "Dialed"

            df_sheet2 = pd.read_excel(target_path, sheet_name="Sheet2", dtype=str).fillna("")
            df_sheet2["call_status"] = "Answered"

            df = pd.concat([df_sheet1, df_sheet2], ignore_index=True).fillna("")
            load_ms = int((time.perf_counter() - start) * 1000)
            return {
                "result": {
                    "key": key,
                    "segment": segment,
                    "fileType": file_type,
                    "path": target_path,
                    "status": "success",
                    "rowCount": int(len(df)),
                    "loadTimeMs": load_ms,
                    "columns": [str(c) for c in df.columns],
                    "dialedCount": int(len(df_sheet1)),
                    "answeredCount": int(len(df_sheet2)),
                },
                "df": df.astype(str),
            }
        else:
            df = pd.read_excel(target_path, dtype=str).fillna("")

        df = df.astype(str)
        load_ms = int((time.perf_counter() - start) * 1000)
        return {
            "result": {
                "key": key,
                "segment": segment,
                "fileType": file_type,
                "path": target_path,
                "status": "success",
                "rowCount": int(len(df)),
                "loadTimeMs": load_ms,
                "columns": [str(c) for c in df.columns],
            },
            "df": df,
        }
    except Exception as exc:
        load_ms = int((time.perf_counter() - start) * 1000)
        return {
            "result": {
                "key": key,
                "segment": segment,
                "fileType": file_type,
                "path": target_path,
                "status": "error",
                "rowCount": 0,
                "loadTimeMs": load_ms,
                "columns": [],
                "error": str(exc),
            },
            "df": None,
        }


PHONE_COL_RE = re.compile(
    r"^(phone|mobile|contact|number|msisdn|tel|cell|phone_no|mobile_no|contact_no|phone_number|mobile_number|customer_phone|customer_number)$",
    re.IGNORECASE,
)


def compute_unique_system_excludes(dfs: List[pd.DataFrame]) -> int:
    unique_vals = set()
    for df in dfs:
        if df.empty or len(df.columns) == 0:
            continue
        cols = [str(c) for c in df.columns]
        target = next((c for c in cols if PHONE_COL_RE.match(c.strip())), None)
        if not target:
            target = next((c for c in cols if "phone" in c.lower() or "mobile" in c.lower() or "number" in c.lower()), cols[0])
        for val in df[target].astype(str):
            cleaned = val.strip().removesuffix(".0").strip()
            if cleaned and cleaned.lower() != "nan":
                unique_vals.add(cleaned)
    return len(unique_vals)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/config")
def get_config():
    return read_full_config()


@app.post("/api/config")
def save_config(payload: PathPayload):
    existing = read_full_config()
    paths = sanitize_paths(payload.paths if payload.paths is not None else existing["paths"])
    mappings = (
        sanitize_column_mappings(payload.columnMappings)
        if payload.columnMappings is not None
        else existing["columnMappings"]
    )
    write_full_config(paths, mappings)
    return {"paths": paths, "columnMappings": mappings}


def build_load_data_payload(paths: Dict[str, str], total_duration_ms: int) -> Dict[str, Any]:
    files: Dict[str, Any] = {}
    errors: List[Dict[str, str]] = []

    for key in DEFAULT_PATHS:
        if key in CACHED_RESULTS:
            files[key] = CACHED_RESULTS[key]
        else:
            files[key] = {
                "key": key,
                "segment": SEGMENT_MAP[key],
                "fileType": FILE_TYPE_MAP[key],
                "path": paths[key],
                "status": "error",
                "rowCount": 0,
                "loadTimeMs": 0,
                "columns": [],
                "error": f"Not loaded yet ({paths[key]})",
            }
        res = files[key]
        if res["status"] == "error":
            errors.append(
                {
                    "key": key,
                    "segment": res["segment"],
                    "path": res["path"],
                    "message": res.get("error", "Unknown error"),
                }
            )

    retention_raw_count = files["main_cohort"]["rowCount"]
    acquisition_raw_total = sum(
        files[k]["rowCount"]
        for k in ["new_reg", "internal_cold_raw", "external_cold_main_raw", "plus_45", "ib_call", "info_call"]
    )
    sys_keys = ["metabase_DND", "kam", "recent_ordered_customer", "extra_dnd_list_lead", "manual_exclude", "manual_exclude_xlsx"]
    system_exclude_raw_total = sum(files[k]["rowCount"] for k in sys_keys)
    system_exclude_unique_count = compute_unique_system_excludes(
        [CACHED_DFS[k] for k in sys_keys if k in CACHED_DFS]
    )

    prev_dialed = files["previous_month"].get("dialedCount", 0)
    prev_answered = files["previous_month"].get("answeredCount", 0)
    prev_total = files["previous_month"]["rowCount"]
    acq_exclude_total = files["ordered_customer"]["rowCount"] + files["out_of_area"]["rowCount"]

    return {
        "summary": {
            "retentionRawCount": retention_raw_count,
            "acquisitionRawTotal": acquisition_raw_total,
            "systemExcludeUniqueCount": system_exclude_unique_count,
            "systemExcludeRawTotal": system_exclude_raw_total,
            "previousMonthDialedCount": prev_dialed,
            "previousMonthAnsweredCount": prev_answered,
            "previousMonthTotalCount": prev_total,
            "acquisitionExcludeTotal": acq_exclude_total,
            "totalLoadedRows": retention_raw_count + acquisition_raw_total + prev_total,
            "totalExcludedRows": system_exclude_raw_total + acq_exclude_total,
            "readableFilesCount": sum(1 for f in files.values() if f["status"] == "success"),
            "missingFilesCount": sum(1 for f in files.values() if f["status"] == "error"),
            "totalFilesCount": len(DEFAULT_PATHS),
            "lastRunAt": datetime.now(timezone.utc).isoformat(),
            "totalDurationMs": total_duration_ms,
        },
        "files": files,
        "errors": errors,
    }


@app.post("/api/reset-batch")
def reset_batch(payload: Optional[PathPayload] = None):
    paths = sanitize_paths(payload.paths if payload else read_config())
    write_config(paths)
    selected = set(payload.selectedKeys or []) if payload and payload.selectedKeys is not None else set(DEFAULT_PATHS.keys())
    CACHED_DFS.clear()
    CACHED_RESULTS.clear()
    for key in DEFAULT_PATHS:
        if key not in selected:
            CACHED_RESULTS[key] = {
                "key": key,
                "segment": SEGMENT_MAP[key],
                "fileType": FILE_TYPE_MAP[key],
                "path": paths[key],
                "status": "skipped",
                "rowCount": 0,
                "loadTimeMs": 0,
                "columns": [],
            }
    return {"ok": True}


@app.post("/api/process-single")
def process_single(payload: SingleProcessPayload):
    run_start = time.perf_counter()
    paths = sanitize_paths(payload.paths if payload.paths else read_config())
    key = payload.key
    if key not in DEFAULT_PATHS:
        return {"error": f"Unknown source key: {key}"}
    outcome = load_source(key, paths[key])
    CACHED_RESULTS[key] = outcome["result"]
    if outcome["df"] is not None:
        CACHED_DFS[key] = outcome["df"]
    return build_load_data_payload(paths, int((time.perf_counter() - run_start) * 1000))


@app.post("/api/load-data")
def load_data(payload: Optional[PathPayload] = None):
    run_start = time.perf_counter()
    paths = sanitize_paths(payload.paths if payload else read_config())
    write_config(paths)
    selected = set(payload.selectedKeys) if payload and payload.selectedKeys is not None else None

    CACHED_DFS.clear()
    CACHED_RESULTS.clear()

    for key in DEFAULT_PATHS:
        if selected is not None and key not in selected:
            CACHED_RESULTS[key] = {
                "key": key,
                "segment": SEGMENT_MAP[key],
                "fileType": FILE_TYPE_MAP[key],
                "path": paths[key],
                "status": "skipped",
                "rowCount": 0,
                "loadTimeMs": 0,
                "columns": [],
            }
            continue
        outcome = load_source(key, paths[key])
        CACHED_RESULTS[key] = outcome["result"]
        if outcome["df"] is not None:
            CACHED_DFS[key] = outcome["df"]

    return build_load_data_payload(paths, int((time.perf_counter() - run_start) * 1000))


@app.get("/api/preview")
def get_preview(
    segment: str = "retention_raw",
    sourceKey: str = "all",
    callStatus: Literal["all", "Dialed", "Answered"] = "all",
    search: str = "",
    page: int = Query(1, ge=1),
    pageSize: int = Query(50, ge=10, le=200),
):
    if not CACHED_COLUMN_MAPPINGS:
        read_full_config()

    seg_keys = [k for k, s in SEGMENT_MAP.items() if s == segment]
    active_keys = seg_keys if sourceKey == "all" else [k for k in seg_keys if k == sourceKey]

    frames = []
    mapped_cols: List[str] = []
    include_source = sourceKey == "all" and len(active_keys) > 1
    for k in active_keys:
        df = CACHED_DFS.get(k)
        if df is not None and not df.empty:
            chunk = df.copy()
            if include_source:
                chunk.insert(0, "_source_file", k)
            for rule in CACHED_COLUMN_MAPPINGS:
                if rule["targetKey"] == k:
                    col_name = rule["columnName"]
                    expr = rule["expression"]
                    if col_name not in mapped_cols:
                        mapped_cols.append(col_name)
                    if "{" in expr:
                        def eval_row(r: pd.Series, e: str = expr, sk: str = k, sg: str = segment) -> str:
                            return re.sub(
                                r"\{([^}]+)\}",
                                lambda m: sk if m.group(1).strip() in ("_source_file", "_file_key")
                                else sg if m.group(1).strip() == "_segment"
                                else str(r.get(m.group(1).strip(), "")),
                                e,
                            )
                        chunk[col_name] = chunk.apply(eval_row, axis=1)
                    else:
                        chunk[col_name] = expr
            frames.append(chunk)

    if not frames:
        return {
            "segment": segment,
            "sourceKey": sourceKey,
            "callStatus": callStatus,
            "search": search,
            "page": 1,
            "pageSize": pageSize,
            "totalRows": 0,
            "filteredRows": 0,
            "totalPages": 1,
            "columns": [],
            "mappedColumns": [],
            "rows": [],
        }

    combined = pd.concat(frames, ignore_index=True).fillna("")
    total_rows = int(len(combined))

    if segment == "previous_month" and callStatus != "all" and "call_status" in combined.columns:
        combined = combined[combined["call_status"] == callStatus]

    if search.strip():
        q = search.strip().lower()
        mask = combined.apply(lambda col: col.astype(str).str.lower().str.contains(q, regex=False)).any(axis=1)
        combined = combined[mask]

    filtered_rows = int(len(combined))
    total_pages = max(1, (filtered_rows + page_size - 1) // pageSize if (page_size := pageSize) else 1)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * pageSize
    paged = combined.iloc[start : start + pageSize]

    return {
        "segment": segment,
        "sourceKey": sourceKey,
        "callStatus": callStatus,
        "search": search,
        "page": safe_page,
        "pageSize": pageSize,
        "totalRows": total_rows,
        "filteredRows": filtered_rows,
        "totalPages": total_pages,
        "columns": [str(c) for c in combined.columns],
        "mappedColumns": mapped_cols,
        "rows": paged.to_dict(orient="records"),
    }
