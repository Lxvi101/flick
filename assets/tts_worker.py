# flick TTS worker: Kyutai Pocket TTS behind a JSON-lines protocol.
# stdin:  {"text": "...", "voice": "alba", "out": "C:/.../x.wav"}
# stdout: {"ok": true, "dur": 3.12}  |  {"ok": false, "error": "..."}
# The first stdout line is {"ready": true, "sr": 24000} once the model is loaded.
import json
import os
import sys
import wave

proto = sys.stdout
sys.stdout = sys.stderr  # keep library logging off the protocol channel


def send(obj):
    proto.write(json.dumps(obj) + "\n")
    proto.flush()


try:
    import logging

    logging.disable(logging.WARNING)
    import torch

    threads = int(os.environ.get("FLICK_TTS_THREADS", "0") or 0)
    if threads > 0:
        torch.set_num_threads(threads)
    from pocket_tts import TTSModel

    lang = os.environ.get("FLICK_TTS_LANGUAGE") or None
    model = TTSModel.load_model(language=lang)
    sr = int(model.sample_rate)
except Exception as e:  # noqa: BLE001
    send({"ready": False, "error": f"{type(e).__name__}: {e}"})
    sys.exit(1)

send({"ready": True, "sr": sr})
states = {}
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
        voice = req.get("voice") or "alba"
        if voice not in states:
            states[voice] = model.get_state_for_audio_prompt(voice)
        audio = model.generate_audio(states[voice], req["text"])
        a = audio.reshape(-1).clamp(-1.0, 1.0)
        pcm = (a * 32767.0).round().to(torch.int16).numpy().astype("<i2")
        out = req["out"]
        tmp = out + ".tmp"
        with wave.open(tmp, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(pcm.tobytes())
        os.replace(tmp, out)
        send({"ok": True, "dur": len(pcm) / sr})
    except Exception as e:  # noqa: BLE001
        send({"ok": False, "error": f"{type(e).__name__}: {e}"})
