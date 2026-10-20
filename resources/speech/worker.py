"""One offline transcription per process. Audio stays in memory; never log it."""
import io
import json
import os
import sys

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"

def main():
    from faster_whisper import WhisperModel
    data = sys.stdin.buffer.read(2_000_001)
    if not 44 < len(data) <= 2_000_000:
        raise ValueError("Invalid audio")
    import av
    import numpy as np
    webm = data.startswith(bytes.fromhex("1a45dfa3"))
    wav = data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    if not (webm or wav):
        raise ValueError("Invalid container")
    # Bound decoded samples while streaming, not after allocating an entire malicious container.
    chunks = []
    samples = 0
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with av.open(io.BytesIO(data), format="webm" if webm else "wav") as container:
        for frame in container.decode(audio=0):
            for converted in resampler.resample(frame):
                samples += converted.samples
                if samples > 16000 * 31:
                    raise ValueError("Audio too long")
                chunks.append(converted.to_ndarray().reshape(-1))
        for converted in resampler.resample(None):
            samples += converted.samples
            if samples > 16000 * 31:
                raise ValueError("Audio too long")
            chunks.append(converted.to_ndarray().reshape(-1))
    if not samples:
        raise ValueError("Empty audio")
    audio = np.concatenate(chunks).astype(np.float32) / 32768.0
    model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    segments, _ = model.transcribe(audio, language="zh", beam_size=3, vad_filter=True, condition_on_previous_text=False)
    text = "".join(segment.text for segment in segments).strip()
    if len(text) > 2000:
        raise ValueError("Text too long")
    print(json.dumps({"text": text}, ensure_ascii=True), flush=True)

if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"error":"local_transcription_failed"}', flush=True)
        sys.exit(1)
