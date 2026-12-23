"""Writes the trained network as an ONNX graph, which the app can run on every system."""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from torch import Tensor

from .encoder import Reader

HIDDEN = np.float32(-1e9)
"""Added to the attention of tokens that must not be seen."""


class _Graph:
    def __init__(self) -> None:
        self.nodes: list[onnx.NodeProto] = []
        self.values: dict[str, onnx.TensorProto] = {}

    def value(self, name: str, data: object) -> str:
        if name not in self.values:
            array = data.detach().float().numpy() if isinstance(data, Tensor) else np.asarray(data)
            self.values[name] = numpy_helper.from_array(np.ascontiguousarray(array).reshape(array.shape), name)
        return name

    def numbers(self, *values: int) -> str:
        return self.value("n_" + "_".join(map(str, values)), np.array(values, np.int64))

    def split(self, kind: str, *inputs: str, parts: int, **attributes: object) -> Sequence[str]:
        name = f"{kind}_{len(self.nodes)}"
        outputs = [f"{name}_{i}" for i in range(parts)]
        self.nodes.append(helper.make_node(kind, inputs, outputs, name=name, **attributes))
        return outputs

    def add(self, kind: str, *inputs: str, **attributes: object) -> str:
        return self.split(kind, *inputs, parts=1, **attributes)[0]


def write(networks: Sequence[Reader], longest: int) -> bytes:
    """The graph takes `input_ids` and `attention_mask` and gives `logits`, one number per token: the mean of the answers of all
    networks. They were all made from the same one, so they share the table of words and everything that depends on positions."""
    encoder = networks[0].encoder
    config = encoder.config
    width, heads = config["hidden_size"], config["num_attention_heads"]
    size = width // heads
    g = _Graph()

    def norm(x: str, module, name: str) -> str:
        return g.add("LayerNormalization", x, g.value(name, module.weight), axis=-1, epsilon=float(config["norm_eps"]))

    def times(x: str, module, name: str) -> str:
        return g.add("MatMul", x, g.value(name, module.weight.T))

    # Everything that depends on positions is computed once for the longest piece and cut to size.
    tokens = g.add("Slice", g.add("Shape", "input_ids"), g.numbers(1), g.numbers(2))

    def cut(table: str, axis: int = 0) -> str:
        return g.add("Slice", table, g.numbers(0), tokens, g.numbers(axis))

    position = np.arange(longest)
    turns: dict[float, tuple[str, str]] = {}
    for theta in {float(config["global_rope_theta"]), float(config["local_rope_theta"])}:
        angle = position[:, None] / theta ** (np.arange(0, size, 2) / size)
        angle = np.concatenate([angle, angle], 1).astype(np.float32)
        turns[theta] = cut(g.value(f"cos_{theta:.0f}", np.cos(angle))), cut(g.value(f"sin_{theta:.0f}", np.sin(angle)))
    missing = g.add("Sub", g.value("one", np.float32(1)), g.add("Cast", g.add("Unsqueeze", "attention_mask", g.numbers(1, 2)), to=TensorProto.FLOAT))
    wide = g.add("Mul", missing, g.value("hidden", HIDDEN))
    far = np.where(np.abs(position[:, None] - position) <= encoder.reach, np.float32(0), HIDDEN)
    near = g.add("Add", wide, cut(cut(g.value("far", far)), 1))

    words = g.add("Gather", g.value("words", encoder.embeddings["tok_embeddings"].weight), "input_ids")

    def answers(reader: Reader, name: str) -> str:
        x = norm(words, reader.encoder.embeddings["norm"], f"{name}_words_norm")
        for i, layer in enumerate(reader.encoder.layers):
            is_wide = i % encoder.wide_every == 0
            cos, sin = turns[float(config["global_rope_theta" if is_wide else "local_rope_theta"])]

            def turned(t: str) -> str:
                a, b = g.split("Split", t, parts=2, axis=-1, num_outputs=2)
                return g.add("Add", g.add("Mul", t, cos), g.add("Mul", g.add("Concat", g.add("Neg", b), a, axis=-1), sin))

            qkv = times(norm(x, layer.attn_norm, f"{name}_{i}_attention_norm") if i else x, layer.attn.Wqkv, f"{name}_{i}_qkv")
            qkv = g.add("Transpose", g.add("Reshape", qkv, g.numbers(0, 0, 3, heads, size)), perm=[2, 0, 3, 1, 4])
            q, k, v = (g.add("Squeeze", t, g.numbers(0)) for t in g.split("Split", qkv, parts=3, axis=0, num_outputs=3))
            fit = g.add("MatMul", turned(q), g.add("Transpose", turned(k), perm=[0, 1, 3, 2]))
            fit = g.add("Add", g.add("Mul", fit, g.value("scale", np.float32(size**-0.5))), wide if is_wide else near)
            out = g.add("Transpose", g.add("MatMul", g.add("Softmax", fit, axis=-1), v), perm=[0, 2, 1, 3])
            x = g.add("Add", x, times(g.add("Reshape", out, g.numbers(0, 0, width)), layer.attn.Wo, f"{name}_{i}_attention_out"))
            wider = times(norm(x, layer.mlp_norm, f"{name}_{i}_mlp_norm"), layer.mlp.Wi, f"{name}_{i}_mlp_in")
            a, gate = g.split("Split", wider, parts=2, axis=-1, num_outputs=2)
            x = g.add("Add", x, times(g.add("Mul", g.add("Gelu", a), gate), layer.mlp.Wo, f"{name}_{i}_mlp_out"))
        x = times(norm(x, reader.encoder.final_norm, f"{name}_final_norm"), reader.out, f"{name}_result")
        return g.add("Add", x, g.value(f"{name}_result_bias", reader.out.bias))

    mean = g.add("Mean", *(answers(reader, f"network_{n}") for n, reader in enumerate(networks)))
    g.nodes.append(helper.make_node("Squeeze", [mean, g.numbers(-1)], ["logits"], name="logits"))

    inputs = [helper.make_tensor_value_info(name, TensorProto.INT64, ["pieces", "tokens"]) for name in ("input_ids", "attention_mask")]
    outputs = [helper.make_tensor_value_info("logits", TensorProto.FLOAT, ["pieces", "tokens"])]
    model = helper.make_model(helper.make_graph(g.nodes, "skills", inputs, outputs, list(g.values.values())), opset_imports=[helper.make_opsetid("", 20)], producer_name="skillmanager-ai")
    model.ir_version = 9
    onnx.checker.check_model(model)
    return model.SerializeToString()


