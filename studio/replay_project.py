"""Refit both policies on a private Kinetic worker using a Studio .kproject export."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from urllib.error import URLError
import json
import zipfile


def read_project(path, parser):
    """Catch common mix-ups locally before opening a worker session."""
    if path.suffix != ".kproject" or not path.is_file():
        parser.error("Choose the .kproject file from Studio → Train & compare → Export with telemetry.")
    try:
        if path.stat().st_size > 64 << 20:
            parser.error("Export a project of at most 64 MiB.")
        bundle = json.loads(path.read_text(encoding="utf-8"))
        project, raw = bundle["project"], bundle["telemetry"]
        if (set(bundle) != {"project", "telemetry"} or not isinstance(raw, str)
                or project["version"] != "kinetic.project.v1" or type(project["fit"]["epochs"]) is not int):
            raise ValueError
        if sha256(raw.encode()).hexdigest() != project["snapshot"]:
            parser.error("The project data changed. Export a fresh .kproject from Studio.")
        return project
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        parser.error("Cannot read this project. Use a complete .kproject from Export with telemetry.")


def main():
    parser = ArgumentParser(description=__doc__, epilog=(
        "Start a private worker first. The default URL is http://127.0.0.1:4181. "
        "Set KINETIC_URL for a different worker and KINETIC_KEY to reuse its workspace. "
        "The script sends numeric telemetry, settings and review text to that worker."))
    parser.add_argument("project", type=Path, help="Studio export with telemetry, such as experiment.kproject")
    parser.add_argument("output", type=Path, help="New ZIP path for both policies")
    parser.add_argument("--delete", action="store_true", help="Delete this worker run after the verified download.")
    args = parser.parse_args()
    if args.output.exists() or not args.output.parent.is_dir():
        parser.error("Choose a new ZIP path in an existing folder.")
    project = read_project(args.project, parser)
    try:
        from kinetic_client import Client, KineticError
    except ImportError:
        parser.error("Download the Python wheel from Studio → Connections, then run "
                     "python -m pip install kinetic_policy_client-1.1.0-py3-none-any.whl")
    if not hasattr(Client, "submit_project"):
        parser.error("Update the Python SDK using the wheel in Studio → Connections.")
    try:
        client = Client()
        run = client.submit_project(args.project)
        print("Submitted", run.id, run.status()["status"], flush=True)
        try:
            run.wait()
        except KeyboardInterrupt:
            run.cancel()
            parser.exit(130, "Cancellation requested.\n")
        report = run.metrics()
        predictions = run.predict(report["preview"]["states"][:4])
        print("First prediction", predictions[0])
        for variant in ("unfiltered", "curated"):
            print(variant, report["models"][variant]["nmae"])
        run.download(args.output)
        with zipfile.ZipFile(args.output) as z:
            saved = json.loads(z.read("project.json"))
            if saved != project:
                parser.error("Returned settings differ. Keep the worker run and check the original project.")
        print("Downloaded", args.output)
        if args.delete:
            run.delete()
            print("Deleted worker copy")
    except URLError:
        parser.error("Cannot reach the private worker. Start it on http://127.0.0.1:4181 or check KINETIC_URL.")
    except TimeoutError:
        parser.error("The worker timed out. Check its run history before submitting again.")
    except KineticError as error:
        if str(error).startswith("401 "):
            parser.error("Check KINETIC_KEY for this worker or unset it to create a new workspace.")
        parser.error(str(error))
    except (ValueError, KeyError, TypeError, zipfile.BadZipFile):
        parser.error("Check KINETIC_URL and confirm that the worker supports Studio project replay.")
    except OSError:
        parser.error("Could not finish the transfer. Check file permissions, free space and the worker connection.")


if __name__ == "__main__":
    main()
