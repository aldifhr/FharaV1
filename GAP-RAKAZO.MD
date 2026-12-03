# Gap Analysis: Fhara vs Rakazo

**Tanggal snapshot:** 2026-12-02
**Fhara:** checkout lokal pada `main`, commit `13646c799f09f5d2776ad3873f7ee1871df6329c`
**Rakazo:** `elie222/rakazo` upstream `main`, commit `903a9e30ebee14cd70731fdf7d8d4a0c70cf8d51` (5.465 commit, 10,7k star, 1,9k fork, lisensi Apache-2.0)

## Ringkasan

Rakazo bukan pesaing di lapisan yang Fhara bangun. Rakazo adalah produk
**"AI teammate" umum**: satu identitas bot yang persisten, dengan memori,
routine, group chat, integrasi Gmail/Slack/Notion/Linear, voice, dan yang
terpenting **komputer** (browser + terminal + desktop) di server, dipakai lewat
web, Electron, iOS, dan Android. Fhara adalah **control plane untuk coding agent
di repo pengguna**: planner DAG, approval, verifikasi, worktree, PR.

Karena itu perbandingannya bukan "siapa lebih lengkap", melainkan:

- Yang **tidak** dimiliki Rakazo dan tidak perlu dikejar: otoritas CTO tunggal
  (`packages/worker/src/orchestrator/ctoDecision.ts`, `decision.ts`), DAG
  scheduler dengan retry/replan/fix-owner (`scheduler/dagScheduler.ts`,
  `orchestrator/decisionEngine/`), verifikasi hasil, git/PR
  (`packages/worker/src/tools/gitPush.ts`, `githubPr.ts`), dan golden test
  keputusan (`packages/worker/tests/__golden__/decision-engine/`). README,
  `PRODUCT.md`, `AGENTS.md`, dan `docs/` Rakazo yang ditinjau tidak menyebut
  alur diff/PR sama sekali; coding agent muncul hanya sebagai integrasi.
- Yang Rakazo miliki dan Fhara belum: **multi-user dengan batas otorisasi
  nyata**, **komputer agent yang persisten**, **distribusi produk**, dan
  **mekanik kontrol kode yang menjaga batas ukuran file**.

Gap terbesar Fhara tetap sama seperti di `GAP.MD` (distribusi, akses remote,
onboarding). Yang baru dari Rakazo adalah tiga hal yang belum tercatat di
dokumen gap sebelumnya: model otorisasi per-run (bukan per-role), batas
"komputer" sebagai unit isolasi yang dipindah-pindahkan, dan disiplin
"old release keeps running after migrations".

## Perbandingan

