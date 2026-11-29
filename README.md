# STEM Audio Workbench

STEM is a browser-based audio source-separation app. Upload a recording, follow its processing job, preview the separated tracks, and download the finished stem pack.

**Live app:** https://demtaiwo1-eng.github.io/stem.github.io/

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
- **API:** Render — `https://stem-api-o0ij.onrender.com`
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
