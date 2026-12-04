# Makes word-table.onnx: a tiny model built like the precise one around its word table
# (int8 rows, a scale per row picked by the word numbers, a constant shared with the rest of the model).
import numpy as np, onnx
from onnx import helper as h, TensorProto as T, numpy_helper as nh
rng = np.random.default_rng(1)
V, D = 50, 8
table = rng.integers(-127, 127, (V, D), dtype=np.int8)
scale = rng.random(V).astype(np.float32) * 0.05 + 0.001
W = rng.standard_normal((D, D)).astype(np.float32)
nodes = [
    h.make_node("Constant", [], ["axes2"], value=nh.from_array(np.array([2], dtype=np.int64))),
    h.make_node("Gather", ["emb.weight", "input_ids"], ["g_q"]),
    h.make_node("Cast", ["g_q"], ["g_f"], to=T.FLOAT),
    h.make_node("Gather", ["emb.scale", "input_ids"], ["s_g"]),
    h.make_node("Unsqueeze", ["s_g", "axes2"], ["s_u"]),
    h.make_node("Mul", ["g_f", "s_u"], ["embeds"]),
    h.make_node("LayerNormalization", ["embeds", "ln_w"], ["ln"], axis=-1),
    h.make_node("Cast", ["attention_mask"], ["m_f"], to=T.FLOAT),
    h.make_node("Unsqueeze", ["m_f", "axes2"], ["m_u"]),
    h.make_node("Mul", ["ln", "m_u"], ["ln_m"]),
    h.make_node("MatMul", ["ln_m", "W"], ["last_hidden_state"]),
]
g = h.make_graph(nodes, "t",
    [h.make_tensor_value_info("input_ids", T.INT64, ["b", "n"]), h.make_tensor_value_info("attention_mask", T.INT64, ["b", "n"])],
    [h.make_tensor_value_info("last_hidden_state", T.FLOAT, ["b", "n", D])],
    [nh.from_array(table, "emb.weight"), nh.from_array(scale, "emb.scale"), nh.from_array(np.ones(D, dtype=np.float32), "ln_w"), nh.from_array(W, "W")])
m = h.make_model(g, opset_imports=[h.make_opsetid("", 18)])
m.ir_version = 9
onnx.checker.check_model(m)
onnx.save(m, "word-table.onnx")
