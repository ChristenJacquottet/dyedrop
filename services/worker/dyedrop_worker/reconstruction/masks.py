"""Four-connected binary morphology without a linked numerical/codec runtime."""

import numpy as np


def components(mask: np.ndarray) -> np.ndarray:
    labels = np.zeros(mask.shape, dtype=np.int32)
    parents = [0]

    def root(label):
        while parents[label] != label:
            parents[label] = parents[parents[label]]
            label = parents[label]
        return label

    previous: list[tuple[int, int, int]] = []
    for row, pixels in enumerate(mask):
        transitions = np.diff(np.r_[False, pixels, False].astype(np.int8))
        starts, ends = np.flatnonzero(transitions == 1), np.flatnonzero(transitions == -1)
        current = []
        cursor = 0
        for start, end in zip(starts, ends, strict=True):
            while cursor < len(previous) and previous[cursor][1] <= start:
                cursor += 1
            overlapping = []
            for left, right, label in previous[cursor:]:
                if left >= end:
                    break
                if right > start:
                    overlapping.append(root(label))
            if overlapping:
                label = overlapping[0]
                for other in overlapping[1:]:
                    parents[root(other)] = root(label)
            else:
                label = len(parents)
                parents.append(label)
            labels[row, start:end] = label
            current.append((int(start), int(end), label))
        previous = current
    mapping = np.array([root(label) for label in range(len(parents))], dtype=np.int32)
    return mapping[labels]


def clean_mask(mask: np.ndarray) -> np.ndarray:
    labels = components(mask)
    areas = np.bincount(labels.ravel())
    areas[0] = 0
    if areas.max() == 0:
        return np.zeros(mask.shape, dtype=bool)
    largest = labels == areas.argmax()
    background = components(~largest)
    exterior = np.unique(np.r_[background[0], background[-1], background[:, 0], background[:, -1]])
    filled = largest | ((background > 0) & ~np.isin(background, exterior))
    for _ in range(3):
        padded = np.pad(filled, 1)
        filled = (
            filled | padded[:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, :-2] | padded[1:-1, 2:]
        )
    return filled
