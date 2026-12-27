"""Submit a Studio .kproject to your own Kinetic worker. Uses KINETIC_URL and KINETIC_KEY."""
from argparse import ArgumentParser
from pathlib import Path
import json
import zipfile
from kinetic_client import Client


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("project",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--delete",action="store_true",help="Delete this worker run after the verified download.")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Choose a new ZIP path.")
    client = Client()
    run = client.submit_project(args.project)
    print("Submitted",run.id,run.status()["status"],flush=True)
    try:
        run.wait()
    except KeyboardInterrupt:
        run.cancel()
        raise
    report = run.metrics()
    predictions = run.predict(report["preview"]["states"][:4])
    print("First prediction",predictions[0])
    for variant in ("unfiltered","curated"):
        print(variant,report["models"][variant]["nmae"])
    run.download(args.output)
    with zipfile.ZipFile(args.output) as z:
        saved = json.loads(z.read("project.json"))
        if saved != json.loads(args.project.read_text(encoding="utf-8"))["project"]:
            raise ValueError("Returned settings differ.")
    print("Downloaded",args.output)
    if args.delete:
        run.delete()
        print("Deleted worker copy")


if __name__ == "__main__":
    main()