| Area | Fhara | Rakazo | Implikasi |
|---|---|---|---|
| **Kategori produk** | Control plane untuk agent coding: tugas → DAG → approval → verifikasi → PR (`README.md:3-19`) | Asisten umum persisten per orang/tim: chat, memori, routine, komputer, integrasi (`README.md`, `VISION.md`) | Bukan produk yang sama. Jangan mengejar parity fitur; ambil mekaniknya, bukan ruang lingkupnya. |
| **Tempat eksekusi** | Di mesin pengguna: agent CLI yang sudah login (Claude, Codex, OpenCode, Copilot, dst., `packages/contracts/src/model.ts`), worktree per task | Di server: runtime Pi di proses API/worker + "komputer" terpisah (Docker, E2B, Daytona, DigitalOcean, Boat, CreateOS) dengan X display, Chrome, terminal, file (`docs/computer-runtime.md`) | Fhara punya akses repo dan kredensial lokal; Rakazo punya isolasi dan mesin yang bisa diakses dari ponsel. Keduanya tidak bisa saling menggantikan. |
| **Apa yang dipegang agent** | 4 tool inti (`read_file`, `write_file`, `run_command`, `web_reach`, `apps/api/functions/lib/toolNames.ts:20-41`) + git/PR/repo/MCP/PTY | Shell penuh di komputer, `read_file`/`list_files`/`write_file`, `open_path`, `launch_app`, `browser_navigate`/`browser_snapshot`/`browser_act`, `enter_computer_mode` | Fhara unggul di intelijen repo (diff, checkpoint, PR), Rakazo unggul di **agent yang bisa melihat dan mengklik layar**. Lihat `GAP-CAPABILITY.MD` §1: itu gap Fhara yang paling mahal. |
| **Approval** | 3 mode `supervised`/`auto_edits`/`full_access` (`lib/permissionModes.ts:21`), default `supervised` (`:50`, dibalik 2026-12-02), reviewer hanya untuk `run_command` di `full_access` (`:102-104`), push/PR selalu bertanya (`:137-139`) | 3 mode Ask/Auto/Never; "Auto" memakai **approval model** untuk semua aksi; Allow/Block per tool/site; spending limit; kartu untuk run tanpa penonton kedaluwarsa 30 menit (`PRODUCT.md` §Approvals) | Konsepnya sama; Rakazo lebih luas (semua aksi) dan default-nya fail-closed. Fhara dulu default-nya paling longgar; sejak 2026-12-02 keduanya fail-closed, jadi prioritas #2 di `GAP-CAPABILITY.MD` selesai. |
| **Delegasi** | DAG subtask dari CTO, fix-owner, replan, per-role permission (`orchestrator/delegation.ts`, `decisionEngine/fixOwner.ts`) | Subagent dengan semantik tertulis: independen, mewarisi konteks/permission/privasi, hasil kembali ke parent, approval tetap terjangkau (`PRODUCT.md` §Subagents) | Fhara lebih ketat di perencanaan; Rakazo lebih eksplisit di **batas kewenangan yang diwariskan**. Lihat §4 di bawah. |
| **Jadwal** | `scheduledTask` dengan interval/fixed_time/once + webhook signature/dedupe (`packages/contracts/src/scheduledTask.ts`); snooze belum tersambung | Routine: di dalam chat atau di sampingnya, yang di samping membaca pesan terakhir, yang menunggu >5 menit diserahkan ke turn berjalan, watch, dan berhenti sendiri pada tanggal akhir (`PRODUCT.md` §Routines) | Rakazo memecahkan masalah yang belum ada padanannya di Fhara: routine yang harus tetap jalan saat bot sibuk. |
| **Memori** | Full-text search tanpa embedding (`lib/memoryRecall.ts`), memorySuggestions, roleMemory | Memori per bot (isolated) atau dipool secara eksplisit (shared) per Space; memori bukan permission (`PRODUCT.md` §Memory) | Rakazo punya pembatas akses memori yang tegas (Space). Fhara belum punya batas itu karena belum multi-user. |
| **Otorisasi** | Tanpa tabel `users`; `access.ts` membuka proyek tanpa owner (single-user lokal) | Better Auth + Space sebagai batas otorisasi, RLS lewat ekstensi Prisma, enkripsi konten, `RAKAZO_ADMIN_EMAILS` (`AGENTS.md`, `PRODUCT.md` §Account defaults) | **Gap struktural terbesar Fhara.** Setiap rencana remote/mobile mustahil tanpa ini lebih dulu. |
| **Observability** | `taskEvents` + `lifecycleHistory`, audit chain (`lib/auditChain.ts`), accessLog | Log/trace/security event terdokumentasi (`docs/self-host-observability.md`), audit log dengan retensi + SIEM, `computer.command` sebagai feed aktivitas, event `screen.proxy.*` | Keduanya memakai satu tempat kejadian, bukan sistem tracing baru. Rakazo menambah **diagnostik koneksi layar** dan **laporan diagnostik CLI tanpa rahasia**. |
| **Distribusi** | Jalankan dari source; Electron hanya shell opsional; tanpa installer, mobile, lisensi (`README.md:8-10,75-85`) | Image `ghcr.io` + satu skrip installer, cloud-init, Railway/Render, Kubernetes, Electron, iOS App Store + Play, web, 17 bahasa UI | **Gap produk terbesar** (sama dengan `GAP.MD` P1). Rakazo menunjukkan bentuknya, bukan sekadar bahwa itu mungkin. |
| **Disiplin rekayasa** | `check:changed`, knip, lint ratchet, module-naming, test-hygiene, 50+ golden test keputusan; budget kode sudah merah, 351 temuan hardcoded | Check mekanis di `scripts/checks/`: folder ≤40 file, file ≤1.000 baris, budget bundle startup, larangan `setTimeout` di komponen, larangan eval bergrading kata kunci, migrasi `-- deferred`, plus `pnpm checks` sebelum push | Fhara lebih dalam di test keputusan; Rakazo lebih ketat di **ukuran file dan eval**. Dua-duanya menulis aturan yang sama dua kali (aturan + check); Fhara belum punya check untuk sebagian besar aturannya. |
| **Skala kode** | 2.325 file terlacak, ~411k baris TS/TSX (tanpa `_generated`), 642 file test | ~50 MB TypeScript + Swift/Kotlin/PLpgSQL/Astro; 236 MB checkout | Tidak sebanding: Rakazo punya tiga surface native dan 5.465 commit. Bandingkan keputusan, bukan ukuran. |

