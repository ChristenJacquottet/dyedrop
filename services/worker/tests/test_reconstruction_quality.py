import numpy as np
import pytest

from dyedrop_worker.errors import StageError
from dyedrop_worker.reconstruction.quality import quality_core, require_reconstruction_quality


def test_quality_interior_excludes_dilated_background_without_hiding_missing_product():
    product = np.zeros((100, 100), dtype=bool)
    product[20:80, 20:80] = True
    dilated = np.zeros_like(product)
    dilated[17:83, 17:83] = True
    core, radius = quality_core(dilated)
    assert radius == 8 and core.any() and not (core & ~product).any()
    target = np.full((100, 100, 3), 0.7)
    prediction = target * product[..., None]
    whole_error = np.square(prediction[dilated] - target[dilated]).mean()
    assert -10 * np.log10(whole_error) < 20
    assert np.square(prediction[core] - target[core]).mean() == 0
    require_reconstruction_quality({"quality_psnr": 30})
    # A missing/transparent product still scores all interior pixels, not only alpha hits.
    missing_score = -10 * np.log10(np.square(target[core]).mean())
    with pytest.raises(StageError, match="E_TRAIN_DIVERGED"):
        require_reconstruction_quality({"quality_psnr": missing_score})


def test_quality_rejects_unmeasurable_interior_and_nonfinite_scores():
    thin = np.zeros((100, 100), dtype=bool)
    thin[48:52, 10:90] = True
    with pytest.raises(StageError, match="E_MASK_FAILED"):
        quality_core(thin)
    for value in [float("nan"), float("inf"), 19.9]:
        with pytest.raises(StageError, match="E_TRAIN_DIVERGED"):
            require_reconstruction_quality({"quality_psnr": value})
