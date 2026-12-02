# Studi: Fitur Threadbear yang Layak Diterapkan ke Fhara

**Tanggal snapshot:** 2026-12-01
**Fhara:** checkout lokal, `main` (dokumen ini tidak mengubah kode)
**Threadbear:** `mikecann/threadbear` `main`, commit terakhir 4.721 commits, MIT

## Ringkasan

Threadbear dan Fhara menyelesaikan masalah yang berbeda pada lapisan yang berbeda.
Threadbear adalah aplikasi desktop per-thread: satu thread = satu percakapan dengan
`claude`/`codex`/ACP CLI di satu folder, dengan inbox, hibernasi, arsip,
librarian, panel Highlights, sinkronisasi ke Convex untuk iPhone/web, dan
sejumlah mesin (beberapa Mac, cloud runner). Di dalam thread ia tidak merencanakan
apa pun: agent CLI yang memutuskan langkahnya sendiri.

Fhara adalah control plane orkestrasi: CTO memutuskan WHAT/WHO, planner
menghasilkan `ExecutionPlan` DAG, scheduler menjalankannya, dan hasilnya baru
`done` setelah verifikasi. Fhara sudah sangat kaya pada lapisan eksekusi dan
gate (approval, budget, sandbox, lifecycle, audit, worktree, PR).

Karena itu fitur Threadbear yang layak diambil **bukan orkestrasinya**, melainkan
lapisan antara satu turn dan user: apa yang ditanyakan ke user, apa yang
diperiksa sebelum sesuatu dianggap selesai, apa yang dikumpulkan dari pekerjaan
itu, dan bagaimana thread "diparkir" lalu bangun lagi. Lima kandidat terkuat:
**kartu "Still open" sebelum selesai, kartu Needs-you multi-ask, librarian
(penempatan semantik + brief proyek), Highlights ringkas per task, dan check
gate pada scheduled task.**

## Pemetaan

