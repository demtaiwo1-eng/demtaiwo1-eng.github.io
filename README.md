# STEM Audio Workbench

STEM is one product maintained across two repositories. The repositories have distinct responsibilities and share one production integration contract.

## Canonical repositories

- **Frontend:** [demtaiwo1-eng/demtaiwo1-eng.github.io](https://github.com/demtaiwo1-eng/demtaiwo1-eng.github.io)
- **Backend and processor:** [demtaiwo1-eng/Stem](https://github.com/demtaiwo1-eng/Stem)

## Live application

- Home: https://demtaiwo1-eng.github.io/
- Audio separation: https://demtaiwo1-eng.github.io/separation.html
- Engineering Room: https://demtaiwo1-eng.github.io/engineering-room.html

This is a GitHub **user site**. Its canonical repository name is `demtaiwo1-eng.github.io`; do not add a `/stem.github.io/` path segment. GitHub Pages publishes the root site URL.

## Production architecture — source of truth

1. This repository contains the static browser application: landing page, separation workspace, shared UI, and Engineering Room.
2. `api-config.js` exposes only the public Supabase project URL, publishable key, API base URL, and private-storage endpoint. It must never contain a service-role key, worker token, or other secret.
3. The single production API is the Supabase Edge Function:
   `https://eixzrtqqosbyyxxbpvjp.supabase.co/functions/v1/stem-api`
4. Supabase Postgres stores STEM users/sessions, jobs, projects, assets and worker state. The `stem-audio-private` Storage bucket remains private. The API issues scoped, short-lived upload and download access.
5. The backend repository's GitHub Actions workflow runs the open-source Demucs CPU worker. It authenticates to the API with GitHub OIDC; no service-role key is placed in the worker runner.
6. The worker writes six primary WAV stems and, when the specialist pass succeeds, four additional vocal-layer WAVs. The API stores result manifests and private objects; the browser retrieves them through authenticated routes and imports the tracks into Engineering Room.

**The frontend and backend must use the same Supabase project and API contract.** Do not introduce Render, Neon, FAL, or a second production API into this flow. Legacy files may remain for historical/local compatibility but are not the production path.

## Cross-repository integration contract

- API base: `https://eixzrtqqosbyyxxbpvjp.supabase.co/functions/v1/stem-api`
- Supabase project: `eixzrtqqosbyyxxbpvjp`
- Storage bucket: `stem-audio-private` (private)
- Browser entry points: `/`, `/separation.html`, `/engineering-room.html`
- Upload flow: authenticated `POST /api/jobs/upload-url` → resumable private Storage upload → authenticated `POST /api/jobs` → poll `GET /api/jobs/:id`.
- Results flow: authenticated `GET /api/jobs/:id/results`, per-stem download routes and ZIP packaging; completed tracks are handed to Engineering Room using the same-tab session handoff.
- Studio persistence: authenticated `/api/studio/projects/*` routes save, list and restore projects and assets.
- Worker routes are OIDC protected and accept identities from `demtaiwo1-eng/Stem` on `refs/heads/main`.

The backend repository's `scripts/production-smoke.mjs` is the cross-repository production gate: it checks all three live Pages entry points and confirms Supabase database, private storage and GitHub Actions CPU processing readiness. The frontend CI checks browser code and the public API configuration. The backend CI checks the Edge Function, worker code and API contracts. Keep both gates green before declaring a release complete.

## Processing and quality limits

- Six primary Demucs groups: vocals, drums, bass, guitar, piano and other.
- Optional additional estimates: dry vocal, vocal reverb/residual, lead vocal and backing vocal. They are derived model estimates and may contain bleed/artifacts; they are not guaranteed isolated performances.
- WAV is the lossless working/export format; MP3 is a convenience delivery format.
- A successful workflow run alone does not mean a customer's job completed. Confirm the job database status and result manifest.
- Browser mastering checks are not a substitute for independent critical listening, EBU R128 integrated loudness and oversampled true-peak verification.
- No automatic FL Studio `.flp` is fabricated. The handoff can include audio, a session manifest and an import map.

## Free processing

The cloud processor uses GitHub-hosted CPU Actions runners. It is free-tier infrastructure, not unlimited capacity or guaranteed instant processing. Jobs can wait for runner availability, and long recordings can take substantial time. The worker polls the Supabase queue every five minutes and can be triggered immediately after a queued upload.

## Security and data preservation

- Never commit secrets, signed URLs, user passwords, service-role keys or worker credentials.
- Keep the Storage bucket private.
- Do not reset or delete customer projects, job records or audio to repair deployments.
- Do not claim processing, mastering or release readiness without verifying the actual output files and QC evidence.

## Developer links

- [Backend repository](https://github.com/demtaiwo1-eng/Stem)
- [Backend CPU worker workflow](https://github.com/demtaiwo1-eng/Stem/actions/workflows/stem-free-cpu-worker.yml)
- [Backend production smoke gate](https://github.com/demtaiwo1-eng/Stem/actions/workflows/release-gate.yml)
- [Frontend Pages deployment workflow](https://github.com/demtaiwo1-eng/demtaiwo1-eng.github.io/actions/workflows/pages.yml)
