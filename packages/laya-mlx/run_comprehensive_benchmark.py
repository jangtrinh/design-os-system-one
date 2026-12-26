#!/usr/bin/env python3
"""Accuracy and latency of Laya MLX, and optionally TypeSafe Jev and the cascade of both.

Runs 20 Vietnamese support tickets (clear, ambiguous, boundary) once per engine. That is
enough to compare engines on one machine, not to quote tail latency.
"""

import argparse
import json
import os
import platform
import statistics
import time
import urllib.request
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

MODEL = "aac6fef/laya-multilingual-mlx"
JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone"

CRITERIA = {
    "billing": "Hóa đơn, hoàn tiền, thanh toán, biểu phí",
    "technical": "Lỗi kỹ thuật, crash, không đăng nhập được, bug",
    "logistics": "Giao hàng, vận chuyển, tình trạng đơn hàng",
    "sales": "Tư vấn mua hàng, báo giá, tài khoản doanh nghiệp",
}
QUESTION = "Tin nhắn của khách hàng thuộc bộ phận nào?"
QUESTIONS = {"dept": {"type": "choice", "instructions": QUESTION, "criteria": CRITERIA}}

# 20 Test Cases in Vietnamese with ground truth and difficulty tiers
BENCHMARK_CASES = [
    # Clear (Đơn ý định rõ ràng)
    {
        "text": "Tôi bị trừ tiền 2 lần vào thẻ Visa, vui lòng hoàn lại tiền.",
        "expected": "billing",
        "tier": "clear",
    },
    {
        "text": "Làm thế nào để xuất hóa đơn VAT điện tử cho công ty?",
        "expected": "billing",
        "tier": "clear",
    },
    {
        "text": "Thanh toán báo lỗi giao dịch không thành công mã 05.",
        "expected": "billing",
        "tier": "clear",
    },
    {
        "text": "App cứ mở lên là bị văng ra màn hình chính, dùng iPhone 15.",
        "expected": "technical",
        "tier": "clear",
    },
    {
        "text": "API trả về status 500 Internal Server Error liên tục từ sáng nay.",
        "expected": "technical",
        "tier": "clear",
    },
    {
        "text": "Tôi quên mật khẩu và link reset không gửi về email.",
        "expected": "technical",
        "tier": "clear",
    },
    {
        "text": "Đơn hàng #8921 của tôi giao tới đâu rồi shop?",
        "expected": "logistics",
        "tier": "clear",
    },
    {
        "text": "Hệ thống báo đã giao nhưng tôi chưa nhận được kiện hàng nào.",
        "expected": "logistics",
        "tier": "clear",
    },
    {
        "text": "Tôi muốn đổi địa chỉ nhận hàng sang quận khác có được không?",
        "expected": "logistics",
        "tier": "clear",
    },
    {
        "text": "Bảng giá gói Enterprise cho team 50 người là bao nhiêu?",
        "expected": "sales",
        "tier": "clear",
    },
    {
        "text": "Bên em có hỗ trợ demo sản phẩm trực tiếp qua Zoom không?",
        "expected": "sales",
        "tier": "clear",
    },
    # Ambiguous (Đa ý định, ranh giới mập mờ)
    {
        "text": "Hệ thống lỗi không dùng được cả tuần nay, tôi muốn hủy dịch vụ và đòi lại tiền.",
        "expected": "billing",
        "tier": "ambiguous",
    },
    {
        "text": "Hàng giao tới nơi bị vỡ nát, tôi không nhận và yêu cầu hoàn tiền gấp.",
        "expected": "billing",
        "tier": "ambiguous",
    },
    {
        "text": "Đăng nhập không được mà đang tính mua thêm 5 license cho nhân viên.",
        "expected": "sales",
        "tier": "ambiguous",
    },
    {
        "text": "Hóa đơn gửi sai mã số thuế mà hàng cũng chưa thấy chuyển tới.",
        "expected": "billing",
        "tier": "ambiguous",
    },
    {
        "text": "Muốn mua bản quyền mà tính năng export pdf bị lỗi font tiếng Việt.",
        "expected": "sales",
        "tier": "ambiguous",
    },
    # Boundary (Nhiễu, chào hỏi, cộc lốc)
    {"text": "Alo", "expected": "sales", "tier": "boundary"},
    {"text": "Shop còn đó không", "expected": "sales", "tier": "boundary"},
    {"text": "???", "expected": "technical", "tier": "boundary"},
    {"text": "cần trợ giúp gấp", "expected": "technical", "tier": "boundary"},
]


