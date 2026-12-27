"""python -m water_dpr project.json out.xlsx [earlier.xlsx]"""
import json
import sys

from . import write

if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as fh:
        print(json.dumps(write(json.load(fh), sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None), ensure_ascii=False))