| Area | Threadbear | Fhara hari ini (bukti) | Putusan |
|---|---|---|---|
| **Selesai/arsip** | Kartu Done memeriksa sendiri "Still open": commit yang belum di `main`, file worktree yang belum di-commit, push yang belum mendarat (menyebut PR-nya), thread turunan yang masih jalan, job latar yang masih hidup. Arsip hanya aman kalau daftar itu kosong. | `packages/worker/src/services/runner/settleCompleted.ts` menutup task dengan `verdict` + memory/role-learnings; `apps/api/functions/archive.ts` hanya mengarsipkan percakapan chat yang `closed`. Tidak ada pemeriksaan "sisa kerja" sebelum task dianggap selesai. | **Ambil (P1)** |
| **Kartu Needs you** | Beberapa ask sekaligus, ditampilkan satu per satu (`‹ 1 of 3 ›`), setiap jawaban menyebut akibatnya, ada kotak bebas per ask, jawaban menempel di pesan berikutnya, `⌘Return` untuk mengirim sebagian. | `apps/web/components/TaskQuestionCard.tsx`: satu `pendingQuestion` dengan `pendingOptions` berupa string dan tombol A/B/C, plus Resume/Cancel untuk hold CTO. `apps/api/functions/lib/questionPolicy.ts` mengatur kapan bertanya, bukan bentuk jawabannya. | **Ambil (P1)** |
| **Follow-up setelah selesai** | Kartu Done menawarkan "Or carry on" (centang beberapa) dan "Or pick one" (radio) dari hal yang agent sendiri tahu belum dikerjakan, plus tombol "?" untuk bertanya arti sebuah opsi. | Brief task sudah menyimpan `nextStep` dan `openQuestions` (`apps/api/functions/briefs.ts`, `lib/brief.ts`), tetapi tidak ada UI untuk memilih dan mengirimnya sebagai kelanjutan. | **Ambil (P2, murah)** |
| **Highlights per thread** | Panel berisi: ringkasan librarian, proyek + state, scheduled, sub-agent, thread turunan, pin, file yang ditulis/dibuka, PR + status CI, link, runs GitHub Actions, changes. | `apps/api/functions/pins.ts` hanya pesan yang di-pin. Inspeksi run ada di `apps/web/app/runs/[taskId]/page.tsx` (RawEvents, Observations, Contracts, PlanGraph, Replay), tetapi tidak ada satu panel "apa yang dihasilkan task ini" di halaman task. | **Ambil versi ringkas (P2)** |
| **Librarian** | Satu panggilan model kecil di awal thread dan di akhir turn: menempatkan thread ke proyek (membuat proyek kalau tidak ada yang cocok), menjaga `state` proyek, menambah folder repo, mengganti judul yang melenceng. Bisa dimatikan; user bisa "Take out". | Tidak ada: pencarian `librarian` di seluruh repo nol hasil. Yang ada: brief per-task, `apps/api/functions/lib/orgIntel.ts`, memory suggestions (`memorySuggestions.ts`), `collectRoleLearnings` di worker. | **Ambil dengan guardrail (P2)** |
| **Hibernate + "Wake when…"** | Snooze ke waktu tertentu, atau "Wake when…" dalam kata bebas: waktu lokal, topik ("next time I talk about woodworking"), atau peristiwa ("until it reports the I/O saving"). Bangun membawa alasan, tercatat di thread. | Kontrak sudah punya `snoozedUntil`, `snoozedAt`, `lastSnoozeWakeAt` dan event `thread.snoozed`/`thread.unsnoozed` di `packages/contracts/src/orchestrationV2.ts`, tetapi tidak ada pemakaian di `apps/web`, `apps/api/functions`, maupun `packages/worker/src` (di luar vendor). | **Ambil sebagian (P2)** |
| **Check pada schedule** | Sebuah schedule boleh punya perintah shell yang jalan lebih dulu di folder thread; kalau tidak mencetak apa pun, run dilewati dan tidak ada login/token yang dipakai. Outputnya ditempel ke pesan. Perintah itu terikat pada skrip yang dijalaninya: kalau skripnya berubah, check harus di-approve lagi. | `packages/contracts/src/scheduledTask.ts` punya interval/daily/once, webhook dengan filter + dedupe + coalesce; tidak terlihat field check pra-run. | **Ambil (P2)** |
| **Quiet inbox / auto-archive** | Thread yang dibuat agent lain mengarsipkan dirinya bila selesai tanpa apa pun untuk user; "Quiet inbox" memakai model untuk menilai apakah balasan perlu dibaca. | `apps/api/functions/inbox.ts` sudah hanya berisi yang menunggu user (approval, push, pertanyaan, opsi, failed 7 hari); task selesai tidak masuk inbox. Nilai tambahnya kecil dan berisiko menyembunyikan hasil. | **Lewati** |
| **Patches (`.threadbear/patches/*.ts`)** | File TypeScript per folder menambah tombol/panel, dengan model trust sendiri (trust terikat pada file yang dijalankan, re-approve saat berubah). | Fhara sudah punya skills (`skills.ts`, `builtinSkills`, `skillLibrary`), MCP server, dan `projectScripts`. Patch akan menjadi permukaan eksekusi kedua, bertabrakan dengan "tool sandboxing stays" dan approval per-argv. | **Lewati** |
| **Satu app untuk banyak Mac + phone + share link** | Inti produk Threadbear: runner di banyak Mac, move thread, iPhone/Android, website per thread, share link read-only. | Gap produk terbesar Fhara menurut `GAP.MD`. Menariknya, kontraknya sudah ada di `packages/contracts`: `relay.ts`, `relayClient.ts`, `guestShare.ts`, `guestStream.ts`, `remoteAccess.ts`, `environmentHttp.ts` — tanpa UI maupun worker yang memakainya. | **Ikuti GAP.MD (P1 produk); share read-only paling murah lebih dulu** |
| **Options board visual** | Jendela perbandingan: setiap opsi jadi kolom, gambar/video/HTML, bisa dicoret-coret (circle/highlight/pin) dan komentarnya ikut ke jawaban. | Putaran opsi sudah ada sebagai keputusan (`apps/api/functions/optionReviews.ts`, `apps/web/components/chat/OptionCards.tsx`, `lib/options.ts`), tetapi tidak ada kanvas perbandingan visual. | **Adaptasi (P3)** |
| **Review oleh lab lain** | Perubahan ≥5 baris direview provider lain (Claude↔Codex) dengan finding sebagai checklist yang wajib dijawab; perubahan besar/berisiko direview beberapa model sekaligus. | Ada `reviewer.ts`, `reviewerObserver.ts`, `reviewLoop.ts`, `planReview.ts`, `autoReview.ts`; tidak terlihat jaminan reviewer berjalan pada provider/model yang berbeda dari eksekutor. | **Adaptasi (P2), setelah diverifikasi** |
| **Compaction sebelum bangun thread dingin** | Thread Claude >200k token yang diam >1 jam 5 menit di-compact lebih dulu, karena prompt cache sudah dingin dan turn berikutnya ~3x lebih mahal. | `packages/worker/src/context/compaction.ts` dan `overflowRecovery.ts` ada; pemicunya overflow/ukuran, belum "dingin + mahal". | **Adaptasi (P2, murah)** |
| **Kartu permintaan secret** | Agent minta password/key lewat kartu; nilainya masuk file privat berumur 24 jam, tidak pernah ke transkrip; secret yang lolos disensor sebelum keluar ke perangkat lain. | Kontrak `packages/contracts/src/secretRequest.ts` dan `secretReference.ts` ada; tidak terlihat dipakai di Fhara runtime. Non-negotiable #1 Fhara sudah melarang key provider keluar sebagai plaintext, jadi pola ini sejalan. | **Verifikasi lalu ambil (P2)** |
| **Recipes / keep-awake / activity log / Open Anything** | Resep terjadwal + habit, menahan tidur Mac selama thread bekerja, log aktivitas untuk agent, palette ⌘K. | Fhara sudah setara: `builtinSkills`, `scheduledTasks`, `apps/api/functions/lib/accessLog.ts`, `apps/web/components/CommandMenu.tsx` + `packages/shared/src/paletteSearch.ts`. Keep-awake tidak relevan karena worker bukan aplikasi desktop. | **Lewati** |

