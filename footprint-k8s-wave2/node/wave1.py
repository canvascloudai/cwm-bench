"""Load the unchanged k8s-footprint-wave1 modules that wave 2 reuses."""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REPO = os.path.dirname(ROOT)
WAVE1 = os.path.join(REPO, "footprint-k8s-wave1")


def load(name, path):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def wave1(filename):
    return load("wave1_" + filename.replace("-", "_").replace(".", "_"), os.path.join(WAVE1, "node", filename))


def spec():
    with open(os.path.join(ROOT, "images.json")) as handle:
        return json.load(handle)


def namespace(key):
    return f"cwm-fp-{key}"


def stages(doc=None):
    doc = doc or spec()
    out = ["bare-os", "stock-k3s"]
    for image in doc["images"]:
        out += [f"{image['key']}-idle", f"{image['key']}-loaded"]
    return out
