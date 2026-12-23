"""A tiny vocabulary for the tests, so that nothing has to be downloaded."""

from functools import cache

from tokenizers import AddedToken, Tokenizer, decoders, models, normalizers, pre_tokenizers, processors, trainers

TEXT = """---
name: weather report
description: Reads the weather of a city and writes a short report.
---
# Weather report
Ask for the name of the city. Read the forecast and write three short sentences.
Tell the user where the numbers come from. Keep the report shorter than one page.
"""


@cache
def tokenizer() -> Tokenizer:
    tk = Tokenizer(models.BPE())
    tk.normalizer = normalizers.NFC()
    tk.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False, trim_offsets=True)
    tk.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=420,
        special_tokens=["[CLS]", "[SEP]", "[PAD]"],
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=False,
    )
    tk.train_from_iterator([TEXT] * 3, trainer)
    # Runs of blanks are one word in the real vocabularies too.
    tk.add_tokens([AddedToken(" " * n, normalized=True) for n in (4, 2)])
    cls, sep = tk.token_to_id("[CLS]"), tk.token_to_id("[SEP]")
    tk.post_processor = processors.TemplateProcessing(single="[CLS] $A [SEP]", special_tokens=[("[CLS]", cls), ("[SEP]", sep)])
    return tk
