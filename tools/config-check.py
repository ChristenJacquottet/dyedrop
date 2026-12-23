"""Parse infrastructure configuration and require pinned workflow actions, without Docker."""

import re
import tomllib
from pathlib import Path

import yaml


class UniqueKeyLoader(yaml.SafeLoader):
    pass


def mapping(loader, node, deep=False):
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in result:
            raise ValueError(f"Duplicate YAML key: {key}")
        result[key] = loader.construct_object(value_node, deep=deep)
    return result


UniqueKeyLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, mapping)
for path in [*Path(".github").rglob("*.yml"), *Path("infra").glob("*.yml")]:
    text = path.read_text(encoding="utf-8")
    yaml.load(text, Loader=UniqueKeyLoader)
    if "workflows" in path.parts:
        for action in re.findall(r"uses:\s*(\S+)", text):
            assert re.fullmatch(r"[^@]+@[0-9a-f]{40}", action), (
                f"Unpinned action in {path}"
            )
with Path("infra/supabase/config.toml").open("rb") as source:
    tomllib.load(source)
print("Infrastructure YAML/TOML parse; workflow actions are pinned")
