"""Runs homr on page images inside Pyodide. Called from omrWorker.ts."""
import os
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, "/lib/py")

from homr.main import ProcessingConfig, process_image  # noqa: E402
from homr.music_xml_generator import XmlGeneratorArguments  # noqa: E402
from homr.relieur import process_concat  # noqa: E402
from js import omrPage  # noqa: E402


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
    done, skipped = [], []
    for i, path in enumerate(paths, start=1):
        omrPage(i, len(paths))
        try:
            done.append(process_image(path, config, xml_args))
        except Exception as e:  # blank page, cover, text-only page…
            print(f"page {i} failed: {e}", file=sys.stderr)
            skipped.append(i)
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
