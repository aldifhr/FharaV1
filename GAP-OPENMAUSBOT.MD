# Gap Analysis: Fhara vs OpenMausBot

**Tanggal snapshot:** 2026-12-02
**Fhara:** checkout lokal pada `main`, commit `13646c799f09f5d2776ad3873f7ee1871df6329c`
**OpenMausBot:** `milind-soni/OpenMausBot` upstream `main`, commit `4c16d70054148520213453be884694b3cdedfb12` (15.268 commit, 29,9k star, 4,3k fork, lisensi Apache-2.0 kecuali `enterprise/` yang source-available)

## Ringkasan

OpenMausBot bukan pesaing di lapisan yang Fhara bangun. OpenMausBot adalah
**aplikasi chat untuk pengguna umum**: tiap bot di sidebar adalah agent lokal
(`claude`, `codex`, `grok`) dengan kepribadian, model, komputer, dan apps sendiri,
dipakai seperti kontak di aplikasi pesan. Fhara adalah **control plane untuk
coding agent di repo pengguna**: planner DAG, approval, verifikasi, worktree, PR.

Karena itu perbandingannya bukan "siapa lebih lengkap", melainkan:

- Yang **tidak** perlu dikejar: katalog model per bot sebagai UX, cloud desktop
  per bot, 500+ app lewat Composio, voice, dan installer desktop. README Fhara
  menyatakan aplikasi dijalankan dari source dan tidak mengirim installer/formula
  (`README.md:8-10`), jadi jarak ini keputusan produk, bukan kekurangan.
- Yang **layak diambil**: satu descriptor per engine di jalur provider,
  observability keputusan yang mencatat latensi/hash/biaya, dan kebijakan
  *fail-open* yang tervalidasi untuk routing.

Keduanya bertemu di satu prinsip yang sama: **model membaca permintaan, registry
menyebut kapabilitas, dan routing/eksekusi tidak boleh diputuskan oleh kata
kunci**. Itu tertulis di `AGENTS.md` Fhara dan di `docs/decision-model.md`
OpenMausBot.

## Perbandingan

