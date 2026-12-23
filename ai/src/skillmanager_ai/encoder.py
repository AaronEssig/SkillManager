"""The network: a small ModernBERT encoder with one number per token at its end.

The published models Ettin, mmBERT and Granite are built this way. It is
written out here because the usual library needs far more memory and disk
space, and because graph.py has to describe exactly the same steps.
"""

from __future__ import annotations

import json
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import Tensor, nn

Turn = tuple[Tensor, Tensor]
"""Cosine and sine that tell the network where a token stands."""


class Attention(nn.Module):
    def __init__(self, width: int, heads: int):
        super().__init__()
        self.heads = heads
        self.Wqkv = nn.Linear(width, 3 * width, bias=False)
        self.Wo = nn.Linear(width, width, bias=False)

    def forward(self, x: Tensor, turn: Turn, seen: Tensor) -> Tensor:
        pieces, tokens, width = x.shape
        q, k, v = self.Wqkv(x).view(pieces, tokens, 3, self.heads, width // self.heads).permute(2, 0, 3, 1, 4)
        cos, sin = turn

        def turned(t: Tensor) -> Tensor:
            a, b = t.chunk(2, -1)
            return t * cos + torch.cat((-b, a), -1) * sin

        out = F.scaled_dot_product_attention(turned(q), turned(k), v, attn_mask=seen)
        return self.Wo(out.transpose(1, 2).reshape(pieces, tokens, width))


class Mlp(nn.Module):
    def __init__(self, width: int, inner: int):
        super().__init__()
        self.Wi = nn.Linear(width, 2 * inner, bias=False)
        self.Wo = nn.Linear(inner, width, bias=False)

    def forward(self, x: Tensor) -> Tensor:
        a, gate = self.Wi(x).chunk(2, -1)
        return self.Wo(F.gelu(a) * gate)


class Layer(nn.Module):
    def __init__(self, config: dict, first: bool):
        super().__init__()
        width, eps = config["hidden_size"], config["norm_eps"]
        self.attn_norm = nn.Identity() if first else nn.LayerNorm(width, eps, bias=False)
        self.attn = Attention(width, config["num_attention_heads"])
        self.mlp_norm = nn.LayerNorm(width, eps, bias=False)
        self.mlp = Mlp(width, config["intermediate_size"])

    def forward(self, x: Tensor, turn: Turn, seen: Tensor) -> Tensor:
        x = x + self.attn(self.attn_norm(x), turn, seen)
        return x + self.mlp(self.mlp_norm(x))


class Encoder(nn.Module):
    def __init__(self, config: dict):
        super().__init__()
        width, eps = config["hidden_size"], config["norm_eps"]
        self.config = config
        self.wide_every: int = config["global_attn_every_n_layers"]
        self.reach: int = config["local_attention"] // 2
        self.embeddings = nn.ModuleDict({"tok_embeddings": nn.Embedding(config["vocab_size"], width), "norm": nn.LayerNorm(width, eps, bias=False)})
        self.layers = nn.ModuleList(Layer(config, i == 0) for i in range(config["num_hidden_layers"]))
        self.final_norm = nn.LayerNorm(width, eps, bias=False)

    def turn(self, tokens: int, theta: str, like: Tensor) -> Turn:
        size = self.config["hidden_size"] // self.config["num_attention_heads"]
        position = torch.arange(tokens, device=like.device).float()[:, None]
        angle = position / float(self.config[theta]) ** (torch.arange(0, size, 2, device=like.device).float() / size)
        angle = torch.cat((angle, angle), -1)
        return angle.cos().to(like.dtype), angle.sin().to(like.dtype)

    def forward(self, ids: Tensor, mask: Tensor) -> Tensor:
        x = self.embeddings["norm"](self.embeddings["tok_embeddings"](ids))
        tokens = ids.shape[1]
        position = torch.arange(tokens, device=ids.device)
        wide = mask[:, None, None, :]
        near = wide & ((position[:, None] - position).abs() <= self.reach)[None, None]
        for_wide, for_near = self.turn(tokens, "global_rope_theta", x), self.turn(tokens, "local_rope_theta", x)
        for i, layer in enumerate(self.layers):
            x = layer(x, for_near, near) if i % self.wide_every else layer(x, for_wide, wide)
        return self.final_norm(x)


def load(folder: Path) -> Encoder:
    """Reads a published model."""
    encoder = Encoder(json.loads((folder / "config.json").read_text(encoding="utf-8")))
    weights = torch.load(folder / "pytorch_model.bin", weights_only=True, map_location="cpu", mmap=True)
    weights = {name.removeprefix("model."): value.float() for name, value in weights.items()}
    wanted = encoder.state_dict().keys()
    encoder.load_state_dict({name: value for name, value in weights.items() if name in wanted})
    return encoder


class Reader(nn.Module):
    """Gives every token a number: the higher, the more it looks like part of an attack."""

    def __init__(self, encoder: Encoder, strongest: int = 12, dropout: float = 0.1):
        super().__init__()
        self.encoder = encoder
        self.strongest = strongest
        self.dropout = nn.Dropout(dropout)
        self.out = nn.Linear(encoder.config["hidden_size"], 1)
        # Most of all weights are the table of words. Leaving it as it is saves half of the memory.
        encoder.embeddings["tok_embeddings"].weight.requires_grad_(False)

    def forward(self, ids: Tensor, mask: Tensor) -> tuple[Tensor, Tensor]:
        """The numbers of the tokens and of the pieces: the mean of their strongest tokens."""
        tokens = self.out(self.dropout(self.encoder(ids, mask))).squeeze(-1).float().masked_fill(~mask, -30.0)
        return tokens, tokens.topk(min(self.strongest, tokens.shape[1]), 1).values.mean(1)
