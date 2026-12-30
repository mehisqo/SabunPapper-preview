"use strict";

/*
 * sabunPepper Viewer
 * デバッグモード中の自動ベンチマークと、透明境界固有の比較条件を担当します。
 */
Object.assign(window.CharacterViewer.prototype, {
	getTransparencyBoundaryBenchmarkSummaryText(result) {
		const format = value => window.CharacterToolsDebugMode.formatDebugMilliseconds(value);
		const lines = [`透明境界 自動ベンチマーク（各${result.iterations}回）`];
		result.cases.forEach(caseResult => {
			if (caseResult.outcome === "skipped") {
				lines.push(`${caseResult.label}：スキップ（${caseResult.skipReason}）`);
				return;
			}
			if (caseResult.outcome !== "success" || !caseResult.summary?.totalMs) {
				lines.push(`${caseResult.label}：${caseResult.outcome}`);
				return;
			}
			const total = caseResult.summary.totalMs;
			const composite = caseResult.summary.phases.compositeMs;
			const pixelRead = caseResult.summary.phases.pixelReadMs;
			let line = (
				`${caseResult.label}：合計 ${format(total.average)}（${format(total.minimum)}～${format(total.maximum)}）`
				+ `｜合成 ${format(composite?.average)}`
				+ `｜画素読取 ${format(pixelRead?.average)}`
			);
			if (caseResult.preparation && caseResult.effectiveTotals) {
				line += `｜準備 ${format(caseResult.preparation.totalMs)}`
					+ `｜準備込み ${format(caseResult.effectiveTotals.preparationPlusAverageMeasurementMs)}`;
			}
			lines.push(line);
		});
		return lines.join("\n");
	},

	async captureTransparencyBoundaryBenchmarkMeasurement(options = {}) {
		let capturedMeasurement = null;
		const succeeded = await this.generateTransparencyBoundary({
			debugTrigger: options.trigger,
			sourceSnapshot: options.sourceSnapshot,
			debugPublish: false,
			debugLog: false,
			onDebugMeasurement: measurement => { capturedMeasurement = measurement; }
		});
		if (capturedMeasurement?.outcome === "aborted") return capturedMeasurement;
		if (!succeeded || !capturedMeasurement || capturedMeasurement.outcome !== "success") {
			throw new Error("透明境界の計測を完了できませんでした。");
		}
		return capturedMeasurement;
	},

	async createDetachedTransparencyBoundarySnapshot(snapshot) {
		if (typeof window.createImageBitmap !== "function") {
			return { skipReason: "このブラウザーではImageBitmapを利用できません。" };
		}
		// 本番キャッシュと診断用の全画像セットを同時保持せず、ピークメモリの二重化を避けます。
		this.releasePreviewDisplayImageBitmapCache?.();
		const bitmaps = [];
		const images = [];
		const preparationStartedAt = this.getPreviewDisplayDebugNow();
		try {
			for (let index = 0; index < snapshot.sourceImages.length; index += 1) {
				const image = snapshot.sourceImages[index];
				const imageStartedAt = this.getPreviewDisplayDebugNow();
				const bitmap = await window.createImageBitmap(image);
				const createMs = this.getPreviewDisplayDebugNow() - imageStartedAt;
				const width = Number.isInteger(bitmap.width) && bitmap.width > 0
					? bitmap.width
					: (image.naturalWidth || image.width || 0);
				const height = Number.isInteger(bitmap.height) && bitmap.height > 0
					? bitmap.height
					: (image.naturalHeight || image.height || 0);
				bitmaps.push(bitmap);
				images.push({
					index,
					width,
					height,
					pixelCount: width * height,
					estimatedRgbaBytes: width * height * 4,
					createMs
				});
			}
			const totalMs = this.getPreviewDisplayDebugNow() - preparationStartedAt;
			return {
				bitmaps,
				snapshot: { ...snapshot, sourceImages: bitmaps },
				preparation: {
					totalMs,
					imageCount: images.length,
					pixelCount: images.reduce((sum, image) => sum + image.pixelCount, 0),
					estimatedRgbaBytes: images.reduce((sum, image) => sum + image.estimatedRgbaBytes, 0),
					images
				}
			};
		} catch (error) {
			bitmaps.forEach(bitmap => bitmap?.close?.());
			throw error;
		}
	},

	closeDetachedTransparencyBoundarySnapshot(prepared) {
		prepared?.bitmaps?.forEach(bitmap => bitmap?.close?.());
	},

	async runTransparencyBoundaryBenchmark() {
		if (!this.isDebugModeEnabled?.() || !this.previewDisplayModeHost?.enabled
			|| !this.previewZoomSurface || this.previewDisplayBusy || this.previewDisplayDiagnosticRunning) {
			return false;
		}
		const benchmarkApi = window.CharacterToolsDebugBenchmark;
		if (!benchmarkApi) {
			this.previewDisplaySettingsStatus.textContent = "自動ベンチマーク基盤を読み込めませんでした。";
			return false;
		}
		const fixedSnapshot = this.createCompositeSourceSnapshot();
		const fixedSignature = fixedSnapshot.signature;
		const baseSize = this.getPreviewBaseSize?.();
		if (!Number.isFinite(baseSize?.width) || !Number.isFinite(baseSize?.height)
			|| baseSize.width <= 0 || baseSize.height <= 0) {
			return false;
		}
		const previousWidth = this.previewZoomSurface.style.width;
		const previousHeight = this.previewZoomSurface.style.height;
		const runner = new benchmarkApi.DebugBenchmarkRunner({
			// 各反復の間に実際の画面描画を完了させ、重い300%表示を飛ばして次の計測へ進まないようにします。
			yieldControl: () => this.waitForPreviewDisplayPaint(2)
		});
		const sourceStillMatches = () => {
			try {
				return this.createCompositeSourceSnapshot().signature === fixedSignature;
			} catch (_error) {
				return false;
			}
		};
		const updateProgress = event => {
			if (event.stage === "prepare") {
				this.previewDisplaySettingsStatus.textContent = `${event.caseResult.label}を準備しています…`;
			} else if (event.stage === "run") {
				this.previewDisplaySettingsStatus.textContent = `${event.caseResult.label}を計測しています… ${event.iteration + 1}/${event.iterations}`;
			}
		};

		this.previewDisplayDiagnosticRunning = true;
		this.setPreviewDisplayBusy(true);
		try {
			const result = await runner.run({
				featureId: "transparencyBoundary",
				iterations: 3,
				context: {
					width: fixedSnapshot.originalSize.width,
					height: fixedSnapshot.originalSize.height,
					pixelCount: fixedSnapshot.originalSize.width * fixedSnapshot.originalSize.height,
					displayZoomPercent: Math.round((this.previewZoom || 1) * 100),
					settleFramesBetweenMeasurements: 2,
					caseOrderVersion: "detached-before-base-v2",
					sourceImageCount: fixedSnapshot.sourceImages.length,
					alphaThreshold: this.previewDisplaySettings.alphaThreshold,
					boundaryPlacement: this.previewDisplaySettings.boundaryPlacement,
					boundaryThickness: this.previewDisplaySettings.boundaryThickness,
					highlightColorId: this.previewDisplaySettings.highlightColorId
				},
				shouldAbort: () => !sourceStillMatches(),
				onProgress: updateProgress,
				cases: [
					{
						id: "currentDisplay",
						label: "現在の表示状態",
						run: () => this.captureTransparencyBoundaryBenchmarkMeasurement({
							trigger: "benchmarkCurrentDisplay"
						})
					},
					{
						id: "detachedImageBitmap",
						label: "分離ImageBitmap",
						prepare: () => this.createDetachedTransparencyBoundarySnapshot(fixedSnapshot),
						getPreparationDetails: prepared => prepared?.preparation || null,
						run: ({ prepared }) => this.captureTransparencyBoundaryBenchmarkMeasurement({
							trigger: "benchmarkDetachedImageBitmap",
							sourceSnapshot: prepared.snapshot
						}),
						cleanup: prepared => this.closeDetachedTransparencyBoundarySnapshot(prepared)
					},
					{
						id: "baseDisplaySize",
						label: "100%相当の表示寸法",
						prepare: async () => {
							this.previewZoomSurface.style.width = `${Math.max(1, Math.round(baseSize.width))}px`;
							this.previewZoomSurface.style.height = `${Math.max(1, Math.round(baseSize.height))}px`;
							await this.waitForPreviewDisplayPaint(2);
							return { previousWidth, previousHeight };
						},
						run: () => this.captureTransparencyBoundaryBenchmarkMeasurement({
							trigger: "benchmarkBaseDisplaySize"
						}),
						cleanup: async prepared => {
							this.previewZoomSurface.style.width = prepared?.previousWidth ?? previousWidth;
							this.previewZoomSurface.style.height = prepared?.previousHeight ?? previousHeight;
							await this.waitForPreviewDisplayPaint(2);
						}
					}
				]
			});
			const detachedCase = result.cases.find(caseResult => caseResult.id === "detachedImageBitmap");
			if (detachedCase?.preparation && detachedCase.summary?.totalMs) {
				const preparationMs = detachedCase.preparation.totalMs;
				const averageMs = detachedCase.summary.totalMs.average;
				const firstMeasurementMs = detachedCase.measurements[0]?.totalMs || averageMs;
				detachedCase.effectiveTotals = {
					preparationPlusFirstMeasurementMs: preparationMs + firstMeasurementMs,
					preparationPlusAverageMeasurementMs: preparationMs + averageMs,
					amortizedAverageAcrossIterationsMs: averageMs + preparationMs / detachedCase.measurements.length
				};
			}
			const text = this.getTransparencyBoundaryBenchmarkSummaryText(result);
			console.debug("[Benchmark][transparencyBoundary]", text, result);
			if (result.outcome === "success") {
				this.previewDisplaySettingsStatus.textContent = "自動ベンチマークが完了しました。結果をコンソールへ出力しました。";
				this.setStatus("透明境界の自動ベンチマークが完了しました。");
				return true;
			}
			const message = result.outcome === "aborted"
				? "画面状態が変わったため、自動ベンチマークを中断しました。"
				: "自動ベンチマークを完了できませんでした。";
			this.previewDisplaySettingsStatus.textContent = message;
			this.setStatus(message, result.outcome === "error" ? "error" : "");
			return false;
		} catch (error) {
			const message = `自動ベンチマークを実行できませんでした: ${error.message}`;
			this.previewDisplaySettingsStatus.textContent = message;
			this.setStatus(message, "error");
			return false;
		} finally {
			this.previewZoomSurface.style.width = previousWidth;
			this.previewZoomSurface.style.height = previousHeight;
			this.previewDisplayDiagnosticRunning = false;
			this.setPreviewDisplayBusy(false);
		}
	}
});
