# Kinetic Python client

Version 1.1.0 adds client.capabilities() and client.submit_project("experiment.kproject") for the [portable project workflow](https://github.com/abhinav-nav/Kinetic/blob/main/studio/PROJECTS.md).

Use Python 3.10 or newer. Install the wheel from the **API & Python** panel with `python -m pip install kinetic_policy_client-1.1.0-py3-none-any.whl`. There are no third-party dependencies.

```python
from kinetic_client import Client
client = Client()  # defaults to the local preview or KINETIC_URL
run = client.train("example:ur5")  # also accepts a file, folder, or hf:owner/repo
report = run.metrics()
print(report["models"]["curated"]["nmae"])
run.download("my-policy.zip")
print(run.predict(report["preview"]["states"][:5]))
```

Set `KINETIC_URL` to the service origin and `KINETIC_KEY` to a private workspace key to resume across devices. Without a key a client creates an isolated workspace. Retrieve it with `client.key` and store it privately. Use `client.runs()`, `client.run(id)`, `run.status()`, `run.cancel()` or `run.delete()`. To return immediately, use `client.submit(...)` and later `run.wait(timeout=1500)`.

Use public LeRobot data or your own CSV, JSONL, Parquet, Kinetic split ZIP, LeRobot ZIP or folder. Keep state and action channels in order and provide at least two source recordings. Uploads go to the configured service. To keep a successful upload for seven days for reuse, use `save=True` then `run.retrain(epochs=40).wait()`. The optional CSV columns string assigns one code per source column. Use e for episode, s for state, a for action, f for frame, t for seconds, g for source group, r for FPS, p for split and a dash to ignore. Training results include some source telemetry and expire after seven days. Explicitly requesting `live=True, consent=True` on supported video ZIPs or folders shares cropped images, instructions and derived observations with Sarvam if authorized by the host. No provider key is needed on the caller. Only enable that option for evidence you are authorized to share.

Prediction returns state-conditioned action estimates in recorded units for offline analysis. It does not actuate hardware. Check the model card, data provenance, units and held-out errors before use.