## Kandidat yang direkomendasikan

### 1. P1 — Kartu "Still open" sebelum task dianggap selesai

**Apa.** Sebelum task masuk `done` (dan sebelum user menekan Archive pada
percakapan), Fhara menghitung sendiri sisa kerja yang bisa dilihat mesin, lalu
menampilkannya. Untuk Fhara daftarnya: file yang diubah tapi belum di-commit,
commit di branch task yang belum di-`main`, push yang belum mendarat (sebutkan
PR-nya kalau ada), subtask turunan yang masih berjalan, dan approval yang masih
terbuka.

**Kenapa cocok.** Ini bukan fitur baru secara konsep: Fhara sudah menjanjikan
"done hanya setelah verifikasi" (`verifyLoop.ts`, `acceptance.ts`,
`verification.ts`). Yang belum ada adalah pemeriksaan *sisa* pekerjaan setelah
verdict lulus. Threadbear menunjukkan bentuk yang mudah dipahami user dan murah
dihitung.

**Di mana mendarat.** Fungsi murni di backend yang membaca data yang sudah ada
(`changes.ts`, `fileChanges.ts`, `lib/fixPushPr.ts`, `pullRequests.ts`,
`orchestration.ts`) dan mengembalikan daftar baris + level
(`info`/`blocking`); dipanggil dari `settleCompleted.ts` untuk ditulis sebagai
`taskEvents`, dan dari query halaman task untuk ditampilkan sebelum tombol
selesai/arsip. Tidak ada sink log baru.

