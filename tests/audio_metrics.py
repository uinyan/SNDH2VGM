"""20 s, 44.1 kHz, left channel. Align by native recording marker, not waveform fit."""
import json
import sys

import numpy as np
from scipy.io import wavfile

rate = 44100
hop = 441   # 10 ms
width = 4096
native = np.fromfile(sys.argv[1], dtype="<i2").reshape(-1, 2)[:, 0].astype(float)
hz, stereo = wavfile.read(sys.argv[2])
assert hz == rate and stereo.dtype == np.int16 and stereo.shape == (len(native), 2)
vgm = stereo[:, 0].astype(float)


def rms(x):
    return np.sqrt(np.mean((x - x.mean()) ** 2))


def dominant(x, sample_rate, low, high):
    amps = np.abs(np.fft.rfft((x - x.mean()) * np.hanning(len(x))))
    lo = int(np.ceil(low * len(x) / sample_rate))
    hi = int(high * len(x) / sample_rate)
    return (lo + np.argmax(amps[lo:hi+1])) * sample_rate / len(x)


def spectra(x):
    frames = np.lib.stride_tricks.sliding_window_view(x, width)[::hop]
    power = abs(np.fft.rfft((frames - frames.mean(axis=1, keepdims=True)) * np.hanning(width)))**2
    freqs = np.fft.rfftfreq(width, 1/rate)
    edges = 65 * 2**((np.arange(86)-0.5)/12)
    bands = np.stack([np.sqrt(power[:, (lo <= freqs) & (freqs < hi)].sum(axis=1))
                      for lo, hi in zip(edges[:-1], edges[1:])], axis=1)
    return bands / np.maximum(1e-15, np.linalg.norm(bands, axis=1, keepdims=True))


def level_contour(x, size):
    blocks = x[:len(x)//size*size].reshape(-1, size)
    return blocks.std(axis=1)


def measure():
    stats = {"nativeRMS": rms(native[rate:]), "vgmRMS": rms(vgm[rate:]),
             "vgmPeakToPeak": int(np.ptp(vgm))}
    if stats["vgmRMS"] == 0 or stats["nativeRMS"] == 0:
        return stats
    a, b = spectra(native), spectra(vgm)

    def best_lag(first, last):
        scores = [np.mean(np.sum(a[first:last] * b[first+k:last+k], axis=1)) for k in range(31)]
        return int(np.argmax(scores))

    lag = round(float(sys.argv[3]) * rate)
    assert abs(lag) < rate
    k = round(lag/hop)
    x, y = native[5*rate:19*rate], vgm[5*rate+lag:19*rate+lag]
    env_a, env_b = level_contour(x, hop), level_contour(y, hop)
    stats.update(lagMs=lag*1000/rate, earlyLagMs=best_lag(50,450)*10, lateLagMs=best_lag(1500,1900)*10,
                 waveR=float(np.corrcoef(x,y)[0,1]), rmsR=float(np.corrcoef(env_a,env_b)[0,1]),
                 spectralCos=float(np.mean(np.sum(a[500:1900]*b[500+k:1900+k],axis=1))),
                 peaksHz=[dominant(v,rate,100,4000) for v in (x,y)],
                 modulationHz=[dominant(level_contour(v,110),rate/110,4,90) for v in (x,y)])
    return stats


print(json.dumps(measure(), allow_nan=False))
