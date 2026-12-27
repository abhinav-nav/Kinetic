# Kinetic public reviewer

This release is a public, read-only web service. Browser users can open all three physical datasets, inspect saved Sarvam proposals, flag or confirm instructions, and download reviews or training data. They can audit their own CSV and JSONL logs and inspect prepared LeRobot folders. No account, API key, server database or browser device permission is required.

## Launch

Extract the archive in an empty directory. Use that directory as the deployment root. Run `npm start` with Node.js 22.13 or newer. No package installation is required. The server reads PORT (default 8080) and binds to 0.0.0.0 by default. For a local check use `node serve.mjs --local` and open http://127.0.0.1:8080.

For a container deployment use the included Dockerfile and the extracted folder as the build context. The runtime needs no writable volume or secret. Keep all the files in site/ and the adjacent inventory.json together. Each startup verifies the build before serving it.

Use the root of a domain over HTTPS. Terminate TLS at the hosting provider or reverse proxy. Preserve query strings and Range headers, and pass the response headers through. The readiness path is `/healthz`. Verify the actual public hostname from outside the hosting network before inviting users.

A static host can use just the contents of site/ if it supports HTTPS, byte-range media requests, and the file sizes. The Node server supplies integrity checks, HTTP headers and a health endpoint that a static host would need to configure separately. Only serve the contents of site/ as static files. Never publish the source tree or personal station directory.

## First visit

- Select **Try product**, then **Compare the cut**. Check both wrist frames and inspect a proposal. Confirm it only if justified. Open **Prepare split** and download a split. Pending proposals require explicit opt-in.
- Select **Open my data**. Download the example CSV or open your own action log. Review the gaps, inspect channels, and download decisions. **Open LeRobot folder** also accepts a raw v2.1 or v3.0 snapshot for local camera previews and file counts. The browser can build a command to run the downloaded converter on your own computer. It needs Python 3.12, PyArrow 20, NumPy, FFmpeg and ffprobe. Only the converter checks the Parquet samples and video alignment. **Private recording** generates a source ID locally for unpublished data. Use **Local source** on the prepared project to view the file inventory and download its receipt. The published option preserves the supplied repository, license and revision. Open the prepared output in the browser for review. Semantic review uses saved predictions for matching recordings or a label file for new ones.
- To inspect the labelling workflow without an account, choose **Open a real UR5 pair → Inspect evidence**. Examine both frames across the cut, then choose **Use saved Sarvam predictions**. The browser checks every action, state, camera and source before attaching saved results. Confirm a proposal only after reviewing the evidence. **Download example folder** and **Download labels** provide reusable inputs.
- CSV and JSONL accept up to 8 MiB and 25,000 rows. Use the in-product format examples. To resume, reopen the original data and choose **Import** to load your saved review JSON. For CSV and JSONL the original bytes must match, even if the filename changes.
- **Save project** opts into a local copy. Wait for **Saved**, then reopen **Projects** on the same site and browser profile to resume. Kinetic stores notes and decisions automatically. Imported files need room for a private copy of up to 256 MiB per project. Reference datasets use the installed recordings.
- Anyone using the same browser profile can open the project. Clearing site data, browser eviction or changing the site address can remove access. Keep the original recordings and use **Projects → Back up** to download a project ZIP. No visitor data is uploaded to this service.
- In a fresh browser profile, choose **Projects → Restore backup**. Check the preview and save a new copy. Imported clips, notes and labels in the ZIP are private and unencrypted. Reference projects link to the matching installed version. **Export review** requires the same original data and labels on the receiving device.

## Boundaries

The service serves a fixed set of public assets. It has no provider calls, private login, team accounts, server-side project storage or public upload endpoint. Speech, live inference and authenticated team workspaces remain separate. Visitors can download a separate desktop tool from **Open my data → Generate labels with Sarvam**. This tool includes the converter, an offline preview and a runner that sends selected evidence directly to Sarvam only with explicit live flags and a visitor’s own authorized account. It needs Node.js 22.13+ and FFmpeg. Serve the ZIP as a download. Never run the desktop tool in the web container. Do not add account credentials to the public build.

The recordings are adaptations from [EvntCN](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj), [Z0217](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset) and [Luc Salommez](https://huggingface.co/datasets/lsalomme/so101-d1v1-cube-pick-place) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic resized camera clips, flattened robot samples and generated proposed instructions and analysis. Results are pending human review.