**Batasan.** Jangan menjadikannya gate keras untuk `done` (itu akan memblokir
task yang memang sengaja berhenti dengan sisa kerja). Gate keras hanya untuk
arsip/penutupan percakapan, dan selalu bisa dilewati dengan konfirmasi eksplisit
— approval tetap milik user.

**Bukti selesai.** Test worker yang gagal pada kode lama: task dengan commit
belum di `main` + file belum di-commit menghasilkan dua baris `blocking`;
task bersih menghasilkan daftar kosong.

**Terpasang.** `apps/api/functions/lib/taskLeftovers.ts` (aturan murni),
query `taskLeftovers.forTask` (membaca `changes`/`fileChanges`, `taskPushes`,
`approvals`, `subtasks`, dan brief task), serta kartu "Still open" di thread task
(`apps/web/components/thread/TaskLeftoversCard.tsx`), dengan 8 kasus di
`taskLeftovers.test.ts`. Daftarnya peringatan, bukan gate: `done` tidak
diperketat, dan arsip belum memakainya.

### 2. P1 — Kartu Needs-you sebagai permukaan keputusan, bukan satu string

**Apa.** Ambil tiga hal dari kartu Threadbear: (a) beberapa ask dalam satu
kartu, ditampilkan satu per satu; (b) setiap jawaban menyebut akibatnya
("Go ahead: mulai dari mode sebelumnya", "Send back: agent merencanakan ulang");
(c) kotak jawaban bebas per ask, dan jawaban boleh dikirim bersama pesan
berikutnya.

**Kenapa cocok.** Fhara sudah punya gate approval yang eksplisit; yang lemah
adalah bentuk pertanyaannya (satu `pendingQuestion` + opsi string). Ini
memperkuat gate tanpa melonggarkannya, dan tidak menyentuh otoritas CTO: siapa
yang bertanya tetap CTO/worker, yang berubah hanya skema pertanyaan dan
render-nya.

**Di mana mendarat.** Skema pertanyaan di backend (`schema.ts`, `taskEvents.ts`,
`tasks.answerQuestion`) menjadi
`{ asks: [{ id, question, answers: [{ label, consequence }], allowFreeText }], multi }`;
`apps/web/components/TaskQuestionCard.tsx` merender satu ask pada satu waktu
dengan `‹ n of m ›`; worker mengisi `answers` di prompt CTO/`questionPolicy.ts`
supaya akibatnya datang dari model, bukan dari daftar hardcoded di UI.

**Batasan.** Tidak ada regex atau pemetaan keyword→role (lihat AGENTS.md). Opsi
tetap data dari model; UI hanya merender. Semua jawaban tetap lewat
`answerQuestion` sehingga audit dan lifecycle tidak berubah.

**Bukti selesai.** Test backend: dua ask, jawaban pertama terkirim, ask kedua
masih `pending`; test web: `⌘Return` mengirim hanya yang terjawab.

### 3. P2 — Librarian: penempatan semantik + brief proyek yang hidup

**Apa.** Setelah turn selesai, satu panggilan model kecil (budget-gated)
mengusulkan: `projectId` yang paling tepat untuk task ini, tambahan `state`/
`nextStep` untuk brief proyek, dan judul task yang lebih tepat bila judulnya
melenceng. Usulan itu *ditampilkan*, bukan diterapkan diam-diam; user menerima
atau menolak ("Take out" di Threadbear), dan penolakan diingat.

**Kenapa cocok.** Fhara punya semua bahan (brief per task, `orgIntel.ts`,
memory suggestions), tetapi penempatan kerja ke proyek masih manual, dan brief
proyek tidak punya cara memperbarui dirinya. Ini juga menghormati aturan
"LLM memahami intent, registry mendefinisikan kemampuan, orchestrator yang
mengeksekusi": librarian hanya *mengusulkan*, ia tidak merencanakan DAG dan
tidak memilih role.

