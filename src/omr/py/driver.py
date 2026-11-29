"""Runs homr on page images inside Pyodide. Called from omrWorker.ts."""
import os
import sys
import time
import xml.etree.ElementTree as ET

sys.path.insert(0, "/lib/py")

from homr.main import ProcessingConfig, process_image  # noqa: E402
from homr.music_xml_generator import XmlGeneratorArguments  # noqa: E402
from homr.relieur import process_concat  # noqa: E402
from js import omrPage  # noqa: E402

import staff_systems  # noqa: E402  (our fix for systems with hidden staves, see that module)
import lyrics  # noqa: E402  (text under the staves -> <lyric>, see that module)

staff_systems.install()
lyrics.install()

TITLE_DETECTION = False  # set by the worker when RapidOCR + its models are shipped
LYRICS = True  # set by the worker: user option (on by default), needs RapidOCR too
_RAPIDOCR_MODELS = "/lib/py/rapidocr/models/"
_RAPIDOCR_PARAMS = {
    "Det.model_path": _RAPIDOCR_MODELS + "PP-OCRv6_det_small.onnx",
    "Rec.model_path": _RAPIDOCR_MODELS + "PP-OCRv6_rec_small.onnx",
    "Cls.model_path": _RAPIDOCR_MODELS + "ch_ppocr_mobile_v2.0_cls_mobile.onnx",
}
lyrics.RAPIDOCR_PARAMS = _RAPIDOCR_PARAMS


class _SyncExecutor:
    """homr runs title detection in a thread; Pyodide has none, so run it right away."""

    def submit(self, fn, *args, **kwargs):
        from concurrent.futures import Future

        import time

        f = Future()
        t0 = time.time()
        try:
            f.set_result(fn(*args, **kwargs))
            print(f"title detection took {time.time() - t0:.1f} s", file=sys.stderr)
        except Exception as e:  # a failed title must not fail the page
            print(f"title detection failed: {e}", file=sys.stderr)
            f.set_result("")
        return f


def _setup_title_reader() -> bool:
    if not TITLE_DETECTION:
        return False
    import homr.title_detection as td

    if td._reader is None:
        from rapidocr import RapidOCR

        td._reader = RapidOCR(params=_RAPIDOCR_PARAMS)
    td._executor = _SyncExecutor()
    return True


def recognize(paths):
    """Recognize each page (skipping pages without music) and merge them into one MusicXML string."""
    config = ProcessingConfig(
        enable_debug=False,
        enable_cache=False,
        write_staff_positions=False,
        read_staff_positions=False,
        selected_staff=-1,
        transformer_use_gpu=False,
        segnet_use_gpu=False,
        coreml_encoder=False,
        title_detection=False,
    )
    xml_args = XmlGeneratorArguments(False, None, None)
    try:
        with_title = _setup_title_reader()
    except Exception as e:
        print(f"title detection unavailable: {e}", file=sys.stderr)
        with_title = False
    title_config = ProcessingConfig(**{**config.__dict__, "title_detection": True}) if with_title else config
    # Lyrics need RapidOCR, which is only shipped together with title detection.
    lyrics.ENABLED = bool(LYRICS and TITLE_DETECTION)
    done, skipped = [], []
    for i, path in enumerate(paths, start=1):
        omrPage(i, len(paths))
        try:
            # The title is read from the first page (text above the first staff).
            xml_path = process_image(path, title_config if i == 1 else config, xml_args)
        except Exception as e:  # blank page, cover, text-only page…
            print(f"page {i} failed: {e}", file=sys.stderr)
            skipped.append(i)
            continue
        if lyrics.ENABLED:
            omrPage(i, len(paths), "Reading lyrics")
            t0 = time.time()
            lyrics.process(xml_path, path)  # best effort, never fails the page
            print(f"lyrics took {time.time() - t0:.1f} s", file=sys.stderr)
        else:
            lyrics._geometry.pop(str(path), None)
        done.append(xml_path)
    if not done:
        raise RuntimeError("No music could be recognized on any page")
    if len(done) > 1:
        merged, _, _ = process_concat(done)
        xml = ET.tostring(merged, encoding="unicode")
    else:
        with open(done[0], encoding="utf-8") as f:
            xml = f.read()
    for p in done:
        if os.path.exists(p):
            os.remove(p)
    if not xml.lstrip().startswith("<?xml"):
        xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + xml
    return xml, skipped
