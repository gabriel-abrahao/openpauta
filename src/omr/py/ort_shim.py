"""Minimal `onnxruntime` replacement for Pyodide: forwards homr's calls to onnxruntime-web (JS).

Only the API surface homr uses is implemented: InferenceSession, io_binding, OrtValue.
JS calls are async; pyodide.ffi.run_sync (JSPI) waits for them synchronously.
"""
import os
import time

import numpy as np
from js import Object, omrBridge  # provided by the page / worker
from pyodide.ffi import run_sync, to_js

_DTYPES = {"float32": np.float32, "float16": np.float16, "int64": np.int64, "int32": np.int32, "bool": np.bool_}


def get_available_providers():
    return ["CPUExecutionProvider"]


def get_device():
    return "CPU"


class GraphOptimizationLevel:
    ORT_DISABLE_ALL = 0
    ORT_ENABLE_BASIC = 1
    ORT_ENABLE_EXTENDED = 2
    ORT_ENABLE_ALL = 99


class SessionOptions:
    """Accepts any option (RapidOCR sets threads, arena, logging); onnxruntime-web picks its own."""

    def __setattr__(self, name, value):
        object.__setattr__(self, name, value)


class _ModelMeta:
    def __init__(self, meta):
        self.custom_metadata_map = meta


def set_default_logger_severity(_level):
    pass


def preload_dlls(*_a, **_k):
    pass


class _Arg:
    def __init__(self, name):
        self.name = name


class _JsTensor:
    """A model output kept on the JS side; data is copied into Python only when read."""

    __slots__ = ("ref", "type", "dims", "_arr")

    def __init__(self, ref, type_, dims):
        self.ref, self.type, self.dims, self._arr = ref, type_, dims, None

    def numpy(self):
        if self._arr is None:
            t = omrBridge.get(self.ref)
            self._arr = np.frombuffer(t.data.to_bytes(), dtype=_DTYPES[self.type]).reshape(self.dims)
        return self._arr

    def __del__(self):
        try:
            omrBridge.release(self.ref)
        except Exception:
            pass


class OrtValue:
    def __init__(self, arr):
        self._js = arr if isinstance(arr, _JsTensor) else None
        self._arr = None if self._js else np.ascontiguousarray(arr)

    @staticmethod
    def ortvalue_from_numpy(arr, *_device):
        return OrtValue(arr)

    def numpy(self):
        return self._js.numpy() if self._js else self._arr


class IOBinding:
    def __init__(self):
        self.inputs = {}
        self.output_names = []
        self.outputs = []

    def bind_cpu_input(self, name, arr):
        self.inputs[name] = np.ascontiguousarray(arr)

    def bind_ortvalue_input(self, name, value):
        # JS-backed values (e.g. the decoder KV cache) are passed by reference, not copied.
        self.inputs[name] = value._js if value._js is not None else value.numpy()

    def bind_output(self, name, *_device):
        if name not in self.output_names:
            self.output_names.append(name)

    def get_outputs(self):
        return self.outputs

    def clear_binding_inputs(self):
        self.inputs = {}

    def clear_binding_outputs(self):
        self.output_names = []


class InferenceSession:
    def __init__(self, path, *_args, **_kwargs):
        self.key = os.path.basename(str(path))
        meta = run_sync(omrBridge.load(self.key)).to_py()
        self._inputs = [_Arg(n) for n in meta["inputs"]]
        self._outputs = [_Arg(n) for n in meta["outputs"]]
        self._meta = dict(meta.get("meta") or {})

    def get_modelmeta(self):
        return _ModelMeta(self._meta)

    def get_inputs(self):
        return self._inputs

    def get_outputs(self):
        return self._outputs

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def io_binding(self):
        return IOBinding()

    def _run(self, feeds, output_names, lazy):
        t0 = time.perf_counter()
        js_feeds = {}
        for name, arr in feeds.items():
            if isinstance(arr, _JsTensor):
                js_feeds[name] = {"ref": arr.ref}
            else:
                js_feeds[name] = {"type": str(arr.dtype), "dims": list(arr.shape), "data": arr.tobytes()}
        js_feeds = to_js(js_feeds, dict_converter=Object.fromEntries)
        names = to_js(output_names)
        t1 = time.perf_counter()
        res = run_sync(omrBridge.run(self.key, js_feeds, names, lazy)).as_object_map()
        t2 = time.perf_counter()
        out = []
        for name in output_names:
            t = res[name]
            dims = tuple(t.dims.to_py())
            if lazy:
                out.append(_JsTensor(t.ref, t.type, dims))
            else:
                out.append(np.frombuffer(t.data.to_bytes(), dtype=_DTYPES[t.type]).reshape(dims))
        omrBridge.pyTime(self.key, (t1 - t0 + time.perf_counter() - t2) * 1000)
        return out

    def run_with_iobinding(self, binding=None, iobinding=None, *_a, **_k):
        b = binding or iobinding
        names = b.output_names or [o.name for o in self._outputs]
        b.outputs = [OrtValue(a) for a in self._run(b.inputs, names, omrBridge.lazy())]

    def run(self, output_names, feeds, *_a, **_k):
        return self._run(feeds, output_names or [o.name for o in self._outputs], False)
