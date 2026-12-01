# Gap Analysis: Fhara vs T3 Code

**Tanggal snapshot:** 2026-12-01  
**Fhara:** checkout lokal pada `main`, commit `99d898530ac712b37b695b19042afac4298ef4e7`  
**T3 Code:** upstream `main`, commit `36983d658ea3e22270a88a1c0d566db84d40d7a7`

## Ringkasan

Fhara dan T3 Code sama-sama menjadi control plane untuk coding agent, tetapi
berfokus pada masalah yang berbeda. Fhara menonjol pada orkestrasi tugas
multi-agent yang persisten, guardrails, approval, dan verifikasi hasil. T3 Code
lebih matang sebagai produk lintas perangkat untuk mengendalikan agent yang
berjalan di mesin pengguna.

Gap terbesar Fhara yang terlihat dari sumber saat ini adalah distribusi produk
dan akses jarak jauh, bukan kurangnya kemampuan orkestrasi. Prioritas di bawah
adalah rekomendasi produk, bukan komitmen roadmap.

## Perbandingan

| Area | Fhara | T3 Code | Gap / implikasi |
|---|---|---|---|
| **Orkestrasi** | CTO menjadi otoritas keputusan; worker menjalankan execution plan berbentuk DAG, termasuk delegasi dan verifikasi. Status serta aktivitas disimpan untuk pemulihan dan inspeksi. | Mengendalikan beragam coding agent dalam satu antarmuka; README mencontohkan handoff Claude ke Codex. | **Keunggulan Fhara:** orkestrasi tugas dan alur penyelesaian yang eksplisit. Pertahankan satu otoritas CTO dan jangan membuat jalur planner kedua. |
| **Approval dan tata kelola** | Approval manusia untuk perubahan dan tindakan berisiko; ada guard untuk sandbox, budget, cancellation, lifecycle, dan penyelesaian terverifikasi. | Mendukung permission modes dan approval melalui klien, termasuk dari ponsel. | Fhara punya kontrol backend yang lebih eksplisit. Gap yang perlu ditinjau adalah kemudahan melihat dan menindaklanjuti approval dari perangkat lain—bukan melonggarkan guard. |
| **Agen dan model** | Registry agent/provider/model, role dengan kapabilitas, project chat, task threads, dan pemilihan model. | Mendukung banyak agent/ACP, pergantian model dalam thread, dan handoff antar-agent. | Kapabilitas dasarnya beririsan. Periksa apakah perpindahan agent/model saat task aktif memang kebutuhan Fhara; jika ditambahkan, identitas eksekusi, budget, cancellation, dan audit harus tetap konsisten. |
| **Git dan workspace** | Per-task/per-chat worktree isolation, tampilan diff, approval perubahan, pull request, serta halaman inspeksi run. | Worktree per thread dan alur review diff, commit, push, serta pembuatan PR dari UI. | Fhara sudah memiliki fondasi utama. Bandingkan kelengkapan alur interaksi dan konsistensi pengalaman pengguna, bukan sekadar keberadaan fitur. |
| **Distribusi dan perangkat** | README menyatakan aplikasi dijalankan dari source; Electron hanya shell opsional dan belum ada installer desktop atau aplikasi mobile/store. | Menyediakan aplikasi desktop, web, iOS, Android, dan CLI. Perangkat dapat mengendalikan agent yang berjalan di host. | **Gap produk terbesar:** instalasi dan penggunaan Fhara masih lebih terbatas, terutama untuk pengguna non-teknis dan akses dari ponsel. |
| **Remote access** | Arsitektur dokumentasi berpusat pada web app, backend Fhara runtime, dan worker; dokumentasi yang ditinjau tidak menunjukkan pengalaman remote companion setara untuk ponsel/perangkat lain. | Remote access merupakan fitur produk yang didokumentasikan untuk browser, ponsel, atau desktop lain. | Belum terlihat kesetaraan Fhara pada akses remote. Validasi kebutuhan dan desain autentikasi/otorisasi terlebih dahulu; jangan mengekspos worker atau token service secara langsung. |
| **Setup** | Memerlukan Node/pnpm, konfigurasi backend runtime, service token, encryption key, provider, dan agent CLI. Tersedia `pnpm doctor` dan `pnpm dev`. | Memerlukan instalasi aplikasi dan setidaknya satu agent yang sudah terpasang serta login. | Friksi setup Fhara lebih tinggi karena komponen backend dan worker harus dikonfigurasi. Onboarding dan diagnosis konfigurasi dapat dipermudah tanpa menyembunyikan error. |

## Prioritas yang disarankan

1. **P1 — Tentukan model distribusi Fhara.** Jika targetnya pengguna umum, buat jalur instalasi dan rilis yang jelas untuk desktop. README saat ini menyebut belum ada installer/package yang dipublikasikan.
2. **P1 — Evaluasi remote companion.** Susun kebutuhan untuk memantau task dan menanggapi approval dari browser/perangkat lain. Implementasi harus menggunakan autentikasi pengguna dan otorisasi yang sama kuatnya dengan alur lokal.
3. **P2 — Sederhanakan onboarding.** Kurangi langkah konfigurasi manual dan buat `doctor` memberi panduan end-to-end untuk backend, worker, provider, serta agent CLI.
4. **P2 — Tutup gap UX berdasarkan alur nyata.** Uji alur task, approval, review diff, dan pergantian agent/model terhadap kebutuhan pengguna; implementasikan hanya yang meningkatkan pengalaman tanpa melemahkan identitas eksekusi atau kontrol CTO.

## Arah produk

Jangan mengejar parity fitur secara membabi buta. Posisi Fhara yang paling kuat
adalah control plane yang mengatur **siapa mengerjakan apa, dengan izin apa, dan
bagaimana hasilnya diverifikasi**. T3 Code memberi pembanding yang kuat untuk
**akses lintas perangkat, distribusi, dan kelancaran workflow coding**.

Jika gap akses atau distribusi ditutup, pertahankan batas inti Fhara: approval
tetap eksplisit, budget diperiksa sebelum panggilan LLM, sandbox dan lifecycle
tetap fail-closed, dan CTO tetap satu-satunya planning authority.

## Sumber dan batas analisis

- Fhara: [README.md](README.md), [AGENTS.md](AGENTS.md),
  [worktree isolation](docs/worktree-isolation.md), serta struktur fitur di
  `apps/web/app/` dan `packages/worker/src/`.
- T3 Code: [README pada snapshot yang dibandingkan](https://github.com/pingdotgg/t3code/blob/36983d658ea3e22270a88a1c0d566db84d40d7a7/README.md),
  [remote access](https://github.com/pingdotgg/t3code/blob/36983d658ea3e22270a88a1c0d566db84d40d7a7/docs/user/remote-access.md),
  [source control](https://github.com/pingdotgg/t3code/blob/36983d658ea3e22270a88a1c0d566db84d40d7a7/docs/user/source-control.md),
  [ACP providers](https://github.com/pingdotgg/t3code/blob/36983d658ea3e22270a88a1c0d566db84d40d7a7/docs/user/providers-acp.md),
  dan [permission modes](https://github.com/pingdotgg/t3code/blob/36983d658ea3e22270a88a1c0d566db84d40d7a7/docs/user/permission-modes.md).

Ini adalah perbandingan dokumentasi dan source snapshot, bukan benchmark runtime,
audit seluruh fitur T3 Code, atau penilaian kualitas implementasi. Pernyataan
"belum terlihat" berarti tidak ditemukan pada dokumentasi/surface Fhara yang
ditinjau, bukan bukti bahwa fitur tersebut mustahil atau sama sekali tidak ada.
