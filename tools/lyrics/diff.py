"""Show ground truth vs OCR lyrics side by side: diff.py GT.musicxml OCR.musicxml"""
import sys, difflib
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from evaluate import part_notes, syllables
gt, oc = part_notes(sys.argv[1]), part_notes(sys.argv[2])
gs, os_ = syllables(gt), syllables(oc)
for v in sorted(set(gs) | set(os_), key=str):
    a, b = gs.get(v, []), os_.get(v, [])
    print(f"verse {v}: GT {len(a)} / OCR {len(b)}")
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op != "equal":
            print(f"   {op:8s} GT {a[i1:i2]}  OCR {b[j1:j2]}")