## 1. Di mana keduanya bertemu

Beberapa keputusan Fhara dan Rakazo sampai pada jawaban yang sama dari arah
berbeda. Ini argumen bahwa keputusan Fhara benar, dan tempat Fhara sudah setara
atau lebih maju:

- **Frontend menyatakan niat, backend memiliki eksekusi.** Rakazo: "Frontends
  express intent and render state while the backend owns orchestration,
  authorization, validation, retries, recovery, and provider translation"
  (`VISION.md`). Fhara: worker memiliki plan, approval, budget, lifecycle
  (`packages/worker/AGENTS.md`). Sama.
- **Tidak ada polling klien, satu stream, re-read saat reconnect.** Rakazo:
  "Clients never poll for data. They read once, then re-read when the server
  signals a change over the app's one live HTTP stream" (`AGENTS.md`). Fhara:
  `relay.ts`, `eventResume.ts`, `useSequencedEvents.ts`. Sama arah.
- **Prefix prompt harus byte-identik, yang berubah per panggilan ditaruh di
  ekor.** Rakazo: "Keep the cached prefix stable: add nothing that varies per
  run or per request … put it later in the context instead" (`AGENTS.md`).
  Fhara: `apps/api/functions/lib/assemblePrompt.ts:1-9` (stable → history →
  volatile) plus `stablePrefixHash` (`:79-82`) dan throttle 10 menit untuk baris
  waktu (`packages/worker/src/context/timeContext.ts`). **Fhara sudah setara,
  bahkan punya pengukuran hash yang Rakazo tidak sebut.**
- **Provider di balik kontrak netral, dengan conformance test offline.** Rakazo:
  `SandboxProvider` contract + fake provider + conformance test
  (`docs/computer-runtime.md` §Verification), "shared code never branches on a
  provider id" (`AGENTS.md`). Fhara: registry agent + `provider-acp`/
  `provider-opencode` + `packages/provider-testing`. Sama.
- **Keputusan dinilai LLM dengan rubrik, bukan daftar kata kunci.** Rakazo:
  "do not grade free-form prose with keyword lists, regexes, or exact wording"
  (`AGENTS.md`). Fhara: aturan "No regex / never decide from the user's words"
  (`AGENTS.md`). **Aturan sama; Rakazo menegakkannya dengan check
  `no-keyword-graded-evals`, Fhara mencatat 351 pelanggaran di
  `inventory-hardcoded.ts`.** Perbedaan yang menentukan adalah penegakan.
- **Migrasi harus tetap kompatibel dengan rilis sebelumnya.** Rakazo: deploy
  menjaga rilis lama tetap jalan setelah migrasi, drop kolom lewat migrasi
  `-- deferred`, kolom yang di-drop harus nullable/default lebih dulu
  (`AGENTS.md`). Fhara: "Schema changes are additive and reversible in
  practice" (`AGENTS.md` non-negotiable 7) — **tanpa mekanisme deferred dan
  tanpa jendela rilis lama**. Ini ambil-alih yang murah.
