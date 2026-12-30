"use strict";

/*
 * ビューアー・エディター共通のデバッグ用ベンチマーク実行・集計基盤です。
 * 個別機能の処理、UI、コンソール出力は扱いません。
 */
(function (root) {
	const DEBUG_BENCHMARK_RESULT_VERSION = 1;
	const DEFAULT_DEBUG_BENCHMARK_ITERATIONS = 3;
	const MAX_DEBUG_BENCHMARK_ITERATIONS = 20;

	function normalizeDebugBenchmarkIterations(value) {
		const number = Number(value);
		if (!Number.isFinite(number)) return DEFAULT_DEBUG_BENCHMARK_ITERATIONS;
		return Math.min(MAX_DEBUG_BENCHMARK_ITERATIONS, Math.max(1, Math.trunc(number)));
	}

	function summarizeDebugBenchmarkValues(values) {
		const normalized = values.filter(Number.isFinite).map(value => Math.max(0, value));
		if (!normalized.length) return null;
		const total = normalized.reduce((sum, value) => sum + value, 0);
		return {
			count: normalized.length,
			average: total / normalized.length,
			minimum: Math.min(...normalized),
			maximum: Math.max(...normalized)
		};
	}

	function summarizeDebugBenchmarkMeasurements(measurements) {
		const successful = measurements.filter(measurement => measurement?.outcome === "success");
		const phaseNames = new Set();
		successful.forEach(measurement => {
			Object.keys(measurement.phases || {}).forEach(name => phaseNames.add(name));
		});
		const phases = {};
		phaseNames.forEach(name => {
			const summary = summarizeDebugBenchmarkValues(successful.map(measurement => measurement.phases?.[name]));
			if (summary) phases[name] = summary;
		});
		return {
			successfulCount: successful.length,
			totalMs: summarizeDebugBenchmarkValues(successful.map(measurement => measurement.totalMs)),
			yieldWaitMs: summarizeDebugBenchmarkValues(successful.map(measurement => measurement.yieldWaitMs)),
			phases
		};
	}

	class DebugBenchmarkAbortError extends Error {
		constructor(message = "ベンチマークを中断しました。") {
			super(message);
			this.name = "DebugBenchmarkAbortError";
		}
	}

	class DebugBenchmarkRunner {
		constructor(options = {}) {
			this.yieldControl = typeof options.yieldControl === "function"
				? options.yieldControl
				: () => new Promise(resolve => setTimeout(resolve, 0));
			this.running = false;
		}

		async run(definition = {}) {
			if (this.running) throw new Error("別の自動ベンチマークを実行中です。");
			const cases = Array.isArray(definition.cases) ? definition.cases : [];
			if (!cases.length) throw new Error("ベンチマーク条件がありません。");
			const iterations = normalizeDebugBenchmarkIterations(definition.iterations);
			const shouldAbort = typeof definition.shouldAbort === "function" ? definition.shouldAbort : () => false;
			const onProgress = typeof definition.onProgress === "function" ? definition.onProgress : () => {};
			const result = {
				version: DEBUG_BENCHMARK_RESULT_VERSION,
				featureId: typeof definition.featureId === "string" && definition.featureId
					? definition.featureId
					: "unknown",
				outcome: "success",
				iterations,
				context: definition.context && typeof definition.context === "object"
					? { ...definition.context }
					: {},
				cases: []
			};

			this.running = true;
			try {
				for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
					if (shouldAbort()) throw new DebugBenchmarkAbortError();
					const definitionCase = cases[caseIndex] || {};
					const caseResult = {
						id: typeof definitionCase.id === "string" && definitionCase.id
							? definitionCase.id
							: `case-${caseIndex + 1}`,
						label: typeof definitionCase.label === "string" ? definitionCase.label : "",
						outcome: "success",
						measurements: [],
						summary: null
					};
					result.cases.push(caseResult);
					let prepared;
					try {
						onProgress({ stage: "prepare", caseIndex, caseCount: cases.length, caseResult });
						prepared = typeof definitionCase.prepare === "function"
							? await definitionCase.prepare()
							: undefined;
						if (prepared?.skipReason) {
							caseResult.outcome = "skipped";
							caseResult.skipReason = String(prepared.skipReason);
							continue;
						}
						if (typeof definitionCase.getPreparationDetails === "function") {
							const preparation = definitionCase.getPreparationDetails(prepared);
							if (preparation && typeof preparation === "object") {
								caseResult.preparation = preparation;
							}
						}
						if (typeof definitionCase.run !== "function") {
							throw new Error(`${caseResult.label || caseResult.id}の計測処理がありません。`);
						}
						for (let iteration = 0; iteration < iterations; iteration += 1) {
							if (shouldAbort()) throw new DebugBenchmarkAbortError();
							onProgress({
								stage: "run",
								caseIndex,
								caseCount: cases.length,
								iteration,
								iterations,
								caseResult
							});
							const measurement = await definitionCase.run({ iteration, prepared });
							if (measurement?.outcome === "aborted") throw new DebugBenchmarkAbortError();
							if (!measurement || measurement.outcome !== "success") {
								throw new Error(`${caseResult.label || caseResult.id}の計測を完了できませんでした。`);
							}
							caseResult.measurements.push(measurement);
							if (iteration + 1 < iterations) await this.yieldControl();
						}
						caseResult.summary = summarizeDebugBenchmarkMeasurements(caseResult.measurements);
					} catch (error) {
						if (error?.name === "DebugBenchmarkAbortError") {
							caseResult.outcome = "aborted";
							result.outcome = "aborted";
						} else {
							caseResult.outcome = "error";
							caseResult.error = error?.message || String(error);
							result.outcome = "error";
						}
					} finally {
						try {
							if (typeof definitionCase.cleanup === "function") await definitionCase.cleanup(prepared);
						} catch (error) {
							caseResult.outcome = "error";
							caseResult.error = error?.message || String(error);
							result.outcome = "error";
						}
					}
					if (result.outcome !== "success") break;
					if (caseIndex + 1 < cases.length) await this.yieldControl();
				}
			} catch (error) {
				result.outcome = error?.name === "DebugBenchmarkAbortError" ? "aborted" : "error";
				result.error = error?.message || String(error);
			} finally {
				this.running = false;
			}
			onProgress({ stage: "complete", result });
			return result;
		}
	}

	const api = Object.freeze({
		DEBUG_BENCHMARK_RESULT_VERSION,
		DEFAULT_DEBUG_BENCHMARK_ITERATIONS,
		MAX_DEBUG_BENCHMARK_ITERATIONS,
		normalizeDebugBenchmarkIterations,
		summarizeDebugBenchmarkValues,
		summarizeDebugBenchmarkMeasurements,
		DebugBenchmarkRunner
	});

	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterToolsDebugBenchmark = api;
})(globalThis);
