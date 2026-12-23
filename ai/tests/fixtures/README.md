Files that both test suites read, this one and the one of the app:

- `pieces.json`: small skills and the pieces that they are cut into. Both sides have to cut in the same way.
- `toy.skillmodel`: a tiny model with everything that a real one has, two networks and the weights of the words. It has learned to spot a made-up sign and the words of one subject in made-up stories.
- `toy.json`: what this model says about a few skills. Both sides have to come to the same result.

After a change on purpose, this command writes them again:

```bash
WRITE_FIXTURE=1 uv run pytest tests/test_fixture.py
```

Only for the tests here: `tiny/` holds a network with random weights and what the `transformers` library (`ModernBertModel`) computes with it. `encoder.py` has to compute the same.