- **Identitas eksekusi, bukan label.** Rakazo: model dan thinking level milik
  bot dan mengubah perilakunya (`PRODUCT.md` §Conversation). Fhara: role yang
  dipilih harus menjadi execution owner, bukan hanya nama tampilan
  (`AGENTS.md` §4). Sama.

## 2. Di mana Fhara unggul dan tidak boleh ditukar

- **Satu otoritas perencanaan.** Rakazo tidak punya planner, tidak punya DAG,
  dan secara eksplisit menolak menjadi workflow builder (`VISION.md` §Scope).
  Kolaborasi antar-bot-nya bersifat percakapan: masukkan bot ke grup dan
  @mention, lalu "they split the work, check each other, and report back"
  (`README.md`). Itu kolaborasi yang muncul, bukan rencana yang bisa diperiksa.
  Fhara punya `ExecutionPlan` yang bisa divalidasi (`planValidator.ts`),
  dijadwalkan (`dagScheduler.ts`), dan dipulihkan. Jangan ganti dengan
  delegasi bebas.
- **Verifikasi sebagai syarat selesai.** `verification.ts`, `verifyLoop.ts`,
  `qaWarrant.ts`, `settleCompleted.ts`. Rakazo memverifikasi **dirinya
  sendiri** di level infrastruktur (conformance test provider, replay
  deterministik), tapi tidak punya konsep "hasil kerja task ini terbukti".
  `VISION.md` justru menyebut masalah sebaliknya: "Useful work lands in the
  destination where it belongs instead of ending as an unsupported claim in
  chat." Fhara sudah memecahkan itu; Rakazo mendokumentasikannya sebagai
  prinsip.
- **Git, diff, approval perubahan, dan PR.** `gitDiff.ts`, `gitCheckpoint.ts`,
  `changeset.ts`, `githubPush.ts`, `pullRequests.ts`, `prFeedback.ts`,
  `lineComments.ts`. Tidak ada padanannya di Rakazo yang ditinjau.
- **Gate sebelum panggilan LLM.** `orchestrator/budget.ts` + gate pra-panggilan
  (`AGENTS.md` non-negotiable 6). Rakazo punya spending limit dan kredit model,
  tetapi tidak mendokumentasikan gate yang berjalan sebelum request.