def shrink(graph: bytes) -> bytes:
    """The same graph with weights of one byte instead of four.

    Only the file gets smaller. The first steps of the graph turn the weights back, and everything is computed as
    precisely as before. Computing with bytes would be faster, but a few numbers in this kind of network are far larger
    than all others. Rounding all of them to the same 256 steps changes the answers a lot.
    """
    model = onnx.load_from_string(graph)
    weights = {value.name: value for value in model.graph.initializer}
    back = []
    for node in list(model.graph.node):
        side = {"MatMul": 1, "Gather": 0}.get(node.op_type)
        if side is None or node.input[side] not in weights:
            continue
        name = node.input[side]
        value = weights.pop(name)
        whole = numpy_helper.to_array(value)
        if whole.size < 512:
            continue
        # Every output of a layer and every word has a scale of its own.
        scale = np.abs(whole).max(1 - side, keepdims=True) / np.float32(127)
        scale[scale == 0] = 1
        model.graph.initializer.remove(value)
        model.graph.initializer.append(numpy_helper.from_array(np.round(whole / scale).astype(np.int8), f"{name}_bytes"))
        model.graph.initializer.append(numpy_helper.from_array(scale, f"{name}_scale"))
        back.append(helper.make_node("Cast", [f"{name}_bytes"], [f"{name}_whole"], to=TensorProto.FLOAT))
        back.append(helper.make_node("Mul", [f"{name}_whole", f"{name}_scale"], [name]))
    nodes = [*back, *model.graph.node]
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    return model.SerializeToString()