**Di mana mendarat.** Modul worker baru di `packages/worker/src/services/`
(dipanggil dari `settleCompleted.ts`, satu aksi backend `lib/projectFiling.ts`
untuk menyimpan usulan + keputusan user), memakai resolver LLM + `assertBudgetForCall`
yang sudah ada, dan menulis `taskEvents` supaya bisa ditelusuri.

**Batasan.** Wajib: budget gate sebelum panggilan, satu panggilan per turn,
tidak pernah auto-terapkan pada proyek, tidak pernah menjadi planner kedua, dan
tidak menyentuh task terminal (non-negotiable #3).

**Bukti selesai.** Golden test: task tanpa proyek → satu usulan; user menolak →
usulan yang sama tidak muncul lagi.

### 4. P2 — Highlights ringkas: "apa yang dihasilkan task ini"

**Apa.** Satu panel di halaman task yang mengumpulkan, dari data yang sudah
ada: file yang diubah, PR + status check, commit, artefak/pin, subtask turunan
dan statusnya, serta angka verifikasi. Bukan panel baru yang menulis state baru —
hanya query yang merangkum.

**Kenapa cocok.** Fhara sudah mencatat semuanya di `taskEvents` /
`lifecycleHistory`, tetapi user harus membuka halaman run untuk melihatnya.
Threadbear membuktikan bahwa satu daftar pendek "apa yang saya dapat" jauh lebih
sering dipakai daripada inspeksi mentah.

**Di mana mendarat.** Query ringkasan di backend (memakai `taskEvents`,
`changes.ts`, `pullRequests.ts`, `checkpoints.ts`), komponen
`apps/web/components/tasks/TaskHighlights.tsx`, dan pemakaian ulang kartu yang
sudah ada (`chat/cards/ChangesCard.tsx`, `PushCard.tsx`, `VerificationCard.tsx`).

**Batasan.** Read-only, batas baris per bagian (mis. 5 terbaru + "show all"),
dan tidak boleh menjadi sink log kedua.

**Bukti selesai.** Test unit query: task dengan PR + 3 file + 1 subtask
menghasilkan 3 bagian; task kosong menghasilkan panel kosong (tidak dirender).

### 5. P2 — Check gate pada scheduled task

**Apa.** Sebuah scheduled task boleh punya perintah check yang dijalankan lebih
dulu di folder workspace; bila tidak mencetak apa pun, run dilewati tanpa
memanggil LLM. Bila check gagal, run tetap jalan dan errornya dilaporkan.

**Kenapa cocok.** Ini penghematan langsung yang konsisten dengan aturan Fhara
"budget gate sebelum setiap panggilan LLM": jangan panggil kalau tidak ada yang
baru. Threadbear juga menunjukkan detail yang penting bagi Fhara: check terikat
pada skrip yang dijalankannya, sehingga perubahan pada skrip membatalkan
persetujuan lama.

**Di mana mendarat.** Field opsional pada scheduled task (kontrak + `schema.ts`
sebagai `v.optional`), eksekusi lewat `runCommand`/`runPty` yang sudah ada di
worker sehingga tetap satu argv persis + baris approval (non-negotiable #4),
dengan hash argv sebagai kunci approval yang sama seperti sekarang; keputusan
skip ditulis sebagai `taskEvents`.

**Batasan.** Tidak boleh ada shell string, tidak boleh daftar perintah
hardcoded, dan check tidak boleh menjadi jalan pintas approval.

**Bukti selesai.** Test worker: check mencetak kosong → tidak ada task LLM yang
dibuat; check mencetak satu baris → baris itu muncul di awal pesan.

### 6. P2 — Hibernate ("snooze") untuk task/thread

**Apa.** Ambil bagian yang paling murah lebih dulu: snooze ke waktu tertentu
dan "bangun ketika task lain selesai", dengan satu baris di thread yang menyebut
siapa, kapan, dan kenapa. "Wake when…" dalam kata bebas (topik) ditunda karena
butuh librarian (butir 3) untuk mengamati percakapan.

**Kenapa cocok.** Kontraknya sudah ada di repo (`snoozedUntil`,
`thread.snoozed`/`thread.unsnoozed` di `packages/contracts/src/orchestrationV2.ts`)
dan belum dipakai; memakai kontrak yang sudah ada lebih murah daripada membuat
model baru, dan menyelesaikan masalah nyata: task yang menunggu CI/PR tidak
perlu terlihat "aktif".

**Di mana mendarat.** `apps/api/functions/tasks.ts`/`taskControl.ts` untuk
mutasi snooze, watchdog (`lib/taskWatchdog.ts`) untuk membangunkan, dan
status turunan di query inbox/task board. "Bangun karena task lain selesai"
memakai sinyal yang sudah ada (`lib/taskSignals.ts`).

**Batasan.** Snooze tidak boleh menutupi task yang butuh approval: approval
selalu menang dan membatalkan snooze. Task terminal tetap immutable.

**Bukti selesai.** Test: task yang di-snooze lalu menerima approval menjadi
tidak snoozed; task yang di-snooze sampai waktu X bangun sekali, bukan berulang.

### 7. P2 — Adaptasi kecil pada yang sudah ada

- **Compaction sebelum bangun.** Di `context/compaction.ts`: bila konteks >
  ambang (konfigurabel) dan task diam lebih dari satu jam, compact lebih dulu
  dan catat alasannya sebagai `taskEvents`. Murah dan langsung menghemat.
- **Review oleh provider lain.** Di `reviewer.ts`/`reviewLoop.ts`: aturan
  "reviewer memakai provider berbeda dari eksekutor bila tersedia", dan finding
  reviewer menjadi checklist yang harus dijawab sebelum `done` — memakai
  `resultContract.ts` yang sudah ada.
- **Kartu secret.** Verifikasi apakah `secretRequest.ts` di
  `packages/contracts` sudah tersambung; jika belum, sambungkan dengan pola
  Threadbear (nilai ke file privat berumur pendek, tidak ke transkrip).
- **Follow-up dari brief.** Tampilkan `nextStep`/`openQuestions` dari
  `taskBriefs` sebagai pilihan yang bisa dicentang setelah task selesai, dan
  kirim sebagai permintaan lanjutan ke task yang sama.

## Yang sebaiknya tidak diambil

- **Patches.** Fhara sudah punya tiga jalur ekstensi (skills, MCP, project
  scripts). Patch per folder akan menghadirkan permukaan eksekusi keempat dengan
  model trust sendiri — bertabrakan dengan non-negotiable #4 dan #5.
- **Quiet inbox / auto-archive model-driven.** Inbox Fhara sudah hanya berisi
  yang menunggu user; menyembunyikan hasil tambahan berisiko dan nilainya kecil.
- **Recipes, keep-awake, activity log, Open Anything.** Sudah setara atau tidak
  relevan untuk worker non-desktop.
- **Meniru orkestrasi Threadbear.** Threadbear tidak punya planner DAG; Fhara
  justru unggul di sana. Jangan menambahkan jalur "agent CLI bebas" yang
  melewati CTO, `ExecutionPlan`, atau scheduler.

## Ide proses yang murah dan layak ditiru

Ini bukan fitur produk, tapi kebiasaan engineering Threadbear yang cocok dengan
budaya ratchet Fhara yang sudah ada (`knip`, `lint:baseline`,
`check:naming`, `check:test-hygiene`):

1. **Registry parity.** Threadbear mencatat setiap jenis permintaan thread di
   `runner/src/parity.ts` dan setiap jenis yang digambar di
   `runner/src/draw-parity.ts`, karena fitur berulang kali hilang di satu
   permukaan saja. Fhara punya beberapa permukaan (web, worker, kontrak
   phone/relay): satu daftar "jenis `taskEvent` yang wajib tampil di setiap
   permukaan" akan menangkap kelas bug yang sama.
2. **Byte budget untuk teks yang dijejalkan ke agent.**
   `runner/context-budget.json` + test-nya membatasi apa yang selalu dikirim ke
   setiap agent. Fhara punya prompt role yang besar (`lib/prompts/`,
   `packages/worker/src/prompts/`); satu test anggaran byte membuat
   pertumbuhannya terlihat.
3. **Experiments dengan tanggal check-in.** Satu file `.md` per eksperimen,
   flag di settings, dan tanggal evaluasi. Fhara bergerak cepat; flag yang tidak
   pernah ditutup adalah biaya diam-diam.
4. **"Assume every action is slow."** Aturan UI Threadbear: setiap klik langsung
   menunjukkan hasil (optimistic, di-rollback saat gagal) atau spinner yang
   menolak klik kedua. Layak jadi baris di `apps/web/AGENTS.md`; Fhara sudah
   punya `optimisticChat.ts` dan `QueryBoundary.tsx` sebagai contoh yang bisa
   digeneralisasi.
5. **Protokol sebagai kontrak yang toleran.** Threadbear menaruh kontraknya per
   area dan mewajibkan kedua sisi toleran terhadap field/event yang tidak
   dikenal. Fhara sudah melakukan ini di `packages/contracts`; yang bisa ditiru
   adalah disiplin "ubah dokumen kontraknya dulu, baru kedua sisi".

## Urutan kerja yang disarankan

1. **P1-a** Kartu "Still open" (butir 1) — paling kecil, paling sejalan dengan
   janji "done setelah verifikasi".
2. **P1-b** Kartu Needs-you (butir 2) — skema pertanyaan + UI + prompt.
3. **P2-a** Highlights ringkas (butir 4) — murni query + komponen, tanpa state
   baru.
4. **P2-b** Check gate schedule (butir 5) — penghematan langsung.
5. **P2-c** Librarian (butir 3) — setelah ada usulan/keputusan yang tercatat.
6. **P2-d** Snooze (butir 6) dan adaptasi kecil (butir 7).

Setiap butir: test yang gagal pada kode lama lebih dulu (aturan "proof follows
the bug" di AGENTS.md), lalu `pnpm run check:changed`, dan `pnpm run knip` bila
modul/ekspor bertambah.

## Batas analisis

- Sumber Threadbear: `README.md`, `AGENTS.md`, dan `docs/guide.md` (panduan user
  lengkap, 210k karakter) pada `main`. Saya tidak menjalankan Threadbear, tidak
  membaca seluruh `runner/` dan `convex/`, dan tidak mengaudit keamanannya.
- Sumber Fhara: struktur berkas pada tree proyek ini, ditambah pembacaan
  `apps/api/functions/inbox.ts`, `pins.ts`, `briefs.ts`, `archive.ts`,
  `apps/web/components/TaskQuestionCard.tsx`,
  `packages/worker/src/services/runner/settleCompleted.ts`, dan
  `packages/contracts/src/{orchestrationV2,scheduledTask}.ts`. Klaim Fhara
  lainnya berasal dari nama modul dan pencarian teks, bukan pembacaan penuh.
- Pernyataan "tidak ada" berarti tidak ditemukan pada pencarian di repo ini,
  bukan bukti bahwa hal itu mustahil atau tidak pernah direncanakan.
- Angka dan nama fitur Threadbear (mis. ambang 200k token, 1 jam 5 menit,
  ambang review 5/150 baris) adalah nilai default Threadbear, bukan rekomendasi
  angka untuk Fhara.
