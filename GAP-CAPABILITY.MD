# Gap Kapabilitas Fhara: fitur, tool, permission, orchestrator

**Tanggal snapshot:** 2026-12-07
**Sumber:** pembacaan kode di checkout ini (`main`), bukan benchmark runtime.
Setiap klaim di bawah menunjuk path; "tidak ada" berarti hasil pencarian di repo
ini nol, bukan bukti bahwa hal itu mustahil.

Dokumen ini melengkapi `GAP.MD` (vs T3 Code, fokus distribusi dan akses remote)
dan `GAP-THREADBEAR.MD` (fokus lapisan turn → user). Yang dibahas di sini adalah
**isi mesinnya**: tool yang benar-benar dipegang agent, permission yang menegaknya,
dan keputusan yang diambil orchestrator.

## Ringkasan

Fhara sudah kuat di lapisan yang paling mahal dibangun: satu otoritas CTO, DAG
scheduler dengan retry/replan/fix-owner, approval gate, budget gate sebelum
panggilan LLM, worktree isolation, checkpoint, dan 50+ golden test keputusan
(`packages/worker/tests/__golden__/decision-engine/`). Gap yang tersisa bukan
"belum ada orkestrasi", melainkan:

1. **Agent terlalu buta alat** — 4 tool inti, tanpa browser, tanpa gambar, tanpa
   intelijen kode.
2. **Permission punya dua sumber kebenaran** dan satu jalur (`web`) yang mati.
3. **Sandbox OS hanya ada di Linux**, jadi di macOS (mesin pengembangan ini)
   perintah agent berjalan tanpa sandbox.
4. **Beberapa kontrak sudah ditulis tapi belum tersambung** (snooze, secret
   request, relay/share remote).
5. **Kualitas permukaan masih bocor** — 16 test handoff gagal, ratchet budget
   merah, beberapa alur UI belum punya komponennya.

## 1. Tool yang dipegang agent

| Yang ada | Bukti |
| --- | --- |
| Tool yang bisa diberikan ke agent: `read_file`, `write_file`, `run_command`, `web_reach` | `apps/api/functions/lib/toolNames.ts:20-42` |
| Tool ter-governance lain di registry: `github_*`, `past_work`, `tool_search`/`tool_describe`/`tool_call` | `packages/worker/src/governance/registry.ts`, `packages/worker/src/tools/toolLoop.ts` |
| Tool internal turn: `show_options`, `design_lookup` | `packages/worker/src/execution/agentExecutor.ts:458` |
| MCP server sebagai sumber tool eksternal, dengan matriks per-role | `packages/worker/src/mcp/registry.ts`, `packages/worker/src/mcp/permissions.ts` |

**Yang belum ada**

- **Browser untuk agent pelaksana.** Chromium sudah dipakai, tapi hanya oleh QA
  dan render opsi (`packages/worker/src/execution/qa.ts:9,299-319`,
  `packages/worker/src/review/render.ts`). Agent yang menulis UI tidak bisa
  membuka aplikasinya sendiri, mengklik, atau memotret hasil kerjanya; ia harus
  menunggu QA dan menerima hasilnya sebagai teks.
- **Membaca gambar.** `packages/worker/src/tools/readFile.ts` mengembalikan teks.
  Screenshot QA (`qa.ts:740-743`) tidak pernah bisa "dilihat" agent, sehingga
  loop perbaikan visual selalu buta.
- **Intelijen kode (LSP/simbol).** Yang ada pencarian leksikal dan PageRank:
  `packages/worker/src/tools/workspaceIndex.ts`,
  `packages/worker/src/execution/repoMap.ts`,
  `packages/worker/src/utils/pagerank.ts`. Tidak ada goto-definition,
  find-references, atau type diagnostics.