def ask_laya(agent, text: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    answer = agent.predict(text, QUESTIONS)["answers"]["dept"]
    return {
        "choice": answer["choice"],
        "confidence": answer["confidence"],
        "probabilities": answer.get("probabilities", {}),
        "latency_ms": (time.perf_counter() - t0) * 1000,
    }


def call_jev(text: str, api_key: str) -> dict[str, Any]:
    """One paid request to the TypeSafe API."""
    body = json.dumps({"state": text, "model": "jev-latest", "questions": QUESTIONS}).encode()
    request = urllib.request.Request(
        JEV_ENDPOINT,
        data=body,
        headers={"authorization": f"Bearer {api_key}", "content-type": "application/json"},
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(request, timeout=30) as response:
        answer = json.loads(response.read())["answers"]["dept"]
    return {
        "choice": answer["choice"],
        "confidence": answer["confidence"],
        "probabilities": answer.get("probabilities", {}),
        "latency_ms": (time.perf_counter() - t0) * 1000,
    }


def evaluate(ask: Callable[[str], dict[str, Any]], source: str) -> list[dict[str, Any]]:
    results = []
    for case in BENCHMARK_CASES:
        answer = ask(case["text"])
        correct = answer["choice"] == case["expected"]
        results.append({**case, **answer, "correct": correct, "source": source})
    return results


def cascade(laya, jev, threshold: float) -> list[dict[str, Any]]:
    """Keep Laya's answer when it is confident enough, otherwise pay for Jev on top."""
    return [
        local
        if local["confidence"] >= threshold
        else {**remote, "latency_ms": local["latency_ms"] + remote["latency_ms"]}
        for local, remote in zip(laya, jev, strict=True)
    ]


def summarize(cases: list[dict[str, Any]]) -> dict[str, Any]:
    latencies = [case["latency_ms"] for case in cases]
    return {
        "n": len(cases),
        "accuracy": sum(case["correct"] for case in cases) / len(cases),
        "p50_ms": statistics.median(latencies),
        "mean_ms": statistics.fmean(latencies),
        "max_ms": max(latencies),
        "escalated": sum(case.get("source") == "jev" for case in cases),
        "cases": cases,
    }


def print_report(engines: dict[str, dict[str, Any] | None]) -> None:
    header = f"{'Engine':<22} | {'Accuracy':>8} | {'P50 ms':>8} | {'Mean ms':>8} | {'Max ms':>8}"
    print(f"\n{header} | {'Sent to Jev':>11}")
    print("-" * (len(header) + 14))
    for name, summary in engines.items():
        if summary is None:
            print(f"{name:<22} | not measured (add --jev to call the paid API)")
            continue
        print(
            f"{name:<22} | {summary['accuracy']:>8.1%} | {summary['p50_ms']:>8.2f}"
            f" | {summary['mean_ms']:>8.2f} | {summary['max_ms']:>8.2f}"
            f" | {summary['escalated']:>5}/{summary['n']}"
        )
        for tier in ("clear", "ambiguous", "boundary"):
            hits = [case["correct"] for case in summary["cases"] if case["tier"] == tier]
            print(f"{'  ' + tier:<22} | {sum(hits)}/{len(hits)} correct")


def default_output() -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return Path(__file__).resolve().parent / "artifacts" / f"cascade-{stamp}.json"


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--jev", action="store_true", help="also call the paid TypeSafe API")
    parser.add_argument("--threshold", type=float, default=0.30, help="default: %(default)s")
    parser.add_argument("--output", type=Path, help="default: artifacts/cascade-<time>.json")
    args = parser.parse_args(argv)
    if not 0 <= args.threshold <= 1:
        parser.error("--threshold must be between 0 and 1")
    api_key = os.environ.get("TYPESAFE_API_KEY")
    if args.jev and not api_key:
        parser.error("--jev needs TYPESAFE_API_KEY to be set")

    import laya_mlx as laya

    agent = laya.load(MODEL)
    ask_laya(agent, "Test warmup")
    laya_cases = evaluate(lambda text: ask_laya(agent, text), "laya_mlx")

    jev_cases = None
    if args.jev:
        print(f"Sending {len(BENCHMARK_CASES)} paid requests to {JEV_ENDPOINT}")
        jev_cases = evaluate(lambda text: call_jev(text, api_key), "jev")

    result = {
        "model": MODEL,
        "machine": platform.platform(),
        "measured_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "threshold": args.threshold,
        "mlx": summarize(laya_cases),
        "jev": summarize(jev_cases) if jev_cases else None,
        "cascade": (
            summarize(cascade(laya_cases, jev_cases, args.threshold)) if jev_cases else None
        ),
    }
    print_report(
        {
            "Laya MLX (local)": result["mlx"],
            "TypeSafe Jev (API)": result["jev"],
            f"Cascade at {args.threshold:.2f}": result["cascade"],
        }
    )

    output = args.output or default_output()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nRaw results: {output}")


if __name__ == "__main__":
    main()
