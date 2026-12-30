#!/usr/bin/env python3
"""cwm-bench k8s-footprint-litellm-refresh node stage controller. Standard library only.

Runs the unchanged k8s-footprint-wave1 stage controller
(footprint-k8s-wave1/node/footprint-controller.py, loaded by path) with one
difference: the LiteLLM image is an input instead of the wave 1 constant.
The wave 1 controller file is not modified.

Inputs (all required):
  --litellm-version       stable LiteLLM tag, e.g. v1.116.0
  --litellm-index-digest  sha256:<64 hex> index digest of that tag
  --litellm-amd64-digest  sha256:<64 hex> linux/amd64 manifest digest of that tag

Before any stage runs, the controller validates the inputs, checks that the
wave 1 LiteLLM manifest template still pins the wave 1 image exactly once,
and writes litellm.template.rendered.yaml: the wave 1 template with only that
image reference replaced by
docker.io/litellm/litellm:<version>@<index digest>. The wave 1 deploy step
then renders and applies that file, and its digest pin check accepts the pod
image id only when it contains the input index digest or the input amd64
digest. stages.json records the inputs under "litellmRefresh" and the
template hashes. Every other argument (--out, --driver-ip, --settle,
--window, --warmup, --load-wait, --fast) is the wave 1 argument unchanged.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import re
import sys
import traceback

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
WAVE1_CONTROLLER = os.path.join(REPO, "footprint-k8s-wave1", "node", "footprint-controller.py")
WAVE1_TEMPLATE = os.path.join(REPO, "footprint-k8s-wave1", "manifests", "litellm.yaml.tftpl")
REPOSITORY = "docker.io/litellm/litellm"

# Stable LiteLLM release tags on Docker Hub litellm/litellm:
#   v1.116.0 (current scheme), 1.116.0 (same release without the v),
#   and the older vX.Y.Z-stable, vX.Y.Z-stable.N and vX.Y.Z-stable.patch.N tags.
# Pre-releases (-rc.N, -dev.N, nightly) and the main-* aliases are refused.
STABLE_TAG_RE = re.compile(r"^v?\d+\.\d+\.\d+(?:-stable(?:\.\d+|\.patch\.\d+)?)?$")
DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")


def load_wave1():
    spec = importlib.util.spec_from_file_location("wave1_footprint_controller", WAVE1_CONTROLLER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def validate_inputs(version, index_digest, amd64_digest):
    problems = []
    if not isinstance(version, str) or not STABLE_TAG_RE.match(version):
        problems.append(f"litellm version {version!r} is not a stable LiteLLM tag")
    if not isinstance(index_digest, str) or not DIGEST_RE.match(index_digest):
        problems.append(f"litellm index digest {index_digest!r} is not sha256:<64 lowercase hex>")
    if not isinstance(amd64_digest, str) or not DIGEST_RE.match(amd64_digest):
        problems.append(f"litellm amd64 digest {amd64_digest!r} is not sha256:<64 lowercase hex>")
    if not problems and index_digest == amd64_digest:
        problems.append("litellm index digest and amd64 digest are identical; the index digest must name the image index")
    return problems


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def render_template(template_text, wave1_image, image):
    count = template_text.count(wave1_image)
    if count != 1:
        raise RuntimeError(f"wave 1 LiteLLM template contains the wave 1 image {count} times; expected exactly once")
    rendered = template_text.replace(wave1_image, image)
    if wave1_image != image and wave1_image in rendered:
        raise RuntimeError("wave 1 LiteLLM image is still present after substitution")
    if rendered.count(image) != 1:
        raise RuntimeError("rendered LiteLLM template does not contain the requested image exactly once")
    return rendered


def prepare(version, index_digest, amd64_digest, out, wave1=None):
    """Validate inputs and point the wave 1 controller at the rendered template."""
    problems = validate_inputs(version, index_digest, amd64_digest)
    if problems:
        raise ValueError("; ".join(problems))
    wave1 = wave1 or load_wave1()
    image = f"{REPOSITORY}:{version}@{index_digest}"
    with open(WAVE1_TEMPLATE, "rb") as handle:
        raw = handle.read()
    rendered = render_template(raw.decode("utf-8"), wave1.PINS["litellmImage"], image)
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "litellm.template.rendered.yaml")
    with open(path, "w") as handle:
        handle.write(rendered)
    pins = dict(wave1.PINS)
    pins.update({
        "litellmVersion": version,
        "litellmImage": image,
        "litellmIndexDigest": index_digest,
        "litellmAmd64Digest": amd64_digest,
    })
    wave1.PINS = pins
    wave1.LITELLM_TEMPLATE = path
    record = {
        "protocol": "k8s-footprint-version-refresh",
        "litellmVersion": version,
        "litellmImage": image,
        "litellmIndexDigest": index_digest,
        "litellmAmd64Digest": amd64_digest,
        "wave1TemplateSha256": sha256_bytes(raw),
        "renderedTemplateSha256": sha256_bytes(rendered.encode("utf-8")),
        "wave1ControllerSha256": sha256_file(WAVE1_CONTROLLER),
    }
    return wave1, record


def sha256_file(path):
    with open(path, "rb") as handle:
        return sha256_bytes(handle.read())


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--driver-ip", required=True)
    parser.add_argument("--settle", type=float, default=300)
    parser.add_argument("--window", type=float, default=600)
    parser.add_argument("--warmup", type=float, default=60)
    parser.add_argument("--load-wait", type=float, default=900)
    parser.add_argument("--fast", action="store_true", help="local smoke test: skip installs and readiness waits")
    parser.add_argument("--litellm-version", required=True)
    parser.add_argument("--litellm-index-digest", required=True)
    parser.add_argument("--litellm-amd64-digest", required=True)
    parser.add_argument("--validate-only", action="store_true", help="validate inputs and render the template, then exit")
    args = parser.parse_args(argv)
    try:
        wave1, record = prepare(args.litellm_version, args.litellm_index_digest, args.litellm_amd64_digest, args.out)
    except Exception as err:
        os.makedirs(args.out, exist_ok=True)
        with open(os.path.join(args.out, "status.json"), "w") as handle:
            json.dump({"state": "failed", "stage": None, "error": f"litellm refresh input refused: {err}",
                       "updatedEpochS": None}, handle, sort_keys=True)
        print(f"litellm refresh input refused: {err}", file=sys.stderr)
        return 2
    if args.validate_only:
        print(json.dumps(record, sort_keys=True))
        return 0
    controller = wave1.Controller(args)
    controller.markers["litellmRefresh"] = record
    try:
        controller.execute()
    except Exception as err:  # record the failure for the adapter, as wave 1 does
        controller.log("FAILED: " + "".join(traceback.format_exception_only(type(err), err)).strip())
        controller.stop_sampler()
        controller.write_markers()
        controller.status("failed", error=str(err))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
