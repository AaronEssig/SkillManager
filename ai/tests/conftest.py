import torch

# The networks of the tests are so small that several threads would only wait for each other.
torch.set_num_threads(1)
