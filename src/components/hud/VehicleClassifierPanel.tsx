import { useCallback, useEffect, useRef, useState } from 'react';
import { CarFront, Cpu, Database, ImageUp, Loader2, Sparkles } from 'lucide-react';
import sampleManifest from '../../ml/sampleManifest.json';
import {
  classifyVehicleImageSource,
  getVehicleModelsBundle,
  type VehicleClassificationResult,
  type VehicleModelsBundle,
} from '../../ml/vehicleClassifier';

interface ValidationSample {
  id: string;
  path: string;
  trueLabel: string;
  dataset: string;
}

const HF_SAMPLES = sampleManifest as ValidationSample[];

function withBaseUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;
}

export function VehicleClassifierPanel() {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [bundleMeta, setBundleMeta] = useState<VehicleModelsBundle | null>(null);
  const [selectedUrl, setSelectedUrl] = useState<string>(() => {
    const raw = HF_SAMPLES[1]?.path ?? HF_SAMPLES[0]?.path ?? '';
    return raw ? withBaseUrl(raw) : '';
  });
  const [selectedTitle, setSelectedTitle] = useState<string>(
    HF_SAMPLES[1]?.trueLabel ?? HF_SAMPLES[0]?.trueLabel ?? 'Vehicle Sample'
  );
  const [selectedDataset, setSelectedDataset] = useState<string>(
    HF_SAMPLES[1]?.dataset ?? HF_SAMPLES[0]?.dataset ?? 'tanganke/stanford_cars'
  );
  const [isCustomUpload, setIsCustomUpload] = useState(false);

  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<VehicleClassificationResult | null>(null);

  useEffect(() => {
    void getVehicleModelsBundle()
      .then(setBundleMeta)
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load model metadata');
      });

    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  const runClassification = useCallback(async () => {
    const img = imgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const pred = await classifyVehicleImageSource(img);
      setResult(pred);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ONNX inference failed');
    } finally {
      setRunning(false);
    }
  }, []);

  const handleSelectSample = (s: ValidationSample) => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setIsCustomUpload(false);
    setSelectedUrl(withBaseUrl(s.path));
    setSelectedTitle(s.trueLabel);
    setSelectedDataset(s.dataset);
    setResult(null);
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setIsCustomUpload(true);
    setSelectedUrl(url);
    setSelectedTitle(file.name);
    setSelectedDataset('USER_UPLOAD');
    setResult(null);
  };

  return (
    <div className="space-y-3">
      {/* Header & Model Provenance */}
      <div className="p-2.5 rounded-[2px] border border-[#18212C] bg-[#06090D] space-y-1.5">
        <div className="flex items-center justify-between font-mono-tac text-[10px]">
          <span className="flex items-center gap-1.5 text-[#D8E2EC] font-medium">
            <CarFront className="w-3.5 h-3.5 text-[#00D084]" />
            <span>VEHICLE TYPE &amp; MODEL PREDICTOR</span>
          </span>
          <span className="text-[9px] text-[#38BDF8]">ONNX + MLP</span>
        </div>

        <div className="text-[10px] text-[#8FA1B5] leading-relaxed">
          Dual neural heads trained on real images from Hugging Face (`tanganke/stanford_cars` +
          `aryadytm/vehicle-classification`) via quantized MobileNetV2 embeddings.
        </div>

        {bundleMeta && (
          <div className="grid grid-cols-2 gap-1.5 pt-1 font-mono-tac text-[9px]">
            <div className="p-1.5 rounded-[2px] border border-[#18212C] bg-[#090D12]">
              <div className="text-[#64768A] truncate">TYPE HEAD (7 CLS)</div>
              <div className="text-[#00D084] mt-0.5">
                VAL {(bundleMeta.vehicleTypeModel.metrics.valAccuracy * 100).toFixed(1)}% · TOP3{' '}
                {(bundleMeta.vehicleTypeModel.metrics.valTop3Accuracy * 100).toFixed(1)}%
              </div>
              <div className="text-[8px] text-[#64768A]">
                {bundleMeta.vehicleTypeModel.metrics.trainImages} TR /{' '}
                {bundleMeta.vehicleTypeModel.metrics.valImages} VA IMGS
              </div>
            </div>

            <div className="p-1.5 rounded-[2px] border border-[#18212C] bg-[#090D12]">
              <div className="text-[#64768A] truncate">MODEL HEAD (12 CLS)</div>
              <div className="text-[#38BDF8] mt-0.5">
                VAL {(bundleMeta.vehicleMakeModel.metrics.valAccuracy * 100).toFixed(1)}% · TOP3{' '}
                {(bundleMeta.vehicleMakeModel.metrics.valTop3Accuracy * 100).toFixed(1)}%
              </div>
              <div className="text-[8px] text-[#64768A]">
                {bundleMeta.vehicleMakeModel.metrics.trainImages} TR /{' '}
                {bundleMeta.vehicleMakeModel.metrics.valImages} VA IMGS
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Upload / Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFile(e.dataTransfer.files?.[0]);
        }}
        className="p-2 rounded-[2px] border border-dashed border-[#2C3E52] bg-[#06090D] hover:border-[#00D084]/60 transition-colors flex items-center justify-between gap-2"
      >
        <div className="min-w-0">
          <div className="font-mono-tac text-[9px] text-[#D8E2EC]">ANALYZE ANY VEHICLE PHOTO</div>
          <div className="text-[9px] text-[#64768A] truncate">
            Drop JPG/PNG/WebP or browse local image
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => handleFile(e.target.files?.[0])}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="px-2 py-1 rounded-[2px] border border-[#2C3E52] bg-[#090D12] hover:border-[#00D084] font-mono-tac text-[9px] text-[#D8E2EC] flex items-center gap-1 shrink-0"
        >
          <ImageUp className="w-3 h-3 text-[#00D084]" />
          <span>UPLOAD</span>
        </button>
      </div>

      {/* Active Target Frame + Live Inference */}
      {selectedUrl && (
        <div className="rounded-[2px] border border-[#18212C] bg-[#06090D] overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-[#18212C] bg-[#090D12] flex items-center justify-between gap-2 font-mono-tac text-[9px]">
            <span className="truncate text-[#D8E2EC]">
              {isCustomUpload ? `UPLOAD: ${selectedTitle}` : `HF TRUTH: ${selectedTitle}`}
            </span>
            <span className="text-[#64768A] shrink-0">{selectedDataset}</span>
          </div>

          <div className="relative h-44 bg-[#020408] flex items-center justify-center overflow-hidden">
            <img
              ref={imgRef}
              src={selectedUrl}
              alt={selectedTitle}
              onLoad={() => {
                void runClassification();
              }}
              className="w-full h-full object-contain"
            />
            {running && (
              <div className="absolute inset-0 bg-[#06090D]/75 flex items-center justify-center gap-1.5 font-mono-tac text-[10px] text-[#00D084]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>RUNNING MOBILENETV2 ONNX...</span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="px-2.5 py-2 border-t border-[#18212C] font-mono-tac text-[9px] text-[#E5484D]">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="p-2.5 border-t border-[#18212C] space-y-2.5">
              <div className="flex items-center justify-between font-mono-tac text-[9px] text-[#64768A]">
                <span className="flex items-center gap-1 text-[#38BDF8]">
                  <Cpu className="w-3 h-3" />
                  <span>WASM INFERENCE</span>
                </span>
                <span>{result.inferenceMs} ms</span>
              </div>

              {/* Vehicle Type Prediction */}
              <div className="p-2 rounded-[2px] border border-[#18212C] bg-[#090D12] space-y-1.5">
                <div className="flex items-center justify-between font-mono-tac text-[10px]">
                  <span className="text-[#64768A] text-[9px]">PREDICTED TYPE</span>
                  <span className="text-[#00D084] font-semibold">
                    {result.vehicleType.predictedLabel} (
                    {Math.round(result.vehicleType.confidence * 100)}%)
                  </span>
                </div>
                <div className="space-y-1">
                  {result.top3Types.map((item) => (
                    <div key={item.label} className="space-y-0.5">
                      <div className="flex justify-between font-mono-tac text-[8px] text-[#8FA1B5]">
                        <span>{item.label}</span>
                        <span>{(item.prob * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-1 bg-[#121923] rounded-[1px] overflow-hidden">
                        <div
                          className="h-full bg-[#00D084]"
                          style={{ width: `${Math.max(2, item.prob * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Vehicle Make / Model Prediction */}
              <div className="p-2 rounded-[2px] border border-[#18212C] bg-[#090D12] space-y-1.5">
                <div className="flex items-center justify-between font-mono-tac text-[10px]">
                  <span className="text-[#64768A] text-[9px]">PREDICTED MAKE / MODEL</span>
                  <span className="text-[#38BDF8] font-semibold truncate max-w-[175px]">
                    {result.vehicleMakeModel.predictedLabel} (
                    {Math.round(result.vehicleMakeModel.confidence * 100)}%)
                  </span>
                </div>
                <div className="space-y-1">
                  {result.top3Models.map((item) => (
                    <div key={item.label} className="space-y-0.5">
                      <div className="flex justify-between font-mono-tac text-[8px] text-[#8FA1B5]">
                        <span className="truncate">{item.label}</span>
                        <span>{(item.prob * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-1 bg-[#121923] rounded-[1px] overflow-hidden">
                        <div
                          className="h-full bg-[#38BDF8]"
                          style={{ width: `${Math.max(2, item.prob * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  void runClassification();
                }}
                disabled={running}
                className="w-full py-1 rounded-[2px] border border-[#2C3E52] bg-[#090D12] hover:border-[#00D084] font-mono-tac text-[9px] text-[#D8E2EC] flex items-center justify-center gap-1"
              >
                <Sparkles className="w-2.5 h-2.5 text-[#00D084]" />
                <span>RE-RUN CLASSIFICATION</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unseen Held-Out Hugging Face Validation Test Grid */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between font-mono-tac text-[9px] text-[#64768A]">
          <span className="flex items-center gap-1">
            <Database className="w-3 h-3 text-[#E59F28]" />
            <span>HELD-OUT HF VALIDATION SAMPLES</span>
          </span>
          <span>UNSEEN TEST SET</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {HF_SAMPLES.map((sample) => {
            const sampleSrc = withBaseUrl(sample.path);
            const active = !isCustomUpload && selectedUrl === sampleSrc;
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => handleSelectSample(sample)}
                className={`text-left rounded-[2px] border overflow-hidden transition-colors ${
                  active
                    ? 'border-[#00D084] bg-white/[0.04]'
                    : 'border-[#18212C] bg-[#06090D] hover:border-[#2C3E52]'
                }`}
              >
                <div className="h-16 bg-[#020408] overflow-hidden">
                  <img
                    src={sampleSrc}
                    alt={sample.trueLabel}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-1 font-mono-tac text-[8px] text-[#D8E2EC] truncate">
                  {sample.trueLabel}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