| Area | Fhara | OpenMausBot | Gap / implikasi |
|---|---|---|---|
| **Kategori produk** | Control plane untuk coding agent: tugas → plan DAG → approval → verifikasi → PR (`README.md:3-6`) | Aplikasi chat konsumen: bot sebagai kontak, tiap bot punya model/komputer/apps sendiri | Bukan produk yang sama. Ambil mekaniknya, bukan ruang lingkupnya. |
| **Proses & pemilik agent** | Tiga peran: web (3000), backend `apps/api/functions`, worker (`packages/worker`). Worker memegang orchestrator, planner, scheduler, LLM, dan tools | Dua proses: app (React + Tailwind, 5199) ↔ harness server `127.0.0.1:8799` yang memiliki **semua** proses agent. App tidak punya transport sendiri: perintah HTTP + satu stream SSE | Fhara memisahkan state (backend) dari eksekusi (worker); OpenMausBot memisahkan UI dari pemilik proses agent. Keduanya sah; Fhara butuh backend karena approval harus tahan restart. |
| **Otoritas keputusan** | Satu: CTO (`orchestrator/ctoDecision.ts`, `decision.ts`); planner adalah subroutine; scheduler hanya dependency/concurrency | Tidak ada planner. Tiap bot menjalankan turn-nya sendiri; "siapa menjawab" diputuskan per pesan oleh decision model (Clef/Jev/OpenRouter/custom), fallback ke lead ruangan | Perbedaan paling tajam. Fhara memutuskan **siapa pemilik subtask di dalam rencana**; OpenMausBot memutuskan **siapa penjawab pesan**. Jangan menambah planner kedua di Fhara untuk meniru model ruangan. |
| **Approval** | Approval row di backend untuk `apply_changes`, `git_push`, `run_command`, `merge_pr`; `decidedBy` (`auto` hanya dari permission mode); sandbox argv persis; L2 shell guard | Permission broker: shell, edit file, dan pertanyaan muncul sebagai kartu Allow/Deny di chat, untuk cloud computer maupun komputer lokal | Fhara lebih kuat untuk bukti (row, fingerprint, audit chain); OpenMausBot lebih baik untuk UX. Yang layak diambil hanya bagian UX-nya, bukan pelemahan gate. |
| **Verifikasi** | Stage tersendiri: `verification.ts`, `qa.ts`, `verifyBaseline.ts`, fase `verify` di runner | Tidak ada stage verifikasi. Manusia yang memverifikasi ("approve what matters") | Keunggulan Fhara. Jangan meniru OpenMausBot di sini: agent yang selesai tanpa bukti adalah celah, bukan fitur. |
| **State & durabilitas** | Database backend: `schema.ts`, migrations, `taskEvents`, `lifecycleHistory`, approval rows, terminal task immutable | File: `~/.openmausbot` (`config.json` 0600, NDJSON per thread, log keputusan `decider-log/YYYY-MM.ndjson` 0600) | Fhara bisa memutar ulang keputusan dari DB; OpenMausBot bisa dibaca dengan `cat`. Untuk forensik Fhara sudah cukup; untuk debugging cepat, log NDJSON lebih ramah. |
| **Tangan agent (komputer)** | Command/PTY tersandbox (`runCommand`, `runPty`, `resolveSandboxPath`), file tools, git worktree, diff, push, PR, MCP, web reach | Cloud desktop (Boat), Local VM, komputer sendiri lewat Cua Driver, 500+ app lewat Composio, voice in/out | Gap kemampuan terbesar OpenMausBot. Tidak perlu dikejar: cloud desktop dan SaaS connector menambah dependency pihak ketiga, dan `AGENTS.md` melarang dependency baru tanpa keputusan eksplisit. |
| **Trigger** | Scheduler (clock, interval, one-off) dan webhook generik per scheduled task: `POST /hooks/scheduled/<id>`, token yang hanya disimpan sebagai SHA-256, dedupe per delivery id, hold 503 | Scheduler, webhook (receiver `127.0.0.1:8800`, bearer token sekali tampil), dan **app event** (Composio → antrean → long poll, desktop ≤500/hari, Cloud 2.000) | Fhara sudah setara untuk clock dan webhook. Yang belum: sumber app event; itu butuh Composio, jadi jangan dimulai tanpa keputusan produk. |
| **Engine/provider** | Kind driver di `packages/contracts/src/model.ts`; adapter ACP dan OpenCode/Codex app-server native; `provider-acp-registry` punya satu file per agent (`claudeAcp`, `copilotAcp`, `devinAcp`, `droidAcp`, `ompAcp`, `opencodeAcp`) | Satu file per provider di `server/drivers/` + registrasi satu baris; driver tak dikenal jadi "unavailable", tidak pernah menjatuhkan fleet | Fhara sudah mendekati pola ini, tetapi quirk per agent masih berupa conditional di `adapter.ts:191-278` (`isDevin`, `isCopilot`, `isClaude`, `factory-droid`, `glm-acp-agent`) | 
| **Observability keputusan** | `decisionTrace.ts`: stage, choice, source, reasonCode, proposedChoice, model, token in/out, decisionId, promptVersion/schemaVersion | Log per keputusan: provider, ok, choice, `pTop`, `margin`, `latencyMs`, `inputTokens`, hash state 16 karakter; eval live 53 pesan berlabel, ambang 0,6; jawaban divalidasi sebelum dipakai | Yang bisa ditambah ke Fhara: `latencyMs`, `stateHash`, dan pTop/margin sebagai field optional (schema additive). Jangan membuat sistem tracing baru: `taskEvents` sudah jadi tempatnya. |
| **Distribusi** | Jalankan dari source; Electron hanya shell dev (`electron/main.cjs` 147 baris); tidak ada installer dan tidak ada `LICENSE` | `.dmg` (Apple silicon + Intel, signed + notarized), `.exe`, `.deb`/`.rpm`/`.AppImage`, `npm -g openmausbot`, `serve` dengan `--tailscale`/`--domain`/`--tunnel`, pairing ponsel lewat QR | Gap produk terbesar Fhara, sama seperti `GAP.MD` dan `GAP-RAKAZO.MD`. Ini keputusan distribusi, bukan kerja fitur. |
| **Setup** | Node 26 + pnpm, deployment Fhara runtime, `FHARA_SERVICE_TOKEN`, `PROVIDER_ENCRYPTION_KEY`, codegen, provider, agent CLI, `pnpm doctor` | Install paket, pilih AI access, tulis `config.json` (0600) atau key di OS store, `openmausbot serve` untuk server | Friksi Fhara lebih tinggi dan itu wajar untuk control plane. Onboarding boleh dipermudah, guard tidak boleh dilonggarkan. |

## Prioritas yang disarankan