- **Terminal task yang tidak bisa diubah.** `orchestration.completeTask`
  menolak completion yang terlambat (`AGENTS.md` non-negotiable 3). Rakazo
  menyelesaikan masalah serupa dengan lease (`withLease`, "a check rejects new
  lease, claim or attempt columns"), tetapi tidak punya aturan "status terminal
  menolak hasil terlambat" yang bisa dikutip.
- **Approval sebagai baris yang tercatat, bukan yang dilewati.**
  `decidedBy: "auto"` + audit row (`lib/permissionModes.ts:18-20`). Rakazo
  menyebut "an approval model" tanpa menyatakan bahwa keputusan otomatis tetap
  dicatat sebagai approval. Fhara lebih ketat; jangan longgarkan.

## 3. Yang layak diambil dari Rakazo

### 3.1 Kewenangan mengikuti asal run, bukan hanya role (P2)

`docs/fleet-management.md` §"Which runs can use the bot management tools"
membatasi tool manajemen bot pada run yang **dimulai pengguna**: pesan di app,
chat app tertaut, follow-up, akhir panggilan, atau routine milik pengguna. Run
yang dimulai bot lain, orang lain, spawn, tiket, atau webhook **tidak boleh**
memakainya, dan subagent tidak mendapatkannya sama sekali. Switch-nya diperiksa
ulang **setiap kali tool dipanggil**, jadi mematikannya berlaku seketika.

Fhara punya `orchestrator/ownership.ts`, `loadAwareRouting.ts`, dan
`delegation.ts`, tetapi kewenangan subtask hari ini mengalir dari role dan
permission task, bukan dari **siapa yang memulai run**. Ambil aturannya:
sebuah subtask atau run yang dipicu webhook/scheduled task/orang lain tidak
memperoleh kewenangan yang tidak dimiliki pemicunya, dan pengecekan dilakukan
saat tool dipanggil, bukan hanya saat plan dibuat.

Pengukuran selesai: test yang membuat scheduled task dengan role `lead`, lalu
membuktikan `git_push` ditolak karena pemicunya bukan pengguna.

### 3.2 Kartu approval yang menolak jika target berubah (P2)

`docs/fleet-management.md` §Approval: jika instruksi, model, atau thinking
level bot berubah saat kartu menunggu, menyetujui **tidak** menimpa perubahan
itu; bot harus bertanya lagi. Dan "if the request cannot be shown whole on the
card, it is refused instead of cut off".

Fhara sudah punya `lib/approvalFingerprint.ts` dan `approvalFingerprint.test.ts`,
jadi mekanismenya ada. Yang perlu diperiksa: apakah semua jenis approval
memakai fingerprint itu, dan apakah apply yang berubah setelah kartu tampil
benar-benar **ditolak**, bukan digabung. Aturan kedua (kartu harus utuh atau
ditolak) belum tampak di Fhara dan murah untuk ditambahkan ke render kartu.

### 3.3 Run tanpa penonton tetap memberitahu, lalu kedaluwarsa (P2)

`PRODUCT.md` §Approvals: run yang tidak ditonton (routine, webhook, tiket, bot
lain) tetap memposting kartu dan memberi notifikasi; jika tidak ada jawaban
dalam 30 menit, kartu kedaluwarsa dan aksinya tidak dijalankan. Juga: "A
pending question or approval card never blocks a chat."

Fhara punya `taskWaiting.ts`, `automationHold.ts`, `taskWatchdog.ts`, dan
`lib/questionPolicy.ts`, tetapi jalur "kartu tidak dijawab → kedaluwarsa →
aksi dibatalkan dengan alasan yang tercatat" perlu dipastikan ada dan tercatat
di `taskEvents`, bukan hanya menggantung sampai restart.

### 3.4 Agent yang bisa melihat hasil kerjanya (P2, sudah tercatat)

`GAP-CAPABILITY.MD` §1 #4: QA memotret layar tetapi agent tidak pernah bisa
melihatnya. `docs/computer-runtime.md` menunjukkan bentuk lengkapnya:
`browser_snapshot` mengembalikan teks halaman terbatas plus ≤80 elemen
interaktif dengan ref, `browser_act` memeriksa ulang setiap ref terhadap
snapshot baru tepat sebelum bertindak, screenshot identik berurutan tidak
dikirim ulang, dan `request_takeover` dipakai saat perlu login/2FA/CAPTCHA oleh
manusia.

Ini bukan alasan membangun komputer penuh. Yang bisa diambil sekarang: tool
`view_image` untuk membaca screenshot QA (`execution/qa.ts`) sebagai image part,
serta aturan "jangan ulangi aksi visual yang tidak mengubah frame".

### 3.5 Distribusi: satu jalur pasang, bukan satu repo (P1)

`docs/self-host.md` menunjukkan bentuk yang bisa ditiru tanpa menyalin
produknya: image yang dipublikasikan per rilis multi-arch, satu skrip installer
yang membuat `.env` dengan rahasia acak dan tidak menimpanya saat dijalankan
ulang, `--prepare-only` untuk menyunting sebelum start, jalur cloud-init,
template Railway/Render, dan satu perintah `admin` di dalam container untuk
operasi yang butuh shell. Untuk Fhara, padanannya adalah satu
`install`/`pnpm dev` yang menulis `.env` dengan `FHARA_SERVICE_TOKEN` dan
`PROVIDER_ENCRYPTION_KEY` acak, lalu `pnpm doctor` yang memeriksa semuanya.

### 3.6 Ratchet ukuran file dan eval (P3)

Rakazo menegakkan "folder holds at most 40 code files" dan "a source file has
a 1.000-line limit" lewat `scripts/checks/`. Fhara punya masalah yang sama
dan tidak punya check-nya: `check:budget` sudah merah dengan 7 file di atas
baseline (`orchestration.ts` 3.083 baris, `schema.ts` 2.233, `chat.ts` 1.720,
`agentExecutor.ts` 2.546). Ratchet dengan baseline hanya bisa menyusut adalah
jalan keluar yang paling murah, dan Rakazo membuktikan mekanismenya bekerja
pada repo sebesar itu.

### 3.7 `-- deferred` untuk drop kolom (P3)

Aturan Rakazo: deploy menjaga rilis lama tetap jalan setelah migrasi, jadi drop
kolom ditulis sebagai migrasi yang ditahan satu kali jalan. Fhara menyatakan
schema change harus additive (non-negotiable 7) tetapi tidak punya mekanisme
untuk menahan drop. Satu penanda migrasi plus satu test yang memastikan kode
versi lama masih bisa membaca schema baru menutup janji itu.

## 4. Yang tidak layak diambil

- **Routine sebagai prompt terjadwal.** `PRODUCT.md` §Routines menjadikan
  routine sebagai "scheduled prompts". Fhara punya `scheduledTask` dengan
  webhook, signature, dan dedupe; jangan turun ke prompt bebas.
- **Group chat, voice, pages, katalog integrasi, komputer penuh.** Itu ruang
  lingkup asisten umum. Fhara tidak punya agen yang perlu menjawab email atau
  membangun dashboard.
- **Antrian hanya sebagai cadangan.** `AGENTS.md` Rakazo melarang pekerjaan
  menunggu antrian atau slot worker: "Work starts at once, in the process that
  already has it … The queue is only the durable backup." Fhara justru
  queue-first (`claimQueue.ts`, `taskPool.ts`, lease fencing). Ini perbedaan
  sadar dengan trade-off nyata: model Rakazo menurunkan latensi dan head-of-line
  blocking di satu mesin; model Fhara memungkinkan beberapa mesin worker,
  fencing, dan pemulihan setelah crash. **Pertahankan model Fhara**, tetapi
  ambil detailnya: job key per task untuk urutan per-key, `run-at` = deadline
  attempt, hapus job saat sukses, dan `wakeRun` untuk memulai lebih awal.
- **Satu thread abadi per bot.** Rakazo membuat internal run sebagai detail
  implementasi (`PRODUCT.md` §Conversation). Fhara justru mengekspos task,
  subtask, dan attempt karena itulah bukti yang diperiksa pengguna. Jangan
  sembunyikan.
- **Model yang di-hardcode di jalur agent.** Rakazo mem-pin katalog model ke
  paket Pi dan menguji ketersediaannya (`pi-catalog-availability.test.ts`,
  `pi-current-models.test.ts`). Fhara sudah benar: model dari registry, bukan
  dari jalur agent.

## 5. Prioritas yang disarankan

| # | Prioritas | Alasan | Ukuran selesai |
|---|---|---|---|
| 1 | Jalur distribusi yang bisa dipakai orang lain: satu installer + image, `doctor` yang menulis rahasia acak | `GAP.MD` P1; Rakazo membuktikan bentuknya | clone bersih → satu perintah → app jalan; `doctor` tidak pernah mencetak rahasia |
| 2 | Multi-user + batas otorisasi sebelum akses remote/mobile apa pun | Tanpa tabel `users` dan RLS, `owner-less = open` tidak boleh diekspos | dua akun tidak bisa saling membaca task; test akses lintas akun |
| 3 | Fail-closed pada hal yang sudah dua sumber kebenaran: default permission ke `supervised` (#2) — selesai 2026-12-02; `web_reach` sudah diberikan hanya ke role `growth` (`lib/roles.ts:284`) | Rakazo memilih default fail-closed secara eksplisit; Fhara default-nya dulu paling longgar | test: thread baru tanpa pilihan → `supervised`; scheduled run tanpa pick → `supervised` (`scheduledTasks.test.ts`) |
| 4 | Kewenangan mengikuti asal run + kartu approval yang menolak target yang berubah | Rakazo (`docs/fleet-management.md`); Fhara punya `approvalFingerprint` tetapi belum tentu dipakai semua jenis | test: scheduled task `lead` ditolak `git_push`; apply yang berubah setelah kartu ditolak |
| 5 | Agent bisa melihat screenshot (`view_image`) | Satu-satunya gap yang membuat loop perbaikan visual buta | run dengan screenshot → pesan agent menyebut path/gambar; test pada `qa.ts` |
| 6 | Ratchet ukuran file + migrasi `-- deferred` | Kembalikan `check:budget` ke hijau secara struktural dan menutup janji non-negotiable 7 | `pnpm check:guards` hijau; baseline hanya bisa menyusut |

## 6. Arah produk

Jangan mengejar Rakazo. Rakazo kuat pada **"agent yang punya tempat tinggal"**
— identitas, memori, routine, komputer, dan aplikasi di semua perangkat. Fhara
kuat pada **"pekerjaan yang terbukti"** — siapa mengerjakan apa, dengan izin
apa, dan bagaimana hasilnya diverifikasi.

Yang perlu diambil dari Rakazo adalah **mekanik yang menjaga batas**: kewenangan
yang mengikuti asal run, kartu yang menolak target yang berubah, fail-closed
pada token dan sandbox, workspace yang dipertahankan di batas run, dan ratchet
yang menjaga kode tetap bisa dibaca. Yang tidak perlu ditiru adalah
**permukaan produknya**: group chat, voice, pages, katalog integrasi.

Satu hal yang Rakazo punya dan Fhara tidak, dan yang layak dipertimbangkan
lebih serius daripada fitur apa pun di atas: **agent yang bertahan setelah
pekerjaan selesai**. `VISION.md` Rakazo menyebut satu hal yang harus dimiliki:
"the durable home in which each AI teammate's identity, conversation, memory,
routines, and computer remain available over time." Fhara's worktree adalah
rumah sementara per task. Jika Fhara ingin diakses dari ponsel, ia butuh tempat
kerja yang bertahan — dan itu, bukan UI mobile, yang sebenarnya menjadi
pekerjaan besar.

## 7. Batas analisis

- **Dibaca langsung dari Rakazo:** `README.md`, `VISION.md`, `PRODUCT.md`,
  `AGENTS.md`, `DESIGN.md`, `docs/computer-runtime.md`,
  `docs/fleet-management.md`, `docs/self-host.md`, satu commit terakhir
  (`903a9e30`, "Update Pi to 1.7.0 …"), isi `packages/` (14 paket), dan
  statistik repo/`languages`.
- **Tidak dibaca:** kode sumber Rakazo selain yang dikutip (tidak ada clone),
  `packages/core/src` dan `packages/adapters/src/**` (hanya nama folder),
  dokumen self-host lainnya (`self-host-production`, `-backups`,
  `-observability`, `-billing`, …) hanya dirujuk lewat indeks `docs/self-host.md`.
- **Sisi Fhara:** `AGENTS.md`, `README.md`, `GAP.MD`, `GAP-CAPABILITY.MD`,
  `apps/api/functions/lib/{toolNames,permissionModes,assemblePrompt}.ts`,
  `packages/worker/src/context/timeContext.ts`, `git ls-files` untuk jumlah
  file/baris (411.625 baris TS/TSX tanpa `_generated`, 2.325 file, 642 file
  test, `packages/worker/src` 54.977 baris, `apps/api/functions` 99.309,
  `apps/web` 45.585).
- **Tidak dijalankan:** aplikasi, worker, suite test, atau provider live untuk
  kedua proyek. Pernyataan "tidak terlihat" berarti tidak ditemukan pada
  dokumentasi/kode yang ditinjau, bukan bukti bahwa fitur itu tidak ada.
