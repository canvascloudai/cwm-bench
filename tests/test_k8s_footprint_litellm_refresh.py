#!/usr/bin/env python3
"""Offline tests for the k8s-footprint-litellm-refresh controller.

The refresh controller runs the unchanged k8s-footprint-wave1 controller with
the LiteLLM image supplied as an input. Synthetic inputs only.
"""
import ast
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

sys.dont_write_bytecode = True

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFRESH = os.path.join(ROOT, "footprint-k8s-litellm-refresh", "node", "refresh-controller.py")
WAVE1 = os.path.join(ROOT, "footprint-k8s-wave1")
TEMPLATE = os.path.join(WAVE1, "manifests", "litellm.yaml.tftpl")

WAVE1_IMAGE = "docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110"
V116 = ("v1.116.0",
        "sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31",
        "sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


refresh = load("refresh_controller", REFRESH)


def sha256(path):
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


class InputValidationTests(unittest.TestCase):
    def test_stable_tags_accepted(self):
        for tag in ["v1.116.0", "1.116.0", "v1.115.1", "v1.83.14-stable", "v1.83.10-stable.patch.3",
                    "v1.81.12-stable.1", "v1.80.15-stable.2"]:
            self.assertEqual(refresh.validate_inputs(tag, V116[1], V116[2]), [], tag)

    def test_prerelease_and_alias_tags_refused(self):
        for tag in ["v1.117.0-rc.1", "v1.116.0-dev.1", "nightly", "main-stable", "latest", "main-latest",
                    "v1.116", "v1.116.0 ", "v1.116.0@sha256:" + "0" * 64, "", None, "v1.83.3-stable.opus-4.7"]:
            self.assertTrue(refresh.validate_inputs(tag, V116[1], V116[2]), repr(tag))

    def test_digests_must_be_sha256(self):
        for bad in ["3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31", "sha256:abc",
                    "sha256:" + "A" * 64, "sha512:" + "a" * 64, "", None]:
            self.assertTrue(refresh.validate_inputs("v1.116.0", bad, V116[2]), repr(bad))
            self.assertTrue(refresh.validate_inputs("v1.116.0", V116[1], bad), repr(bad))
        self.assertTrue(refresh.validate_inputs("v1.116.0", V116[1], V116[1]))

    def test_template_substitution_changes_only_the_image(self):
        text = open(TEMPLATE).read()
        image = f"docker.io/litellm/litellm:{V116[0]}@{V116[1]}"
        rendered = refresh.render_template(text, WAVE1_IMAGE, image)
        diff = [(a, b) for a, b in zip(text.splitlines(), rendered.splitlines()) if a != b]
        self.assertEqual(len(text.splitlines()), len(rendered.splitlines()))
        self.assertEqual(len(diff), 1)
        self.assertIn(image, diff[0][1])
        self.assertIn("LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY", rendered)
        with self.assertRaises(RuntimeError):
            refresh.render_template(text.replace(WAVE1_IMAGE, "other"), WAVE1_IMAGE, image)


class PrepareTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="refresh-prepare-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_prepare_points_wave1_controller_at_rendered_template_and_input_pins(self):
        wave1, record = refresh.prepare(*V116, self.tmp)
        image = f"docker.io/litellm/litellm:{V116[0]}@{V116[1]}"
        self.assertEqual(wave1.PINS["litellmImage"], image)
        self.assertEqual(wave1.PINS["litellmVersion"], V116[0])
        self.assertEqual(wave1.PINS["litellmIndexDigest"], V116[1])
        self.assertEqual(wave1.PINS["litellmAmd64Digest"], V116[2])
        self.assertEqual(wave1.PINS["k3sVersion"], "v1.37.3+k3s1")
        self.assertEqual(wave1.PINS["argocdVersion"], "v3.6.7")
        self.assertEqual(wave1.LITELLM_TEMPLATE, os.path.join(self.tmp, "litellm.template.rendered.yaml"))
        self.assertIn(image, open(wave1.LITELLM_TEMPLATE).read())
        self.assertEqual(record["wave1ControllerSha256"], sha256(os.path.join(WAVE1, "node", "footprint-controller.py")))
        self.assertEqual(record["wave1TemplateSha256"], sha256(TEMPLATE))
        # A fresh load of the wave 1 controller still has its hard-coded pins.
        fresh = load("wave1_fresh", os.path.join(WAVE1, "node", "footprint-controller.py"))
        self.assertEqual(fresh.PINS["litellmImage"], WAVE1_IMAGE)
        self.assertEqual(fresh.LITELLM_TEMPLATE, TEMPLATE)

    def test_prepare_refuses_bad_input(self):
        with self.assertRaises(ValueError):
            refresh.prepare("v1.117.0-rc.1", V116[1], V116[2], self.tmp)


class FastRunTests(unittest.TestCase):
    def run_controller(self, script, extra):
        tmp = tempfile.mkdtemp(prefix="refresh-controller-")
        self.addCleanup(shutil.rmtree, tmp, True)
        proc = subprocess.Popen([sys.executable, script, "--out", tmp, "--driver-ip", "10.0.0.2", "--settle", "1",
                                 "--window", "2", "--warmup", "1", "--fast", *extra],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 90
        status = {}
        while time.time() < deadline:
            try:
                status = json.load(open(os.path.join(tmp, "status.json")))
            except (OSError, ValueError):
                status = {}
            if status.get("state") == "waiting-load":
                open(os.path.join(tmp, "load-started"), "w").close()
            if status.get("state") in ("done", "failed"):
                break
            time.sleep(0.5)
        proc.wait(timeout=30)
        return tmp, status

    def test_refresh_fast_run_matches_wave1_except_litellm_image(self):
        tmp, status = self.run_controller(REFRESH, ["--litellm-version", V116[0], "--litellm-index-digest", V116[1],
                                                    "--litellm-amd64-digest", V116[2]])
        self.assertEqual(status.get("state"), "done", status)
        markers = json.load(open(os.path.join(tmp, "stages.json")))
        self.assertEqual(sorted(markers["stages"]), sorted(refresh.load_wave1().STAGES))
        image = f"docker.io/litellm/litellm:{V116[0]}@{V116[1]}"
        self.assertEqual(markers["pins"]["litellmImage"], image)
        self.assertEqual(markers["pins"]["litellmIndexDigest"], V116[1])
        self.assertEqual(markers["litellmRefresh"]["litellmAmd64Digest"], V116[2])
        rendered = open(os.path.join(tmp, "litellm.rendered.yaml")).read()
        self.assertIn(image, rendered)
        self.assertNotIn(WAVE1_IMAGE, rendered)
        self.assertIn("http://10.0.0.2:18080/v1", rendered)

        wtmp, wstatus = self.run_controller(os.path.join(WAVE1, "node", "footprint-controller.py"), [])
        self.assertEqual(wstatus.get("state"), "done", wstatus)
        wmarkers = json.load(open(os.path.join(wtmp, "stages.json")))
        self.assertEqual(wmarkers["pins"]["litellmImage"], WAVE1_IMAGE)
        self.assertNotIn("litellmRefresh", wmarkers)
        self.assertEqual(sorted(wmarkers["stages"]), sorted(markers["stages"]))
        wrendered = open(os.path.join(wtmp, "litellm.rendered.yaml")).read()
        self.assertEqual(wrendered.replace(WAVE1_IMAGE, image), rendered)

    def test_refresh_refuses_prerelease_before_any_stage(self):
        tmp = tempfile.mkdtemp(prefix="refresh-refuse-")
        self.addCleanup(shutil.rmtree, tmp, True)
        result = subprocess.run([sys.executable, REFRESH, "--out", tmp, "--driver-ip", "10.0.0.2", "--fast",
                                 "--litellm-version", "v1.117.0-rc.1", "--litellm-index-digest", V116[1],
                                 "--litellm-amd64-digest", V116[2]], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 2)
        status = json.load(open(os.path.join(tmp, "status.json")))
        self.assertEqual(status["state"], "failed")
        self.assertIn("not a stable LiteLLM tag", status["error"])
        self.assertFalse(os.path.exists(os.path.join(tmp, "stages.json")))

    def test_sources_parse_as_python_3_9(self):
        for path in [REFRESH, os.path.join(ROOT, "scripts", "lib", "adapter", "footprint_refresh_remote.py")]:
            ast.parse(open(path).read(), path, feature_version=(3, 9))


if __name__ == "__main__":
    unittest.main()