1. **P1 — Satu descriptor per engine.** Sekarang menambah agent berarti
   menambah cabang di `packages/provider-acp-registry/src/server/adapter.ts`
   (baris 191-278), bukan satu file. Ambil bentuk `server/contracts.ts` +
   `server/drivers/` milik OpenMausBot: satu descriptor per agent
   (perilaku prompt, normalisasi session, restart, kapabilitas klien), diregistrasi
   di satu tempat. Ini sejalan dengan aturan Fhara sendiri: registry yang
   mendeskripsikan kemampuan, bukan conditional yang tersebar.
2. **P1 — Habiskan sisa word list yang masih memutuskan kind.**
   `packages/worker/src/orchestrator/classifier.ts` masih memakai `CHANGE_VERB`,
   `QUESTION`, `BUG_HUNT`, dan `BUG_SYMPTOM` untuk memutuskan jenis task
   (`TASKS.md:23-25` menandainya belum selesai). Jalur yang sudah benar ada di
   `packages/worker/src/router/semantic.ts`: model membaca, lalu
   `parseIntentResult` memvalidasi enum dan menjepit `confidence` ke 0-1.
   Yang diambil dari OpenMausBot: **kebijakan gagal-terbuka** — bila model tidak
   tersedia, router jatuh ke perilaku sebelumnya tanpa menunda turn, dan setiap
   jawaban divalidasi sebelum dipakai. Fhara sudah punya default read-only
   (`uncertain`), jadi yang perlu ditambah hanya jalur fallback yang tercatat.
3. **P2 — Trace keputusan yang bisa dipakai untuk kalibrasi.** Tambah
   `latencyMs`, `stateHash`, `pTop`/`margin` sebagai field `v.optional` di
   `packages/worker/src/orchestrator/decisionTrace.ts` (schema additive, aturan
   non-negotiable #7), supaya pertanyaan "kenapa agent ini dipilih" bisa dijawab
   dari `taskEvents` tanpa sistem tracing baru. OpenMausBot mencatat ini per
   panggilan; Fhara baru mencatat pilihan dan alasannya.
4. **P2 — Evaluasi berlabel untuk routing.** OpenMausBot punya eval live 53 pesan
   berlabel dengan ambang keputusan; Fhara punya `calibration/` dan skrip
   `eval-classifier.ts`. Samakan bentuknya: satu set berlabel tetap (di-freeze),
   satu ambang yang diukur, dan satu laporan yang menyebut model serta tanggal.
   Tanpa itu, klaim "routing lebih pintar" tidak bisa dibuktikan.
5. **P3 — Jangan ambil distribusi dan app event sekarang.** Installer desktop
   dan connector SaaS adalah keputusan produk (README Fhara menyatakan tidak
   mengirim installer; `AGENTS.md` melarang dependency baru tanpa keputusan
   eksplisit). Catat sebagai keputusan, bukan pekerjaan.

## Batas analisis

- **Dibaca langsung dari OpenMausBot:** `README.md`, `AGENTS.md`, `DESIGN.md`,
  `docs/decision-model.md`, dan commit terakhir `4c16d700` ("Computer use: move the
  bundled Cua Driver to 0.63.3"); struktur direktori tingkat atas, `server/`,
  `src/`, `electron/`, `packages/phone-protocol`, `evals/`, `enterprise/`.
- **Tidak dibaca:** kode sumber OpenMausBot di luar yang dikutip (tidak ada
  clone); `server/drivers/*` hanya dari daftar nama di README; suite test
  OpenMausBot tidak dibaca.
- **Sisi Fhara:** `AGENTS.md`, `README.md`, `TASKS.md`, `GAP.MD`,
  `packages/worker/src/router/semantic.ts`,
  `packages/worker/src/orchestrator/decisionTrace.ts`,
  `packages/worker/src/orchestrator/classifier.ts` (kepala + ekor),
  `packages/provider-acp-registry/src/server/adapter.ts` (grep per-agent),
  `apps/api/functions/scheduledTaskHooks.ts` (kepala),
  `apps/api/functions/lib/webhookVerification.ts`,
  `apps/api/functions/lib/webhookTemplate.ts`,
  `packages/contracts/src/model.ts` (kepala), serta `git log`/`grep` untuk
  jumlah file dan commit (606 commit, 1.940 file TS/TSX, tidak ada `LICENSE`).
- **Tidak dijalankan:** aplikasi, worker, suite test, atau provider live untuk
  kedua proyek. Pernyataan "tidak terlihat" berarti tidak ditemukan pada
  dokumentasi/kode yang ditinjau, bukan bukti bahwa fitur itu tidak ada.
