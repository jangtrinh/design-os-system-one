"""The cascade benchmark must never report a score it did not measure."""

import importlib.util
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = Path(__file__).parents[1] / "run_comprehensive_benchmark.py"


class FakeAgent:
    """Always answers "billing", unsure about every third case."""

    def __init__(self):
        self.calls = 0

    def predict(self, state, questions):
        self.calls += 1
        confidence = 0.2 if self.calls % 3 == 0 else 0.9
        return {"answers": {"dept": {"choice": "billing", "confidence": confidence}}}


@pytest.fixture
def bench(monkeypatch):
    monkeypatch.delenv("TYPESAFE_API_KEY", raising=False)
    monkeypatch.setitem(sys.modules, "laya_mlx", SimpleNamespace(load=lambda _: FakeAgent()))
    spec = importlib.util.spec_from_file_location("cascade_benchmark", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    def no_network(*args, **kwargs):
        raise AssertionError("the benchmark called the paid API")

    monkeypatch.setattr(module.urllib.request, "urlopen", no_network)
    return module


def run(bench, tmp_path, *args):
    output = tmp_path / "result.json"
    bench.main(["--output", str(output), *args])
    return json.loads(output.read_text(encoding="utf-8"))


def test_unmeasured_engines_get_no_score(bench, tmp_path, capsys):
    result = run(bench, tmp_path)
    assert result["mlx"]["n"] == len(bench.BENCHMARK_CASES)
    assert result["jev"] is None
    assert result["cascade"] is None
    assert "not measured" in capsys.readouterr().out


def test_an_exported_key_alone_does_not_spend_money(bench, tmp_path, monkeypatch):
    monkeypatch.setenv("TYPESAFE_API_KEY", "test-key")
    assert run(bench, tmp_path)["jev"] is None


def test_asking_for_jev_without_a_key_stops_before_loading(bench, tmp_path, capsys, monkeypatch):
    monkeypatch.setitem(sys.modules, "laya_mlx", None)
    with pytest.raises(SystemExit) as stopped:
        run(bench, tmp_path, "--jev")
    assert stopped.value.code == 2
    assert "TYPESAFE_API_KEY" in capsys.readouterr().err
    assert not (tmp_path / "result.json").exists()


@pytest.mark.parametrize("threshold", ["nan", "-0.1", "1.5"])
def test_a_threshold_outside_zero_to_one_is_refused(bench, tmp_path, threshold):
    with pytest.raises(SystemExit) as stopped:
        run(bench, tmp_path, f"--threshold={threshold}")
    assert stopped.value.code == 2


def test_cascade_uses_the_requested_threshold(bench, tmp_path, monkeypatch):
    monkeypatch.setenv("TYPESAFE_API_KEY", "test-key")
    monkeypatch.setattr(
        bench,
        "call_jev",
        lambda text, key: {"choice": "sales", "confidence": 0.8, "latency_ms": 500.0},
    )
    result = run(bench, tmp_path, "--jev", "--threshold", "0.3")
    n = len(bench.BENCHMARK_CASES)
    assert result["threshold"] == 0.3
    assert result["jev"]["p50_ms"] == 500.0
    sources = [case["source"] for case in result["cascade"]["cases"]]
    assert sources.count("jev") == result["cascade"]["escalated"]
    assert 0 < result["cascade"]["escalated"] < n / 2
    for case in result["cascade"]["cases"]:
        escalated = case["source"] == "jev"
        assert case["choice"] == ("sales" if escalated else "billing")
        assert (case["latency_ms"] > 500.0) == escalated
    assert run(bench, tmp_path, "--jev", "--threshold", "0.95")["cascade"]["escalated"] == n


def test_median_is_the_middle_of_an_even_sample(bench):
    cases = [{"correct": True, "latency_ms": ms} for ms in (1.0, 2.0, 4.0, 100.0)]
    summary = bench.summarize(cases)
    assert summary["p50_ms"] == 3.0
    assert summary["max_ms"] == 100.0
    assert summary["mean_ms"] == 26.75


def test_default_output_never_replaces_the_published_results(bench):
    published = SCRIPT.with_name("benchmark_cascade_results.json")
    assert bench.default_output() != published
    assert bench.default_output().parent == SCRIPT.parent / "artifacts"
