import numpy as np

def cvar(x, alpha=0.95):
    """Conditional value at risk: mean of the worst (1-alpha) share of outcomes (costs, higher = worse)."""
    x = np.sort(np.asarray(x))
    k = max(1, int(np.ceil(round(len(x) * (1 - alpha), 9))))
    return float(x[-k:].mean())
