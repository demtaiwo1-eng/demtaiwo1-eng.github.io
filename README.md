# STEM Audio Workbench

STEM is a browser-based audio source-separation app. Upload a recording, follow its processing job, preview the separated tracks, and download the finished stem pack.

**Live app:** https://demtaiwo1-eng.github.io/stem.github.io/

## No-cost local ZIP production workflow

The local browser studio does not depend on the Render API. Open the GitHub Pages app, go to the Instrument console, and choose **Import a complete production ZIP**. The browser extracts supported audio tracks locally (up to 20 tracks, 250 MB ZIP / 500 MB extracted audio). Files are not uploaded by this workflow. Clear filenames such as `Lead_Vox`, `BGV_Harmony`, `Choir`, `Bass`, `Drums`, `Keys` and `Guitar` help STEM classify and organise tracks. MIDI, lyrics and DAW-reference files are not interpreted by the browser mixer; retain the original ZIP as the source package.

After import, organise vocal roles and song sections, build choir and chorus composites from the vocal takes supplied, inspect each track, run source analysis and mix QC, render a 24-bit review WAV, and complete the independent listening / loudness / true-peak checks before final export. The browser renderer is resource-limited and is not a substitute for a full DAW or calibrated mastering room. Keep source files and export backups.

**What is not available without a working compute service:** automatic Demucs separation of a finished stereo mix into six stems. The app must not pretend this has happened. The Render API currently exits because the account/project quota is exceeded. This local workflow is the no-cost fallback for multitrack ZIP packages; automatic AI separation can be restored later if a free compute host with sufficient capacity becomes available.


## Additional vocal tracks

The cloud worker preserves the six original Demucs stems and then attempts a second-stage vocal extraction. Successful jobs add separate dry vocal, reverb, lead vocal and backing vocal WAVs. These are model estimates, not guaranteed isolated performances. They arrive in the Engineering Room as separate aligned, downloadable tracks with lead/backing roles ready for editing. The original combined vocals stem remains available.

## How processing works

1. The GitHub Pages website uploads the selected audio to the STEM API over HTTPS.
2. The API stores the original privately and creates a job in the queue.
3. A GitHub-hosted Actions CPU runner claims queued work and runs the open-source Demucs model (`htdemucs_6s`).
4. The runner sends the completed stem files back to the API.
5. The API saves the results in private object storage. The website displays previews and download links.

No Windows processor, Python installation, Google Colab session, or customer-side model setup is required.

## Free processing and availability

The worker uses standard GitHub-hosted CPU runners and is scheduled to poll for jobs every five minutes. Operators can also start it manually from [GitHub Actions](https://github.com/demtaiwo1-eng/Stem/actions/workflows/stem-free-cpu-worker.yml).

This is a free-tier design, not an unlimited or guaranteed-throughput service. GitHub-hosted runner availability, fair-use policies, concurrency and execution limits apply. CPU source separation can be slow, especially for long or high-resolution recordings. The queue may wait for the next runner cycle.

## Infrastructure

- **Frontend:** GitHub Pages — `demtaiwo1-eng/stem.github.io`
- **API:** Optional Render service — currently unavailable because the provider quota is exceeded
- **Job records and private files:** Neon Postgres and private object storage
- **Processing:** GitHub Actions hosted CPU runner
- **Model:** Demucs `htdemucs_6s`

The API health endpoint is available at https://stem-api-o0ij.onrender.com/health. It reports API, database, object-storage and worker readiness.

## Operator setup and maintenance

The API and GitHub Actions worker share a secret named `STEM_WORKER_TOKEN`. Store it only in the Render service environment and the Stem repository's GitHub Actions secrets. Never put it in this public frontend repository, browser JavaScript, issue comments, or chat.

The worker uses short-lived signed URLs to retrieve an input file and authenticated API endpoints to report progress and upload results. It does not need Neon database credentials.

To inspect or manually start the worker, open [the worker workflow](https://github.com/demtaiwo1-eng/Stem/actions/workflows/stem-free-cpu-worker.yml). Check the API health endpoint before investigating a queued job.

## Supported results and limitations

STEM provides six aligned Demucs source groups: vocals, drums, bass, guitar, piano and other. AI separation estimates broad source groups; it cannot guarantee perfectly isolated lead or backing singers, ad-libs, individual drum pieces, every instrument, or separate reverb and delay. Some sound may bleed between stems.

Do not upload audio unless you own it or have permission to process it. Apply appropriate upload quotas, retention rules and user support controls before opening the service to unrestricted public traffic.


## ZIP vocal engineering

ZIP production sessions are processed by the backend into aligned stems and a machine-readable engineering report. The Vocal Console can load the returned choir and chorus composite WAVs, and can also build new 24-bit composites from supplied vocal tracks. Label individual takes as Lead, Backing, Harmony, Ad-lib and Chorus / Final chorus to control the chorus selection. Generated composites retain the selected takes' offsets, pan and polarity and receive conservative sample-peak attenuation. They are arrangement references, not newly synthesized singers or automatically tuned/phase-aligned performances. Review them before use.

The final stereo export is fail-closed: it requires a passing sample-peak/clipping QC, a 24-bit review WAV, and an explicit engineer attestation that independent EBU R128 / true-peak and listening checks were completed. Any subsequent mix change resets the approval gate. The browser does not itself certify LUFS or oversampled true peak.

For ZIP sessions, final export also requires every item in the server-generated rework queue and mandatory engineering checklist to be acknowledged in the results panel. Any mix-setting change clears those acknowledgements, resets QC and requires a fresh review render and sign-off.