- **Retrieval semantik.** Memori di-recall dengan full-text search, bukan
  embedding (`apps/api/functions/lib/memoryRecall.ts:1-8`, eksplisit "no
  embeddings").
- **Apply patch sebagai operasi pertama.** Edit masuk lewat blok teks
  (`packages/worker/src/utils/editBlocks.ts`,
  `packages/worker/src/utils/editReplacers.ts`), bukan patch yang bisa gagal
  secara atomik.
- **Tool bertanya ke user di tengah run.** Pertanyaan adalah aksi decision
  engine (`ask-user-pause`), bukan tool yang bisa dipanggil agent kapan saja.
- **Kartu permintaan secret.** `packages/contracts/src/secretRequest.ts` dan
  `secretReference.ts` ada, nol pemakaian di `apps/` maupun `packages/worker`.
- **Web research benar-benar mati untuk 8 role bawaan** — lihat bagian 2.
- **Tool eksternal tulis.** Agent Reach read-only dan channel publik saja
  (`packages/worker/src/tools/agentReach.ts:1-60`); tidak ada aksi menulis ke
  layanan luar selain lewat MCP dan GitHub.

## 2. Permission

| Yang ada | Bukti |
| --- | --- |
| Tiga mode: `supervised`, `auto_edits`, `full_access` | `apps/api/functions/lib/permissionModes.ts:17-20` |
| Matriks per role: `read`, `write` (bisa glob path), `shell` (`none`/`allowlist`/`verify`), `web`, `push`, `options` | `apps/api/functions/lib/roles.ts:144,164,184,203,222,241` |
| Broker satu titik keputusan: `allow` / `ask` / `deny` untuk `apply_changes`, `git_push`, `run_command`, `merge_pr` | `apps/api/functions/permissionBroker.ts:32-35` |
| Approval baris per argv persis, plus aturan "Always allow" per proyek | `apps/api/functions/commandApprovals.ts`, `lib/commandRules.ts` |
| Reviewer otomatis untuk perintah di `full_access` (D7) | `apps/api/functions/lib/autoReview.ts` |

**Yang belum ada atau tidak konsisten**

- **Dua sumber kebenaran untuk akses web.** UI menawarkan `web_reach` sebagai
  `supportedTools` (`toolNames.ts:36-40`), tetapi apakah tool itu diberikan
  diputuskan oleh `permissionsForAgent(...).web`
  (`packages/worker/src/utils/rolePolicy.ts:24-27`,
  `packages/worker/src/execution/agentExecutor.ts:384`), dan **tidak satu pun
  dari 8 role bawaan punya `web: true`**. Artinya `web_reach` hanya hidup untuk
  agent custom yang namanya tidak ada di registry. Ini gap fungsional sekaligus
  jebakan UX.
- **Default mode dulu yang paling longgar — sudah dibalik.** `DEFAULT_PERMISSION_MODE`
  sempat `full_access` (`apps/api/functions/lib/permissionModes.ts:48-50`), jadi
  thread yang belum memilih langsung meng-approve segalanya kecuali push/PR, dan
  scheduled run / issue intake mewarisinya tanpa ada yang menonton. Sejak
  2026-12-02 default-nya `supervised`; pilihan eksplisit thread, proyek, dan
  `target.permissionMode` pada scheduled task tetap menang.
- **Tidak ada grant berbatas waktu.** "Always allow" berlaku per argv persis
  untuk proyek, tanpa TTL, tanpa "sesi ini saja", tanpa allowlist wildcard.
- **Tidak ada kebijakan egress per proyek.** Yang ada `urlGuard` menolak host
  privat/loopback/metadata (`packages/worker/src/tools/urlGuard.ts`); tidak ada
  daftar host yang diizinkan/dilarang per proyek atau per agent.
- **Sandbox OS hanya Linux.** `packages/worker/src/tools/osSandbox.ts:2,79-83`
  memakai `bwrap`; di macOS dan Windows `SANDBOX_MODE` tak diset resolusi ke
  `off` (`README.md:83-85`). Di mesin ini perintah agent berjalan tanpa
  sandbox OS dan hanya bergantung pada L2 shell guard + approval.
- **Tidak ada multi-user.** Tidak ada tabel `users` di
  `apps/api/functions/schema.ts`; otorisasi proyek "owner-less = terbuka" untuk
  mode single-user lokal (`apps/api/functions/access.ts`). Tidak ada undangan,
  tim, atau pemisahan hak antar manusia.
- **MCP tulis default tertutup** dan hanya lewat pipeline `code_change`
  (`packages/worker/src/mcp/permissions.ts:1-14`) — ini keputusan desain yang
  baik, tapi berarti MCP tidak bisa dipakai untuk operasi tulis ter-approve di
  luar diff file.

## 3. Orchestrator

Kuat dan tidak perlu diganti: `packages/worker/src/orchestrator/orchestrator.ts`,
`decisionEngine/` (fix-owner, objective, replan, retry, overrides, stageOrder),
`scheduler/dagScheduler.ts`, `services/runner/` (resume, terminal, settle,
checkpoint), `orchestrator/budget.ts`, lease fencing
(`apps/api/functions/taskLease.test.ts`, `regressLeaseFencing.test.ts`).

**Yang belum ditutup**

- **Reviewer belum dijamin beda provider/model dari eksekutor.**
  `apps/api/functions/reviewer.ts` mengambil dari provider pool
  (`loadProviderPool`) tanpa aturan "harus provider lain". Ini butir P2 di
  `GAP-THREADBEAR.MD:44` dan masih terbuka.
- **Compaction dipicu ukuran, bukan "thread dingin".** Yang ada
  `packages/worker/src/context/compaction.ts` dan `overflowRecovery.ts`; belum
  ada pemicu "konteks besar + idle lama" (GAP-THREADBEAR.MD:45).
- **Tidak ada check gate sebelum scheduled run.** Kontrak
  `packages/contracts/src/scheduledTask.ts` punya interval/fixed_time/once,
  webhook dengan signature/dedupe/coalesce/filter, tapi tidak ada perintah cek
  pra-run yang melewati LLM bila tidak ada yang baru.
- **Snooze belum tersambung.** Field `snoozedUntil`, `snoozedAt`,
  `lastSnoozeWakeAt` dan event `thread.snoozed`/`thread.unsnoozed` ada di
  `packages/contracts/src/orchestrationV2.ts`, pemakaian di `apps/` dan
  `packages/worker` nol (`grep snooze` kosong).
- **Bentuk pertanyaan masih satu string.** `tasks.pendingQuestion` +
  `tasks.pendingOptions: string[]`
  (`apps/api/functions/schema.ts:450,456`); belum ada beberapa ask sekali jalan
  dengan konsekuensi per jawaban (butir P1 di `GAP-THREADBEAR.MD:89`).
- **Tidak ada librarian** (penempatan proyek/brief yang mengusulkan sendiri):
  `grep -i librarian` nol di `apps/` dan `packages/`.
- **Tidak ada highlights per task** dan tidak ada follow-up dari
  `taskBriefs.nextStep`/`openQuestions`; datanya ada, UI-nya belum
  (`GAP-THREADBEAR.MD:144,231`).
- **Sisa utang yang masih tercatat:** bridge OpenCode default (cancellation,
  lease fencing, integrasi fake server) belum selesai
  (`TASKS.md:182`), dan `chatHandoffTools.test.ts` gagal 16 di HEAD
  (`TASKS.md:126-129`).
- **Aturan hardcoded masih besar dan terukur:** `inventory-hardcoded.ts`
  melaporkan 351 temuan intent (292 regex, 38 wordlist, 21 const) di
  `apps/api/functions` + `packages/worker` (`TASKS.md:79-88`), termasuk daftar
  frasa yang memulai task, `CAPABILITY_QUESTION`, basis regex
  `classifyCommand`, dan detektor run-command yang diduplikasi
  (`apps/api/functions/lib/chat/runRequest.ts` mencerminkan worker). Ini
  bertabrakan langsung dengan aturan "no hardcoded routing".

## 4. Fitur produk dan distribusi

- **Tidak ada installer, paket, atau CLI.** `README.md:8-10,75-85`; `packages/`
  tidak punya paket CLI. Electron hanya shell opsional
  (`electron/main.cjs`).
- **Tidak ada akses remote.** `packages/contracts/src/relay.ts`,
  `relayClient.ts`, `guestShare.ts`, `guestStream.ts`, `remoteAccess.ts`,
  `environmentHttp.ts` ada, nol pemakaian di `apps/` dan `packages/worker`.
  Tidak ada share link read-only, tidak ada akses ponsel.
- **Notifikasi hanya di dalam aplikasi.** `apps/api/functions/inbox.ts`
  menggabungkan approval, push, PR, pertanyaan agent, dan task gagal 7 hari;
  tidak ada kanal keluar (email/push/Slack/Telegram) — yang ada hanya webhook
  keluar untuk scheduled task (`apps/api/functions/lib/webhookTemplate.ts`).
- **Tidak ada layar mobile/responsive-first.** `apps/web` adalah SPA desktop
  dengan `TaskBoard` yang perbaikannya masih berjalan (`TASKS.md:214-219`).
- **Tidak ada lisensi** (`README.md:109-113`), sementara banyak kode pihak
  ketiga diatribusikan di `THIRD_PARTY_NOTICES.md`.
- **Bahasa UI belum disapu**: aturan repo meminta copy Inggris tetapi menyebut
  string Indonesia masih tersisa (`AGENTS.md` bagian Communication).

## 5. Permukaan web yang belum punya komponennya

Tercatat dan belum dicentang di `TASKS.md`:

- Komponen review diff bersama yang memakai old/new tersimpan dan lazy-load,
  dipakai di approval card dan preview inbox, plus tombol "Review diff" yang
  benar-benar membuka tab Changes (`TASKS.md:206-209`).
- Thread Information panel (peserta, status eksekusi) — masih di header
  (`TASKS.md:292`).
- Archive gate dengan konfirmasi eksplisit untuk "Still open"; sekarang kartunya
  read-only dan tidak memblokir `done` (`TASKS.md:602-603`).
- Opsi visual: belum ada kanvas perbandingan berkolom
  (`GAP-THREADBEAR.MD:43`).

## 6. Utang teknis yang menghalangi penilaian jujur

- `check:budget` sudah merah: 7 file di atas baseline, termasuk `chat.ts` dan
  `schema.ts` (`TASKS.md:294-296`). File terbesar: `orchestration.ts` 3081
  baris, `schema.ts` 2231, `chat.ts` 1671.
- Banyak test api gagal pre-existing di tree ini (`chatContinue`,
  `chatToolLeak`, `chatRepoGrounding`, `chatNightE2e`, `chatWriteOffer`,
  `chatLive4`, `chatQuote`, `personalChat`, `personalReply`,
  `chatHandoffTools`), dan suite worker gagal di kasus yang `git init` temp dir
  (`TASKS.md:66-69,156-159`). Selama ini merah, "hijau" tidak bisa dipakai
  sebagai bukti regresi.
- README menyatakan suite worker punya kegagalan khusus Windows yang sudah ada
  (`README.md:79`).
- Playwright dan test provider live sengaja di luar suite default
  (`AGENTS.md`), jadi CI tidak pernah membuktikan UI berjalan.

## Prioritas yang saya sarankan

| # | Prioritas | Alasan | Ukuran selesai |
| --- | --- | --- | --- |
| 1 | Nyalakan `web_reach` untuk role yang memang berhak (atau hapus dari `AGENT_TOOL_OPTIONS`) | Satu baris kebijakan menutup tool yang sudah dibangun dan sudah punya guard URL | test: role `growth`/agent custom boleh `web_reach`, `cto` tidak; tidak ada dua sumber kebenaran |
| 2 | Balik default permission ke `supervised` (atau minta konfirmasi saat thread memilih `full_access`) — selesai 2026-12-02 | `full_access` hari ini adalah default, bukan pilihan sadar | test: thread baru tanpa pilihan berjalan `supervised` |
| 3 | Sandbox tulis di macOS (seatbelt/`sandbox-exec`) atau setidaknya fail-closed ketika `bwrap` tidak ada di platform yang didukung | Di mesin ini tidak ada sandbox OS sama sekali | test: `SANDBOX_MODE=workspace-write` di macOS tanpa sandbox → error, bukan `off` diam-diam |
| 4 | Beri agent kemampuan melihat hasil kerjanya: screenshot QA bisa dibaca (image part atau tool `view_image`) | Loop perbaikan visual sekarang buta; QA hanya mengirim teks | test: run dengan screenshot menghasilkan pesan agent yang menyebut path gambar |
| 5 | Sambungkan kontrak yang sudah ada tapi menganggur, urut dari termurah: snooze → follow-up brief → check gate scheduled task → secret request | Nol biaya desain, sudah ada kontrak dan test harness | per butir: test yang gagal pada kode lama |
| 6 | Kembalikan suite ke hijau (minimal `chatHandoffTools` dan `check:budget`) sebelum menambah fitur | Tanpa baseline hijau, setiap perubahan berikutnya tidak terbukti | `pnpm check:changed` bersih pada tree baru |

## Batas analisis

- Dibaca langsung: `apps/api/functions/{toolNames,permissionModes,permissionBroker,access,inbox,reviewer}.ts`,
  `lib/{roles,rolePolicy,memoryRecall,commandApprovalKinds,mcpPresets}.ts`,
  `packages/worker/src/{governance/tools,governance/registry,tools/*,mcp/permissions,execution/agentExecutor,execution/qa,review/render,utils/rolePolicy,context/*}.ts`,
  `packages/contracts/src/{scheduledTask,orchestrationV2}.ts`, `schema.ts`,
  `README.md`, `TASKS.md`, `GAP.MD`, `GAP-THREADBEAR.MD`.
- Klaim "tidak ada" berasal dari pencarian nama/teks di repo ini
  (`librarian`, `snooze`, `guestShare`, `remoteAccess`, `secretRequest`,
  `relay`, `i18n`, `users`), bukan dari pembacaan seluruh 2000+ file.
- Tidak dijalankan: aplikasi, worker, suite test, atau provider live. Angka
  test yang disebut berasal dari `TASKS.md` dan `README.md`, tidak diverifikasi
  ulang di sesi ini.
