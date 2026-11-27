"""Weight-only int8 for homr's segnet/encoder: int8 weights + DequantizeLinear (per output channel).
ORT constant-folds the DequantizeLinear at load, so compute stays fp32 (same speed/accuracy), download ~4x smaller.
Usage: python weight_only_int8.py IN.onnx OUT.onnx   (do NOT apply to the decoder: it is already int8)"""
import sys, numpy as np, onnx
from onnx import numpy_helper, helper, TensorProto
src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
# Per-channel DequantizeLinear (axis) needs opset >= 13; older models (e.g. RapidOCR's, opset 11) are upgraded first.
if next((o.version for o in m.opset_import if o.domain in ("", "ai.onnx")), 13) < 13:
    from onnx import version_converter
    m = version_converter.convert_version(m, 13)
g = m.graph
inits = {i.name: i for i in g.initializer}
targets = {n.input[1]: n.op_type for n in g.node if n.op_type in ("Conv", "MatMul", "Gemm", "ConvTranspose") and len(n.input) > 1 and n.input[1] in inits}
new = []
for name, op in targets.items():
    t = inits[name]
    if t.data_type != TensorProto.FLOAT: continue
    w = numpy_helper.to_array(t)
    if w.size < 1024 or w.ndim < 2: continue
    axis = 1 if op == "MatMul" else 0
    amax = np.abs(w).max(axis=tuple(i for i in range(w.ndim) if i != axis))
    scale = (np.maximum(amax, 1e-12) / 127.0).astype(np.float32)
    shp = [1] * w.ndim; shp[axis] = -1
    q = np.clip(np.round(w / scale.reshape(shp)), -127, 127).astype(np.int8)
    g.initializer.remove(t)
    g.initializer.extend([numpy_helper.from_array(q, name + "_q"), numpy_helper.from_array(scale, name + "_s")])
    new.append(helper.make_node("DequantizeLinear", [name + "_q", name + "_s"], [name], name=name + "_dq", axis=axis))
nodes = list(g.node); del g.node[:]; g.node.extend(new + nodes)
onnx.save(m, dst)
