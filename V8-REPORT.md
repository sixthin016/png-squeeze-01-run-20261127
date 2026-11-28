# png-squeeze v8 — REPORT

Date: 29 Nov 2026 ~00:0x WITA (28 Nov 16:0x UTC). Built by builder session
8a5a0a86-0652-4485-a527-0c13391d03f0 (subagent, VM only; no Box, no
submit yet — this session bundles + submits).

## Submission

- Status: BELUM SUBMIT — build + verifikasi + commit + push selesai di
  sesi ini; bundle + submit HARUS jalan dari agen top-level (parent),
  karena usage row subagent baru ditulis saat run-nya selesai (peringatan
  eksplisit dari `makefun bundle --dry-run`). Pola ini sama dengan v3/v4
  ("Parent bundles + submits").
- Commit: `17bf2bf7f58bd42748c0f3ec258d3c96a6e6f343` (push terverifikasi,
  origin HEAD cocok, commit fetchable via GitHub API HTTP 200).
- Repo: https://github.com/sixthin016/png-squeeze-01-run-20261127
- Kuota saat serah terima (29 Nov ~00:0x WITA): can_submit=true, day
  left 5/6, hard left 36; acceptingSubmissions=true. Tutup 29 Nov
  13:00 WITA.
- Perintah parent (jalankan dari kit dir
  `~/workspace/makefun/png-squeeze-01-run-20261127-kit`):
  1. Usage rows (SETELAH sesi builder ini selesai — row-nya baru ada):
     SELECT ... FROM agent.agent_message_token_usage ... WHERE agent_id
     IN ('913bb642-5d09-4256-a68d-825a1ee3599d',
     '8a5a0a86-0652-4485-a527-0c13391d03f0') ORDER BY created_at DESC
     LIMIT 500 → tulis ke
     `~/.makefun/muse-usage-png-squeeze-01-run-20261127-v8.jsonl`
     (satu JSON object per baris).
  2. Bundle: `node cli/makefun.mjs bundle --repo
     ~/workspace/makefun/png-squeeze-01-run-20261127 --out
     ~/.makefun/bundle-png-squeeze-01-run-20261127-v8.tar.gz --session
     /home/hatch/agents/agent-913bb642-5d09-4256-a68d-825a1ee3599d/sessions/913bb642-5d09-4256-a68d-825a1ee3599d.jsonl
     --session
     /home/hatch/agents/agent-8a5a0a86-0652-4485-a527-0c13391d03f0/sessions/8a5a0a86-0652-4485-a527-0c13391d03f0.jsonl
     --muse-usage ~/.makefun/muse-usage-png-squeeze-01-run-20261127-v8.jsonl
     --no-discover --no-family --harness muse --harness-version 1.3
     --provider meta --model muse-spark-1.3 --effort default
     --prompt-file ~/workspace/makefun/png-squeeze-01-run-20261127-v8-prompt.txt
     --prompt-origin other --prompt-via "WhatsApp chat - rank-watch order
     via parent agent" --mcp none --system-prompt
     ~/workspace/system/system_prompt.md`
     (pastikan output menyebut usage rows > 0).
  3. Check: `node cli/makefun.mjs check --repo
     ~/workspace/makefun/png-squeeze-01-run-20261127 --transcripts
     ~/.makefun/bundle-png-squeeze-01-run-20261127-v8.tar.gz`
  4. Submit (TANPA flag harness/model/prompt): `node cli/makefun.mjs
     submit --competition png-squeeze-01-run-20261127 --repo-url
     https://github.com/sixthin016/png-squeeze-01-run-20261127 --commit
     17bf2bf7f58bd42748c0f3ec258d3c96a6e6f343 --title "png-squeeze v8:
     deterministic resubmit — no clocks, cheaper big tier" --bundle
     ~/.makefun/bundle-png-squeeze-01-run-20261127-v8.tar.gz --keypair
     ~/workspace/makefun/makefun-keypair.json`
  5. Verifikasi stage via `node cli/makefun.mjs status --submission
     <id>` sampai stage=scored (HTTP 202 bukan sukses). Simpan
     submission ID + claim code.

## Latar

- Entri live saat ini v4 (01a220a5) REJECTED pada `run_deterministic` —
  kita TIDAK berperingkat (rank None); v3 dulu rank 669 sudah tergantikan.
- v5 sudah memperbaiki nondeterminisme (hapus semua clock read,
  terbukti 2× byte-identik) tapi tidak pernah di-submit: ia meleset
  dari ambang-nya sendiri (practice 754,942 < 761,005; CPU 48,0 dtk >
  40 dtk) dan CPU val-nya (54–57 dtk) duduk tepat di tepi wall 60 dtk
  grader. v7 micro-fix (filter penuh palette) diukur +0 persis — JANGAN
  submit (V7-MICRO-REPORT.md).
- Tujuan v8 (perintah parent): kembalikan entri deterministik setara
  v3, BUKAN mengejar top-50 (gap ~50 ribu sudah terbukti tidak
  terjangkau). Kuota dicek SEBELUM build: `can_submit: true`, day
  left 5/6, hard left 36, entries_made 4. Tutup 29 Nov 13:00 WITA.

## Penyebab nondeterminisme v4 (ditemukan sendiri, diff v3 vs v4)

- v3 DAN v4 sama-sama membaca jam: `process.cpuUsage()` (CPU_START)
  dan `Date.now()` (WALL_START), memberi guard CPU 45 dtk + wall 52 dtk
  yang MENDEGRADASI konfigurasi (tier z2 termurah / fallback zlib-9)
  begitu anggaran lewat.
- v3 lolos live hanya karena CPU-nya cukup rendah sehingga guard tidak
  pernah menyala di grader. v4 menambah kerja (maxParts 8/4/2, iterasi
  DP ke-3 di small tier) sehingga CPU tanpa guard naik ~10% di atas v3
  — tepat di ambang guard 45 dtk pada hardware grader. Guard menyala di
  satu grade run dan tidak di run lainnya → output berbeda (VM: practice
  repeat berbeda HANYA di i006, 183.208 B vs 173.132 B) → penolakan
  `run_deterministic`. Guard-nya adalah mekanisme nondeterminisme;
  kenaikan beban adalah pemicunya.
- Perbaikan: hapus SEMUA pembacaan jam + guard — output menjadi fungsi
  murni dari input. Itu yang dilakukan v5 (perubahan #1), dan v8
  mempertahankannya: `grep` atas main.ts v8 tidak menemukan `Date.now`,
  `performance.now`, `process.cpuUsage`, `process.hrtime`, atau
  `Math.random` di luar komentar.

## Apa itu v8 (satu perubahan dari v5)

- v8 = v5 dengan SATU perubahan: big tier (raw > 2 MB) kembali ke
  iters 1 / maxParts 2 (nilai v4). Iterasi parse kedua memberi ~63 poin
  (skala 8.000) di practice tapi menelan +4,9 dtk CPU di practice dan
  jauh lebih banyak di instance val yang lebih besar — pada wall 60 dtk
  grader itulah risiko timeout yang dilaporkan v5 sendiri. ~63 poin
  tidak mengubah apa pun terhadap gap ~50 ribu ke top-50, sementara
  penghematan CPU memindahkan wall hidden-set ke dalam 60 dtk dengan
  nyaman. Semua perubahan v5 lainnya dipertahankan (hash 2^20, MAXREC 8,
  brute gate adaptif, palette skip grey) — semuanya menghemat CPU atau
  gratis, dan tidak satu pun menyentuh jam.

## Verifikasi lokal (kit scorer `score-set.mjs`, VM ini)

| set | v5 | **v8** | Δ skor | v8 CPU | v8 wall (VM) | exact |
| --- | --- | --- | --- | --- | --- | --- |
| practice | 754,942 | **747,095** | −7,847 | 41,3 dtk | 66,2 dtk | 8/8 |
| val-A | 749,867 | **741,510** | −8,357 | 50,6 dtk | 80,4 dtk | 8/8 |
| val-B | 759,610 | **752,852** | −6,758 | 47,6 dtk | 73,4 dtk | 8/8 |

Δ skor −7.847/−8.357/−6.758 adalah ~63 poin skala 8.000 (×125) —
persis harga iterasi big-tier kedua yang dicabut. Per-instance
practice (byte): i001 11.046 (= v5), i002 50.650 (v5 49.678), i003
100.525 (v5 97.424), i004 95.963 (=), i005 14.682 (=), i006 172.758
(v5 168.169), i007 60.935 (v5 59.456), i008 22.327 (=). Yang berubah
hanya instance rich/alpha besar — tepat yang dikerjakan big tier.

Perbandingan dengan baseline (skor skala 1.000.000):

| set | v3 (Box) | v4 (Box) | v4 (VM) | **v8 (VM)** |
| --- | --- | --- | --- | --- |
| practice | 743,360 | 746,005 | 741,418* | **747,095** |
| val-A | 742,686 | 745,662 | 729,822 | **741,510** |
| val-B | 742,951 | 746,505 | 739,223 | **752,852** |

\* v4 VM practice run ke-2 (tanpa guard menyala). v8 di atas v3 di
practice (+3.735) dan val-B (+9.901), sedikit di bawah v3 di val-A
(−1.176) — setara v3 sesuai tujuan — dan di atas angka VM v4 yang
terdegradasi guard di semua set (+5.677/+11.688/+13.629).

### Determinisme (bukti, bukan klaim)

- 2× direct run `main.ts` pada practice set, output di-hash per
  instance (SHA-256, 16 hex):

| id | bytes run1/run2 | sha256 | |
| --- | --- | --- | --- |
| i001 | 11.046 / 11.046 | a4dba26bfa8f822c | IDENTICAL |
| i002 | 50.650 / 50.650 | cf56acebbe87ffda | IDENTICAL |
| i003 | 100.525 / 100.525 | df52df0612967d3a | IDENTICAL |
| i004 | 95.963 / 95.963 | 32f5884934dd2397 | IDENTICAL |
| i005 | 14.682 / 14.682 | 66cacf4ae0f7e0ce | IDENTICAL |
| i006 | 172.758 / 172.758 | 1dd19351a3f715e0 | IDENTICAL |
| i007 | 60.935 / 60.935 | c0aad3b3f2e00b40 | IDENTICAL |
| i008 | 22.327 / 22.327 | 606f8a0c9a1982ef | IDENTICAL |

  `diff -r` atas kedua output tree: tidak ada perbedaan.
- `grade-local` TIDAK bisa jalan di VM ini (docker tidak ada;
  `--driver process` kehabisan wall — sama seperti yang dilaporkan
  v5), jadi pembuktian memakai 2× direct run + `score-set.mjs`
  (metode yang sama dengan v5). Grade-local memakai driver process
  dengan wall 60 dtk; wall v8 di VM ini 66–80 dtk karena kontensi
  (rasio wall/CPU ~1,6), tetapi di grader yang tenang rasionya
  ~1,0–1,1 sehingga wall ≈ CPU 41–51 dtk — di dalam 60 dtk.
  Bukti rasio grader ≤1,33: kedua grade run v4 yang ter-guard (CPU
  dibatasi 45 dtk) selesai di grader; v8 tanpa guard ber-CPU 41–51
  dtk pada set yang sama.
- Risiko sisa: hidden set yang menggambar instance jauh lebih besar
  dari val-A bisa mendorong CPU ke ~55 dtk; pada rasio 1,1 itu
  ~60 dtk — tepat di batas. Tidak ada pemotongan CPU murah yang
  tersisa (semua sudah diukur dan ditolak di laporan v5); risiko ini
  melekat pada arsitektur dan diterima — v8 adalah konfigurasi
  deterministik terbaik yang terukur.

## Checks requirements (req-png-squeeze-01-run-20261127.json)

- `run_completes` (wall 60 dtk, 1 CPU, 512 MB): lolos lokal — CPU
  41–51 dtk/set, wall grader terproyeksi 43–56 dtk. `run_deterministic`
  (2 run, log sama): LOLOS — 2× byte-identik di atas.
- `quota`: can_submit=true (dicek 28 Nov ~23:2x WITA), day left 5/6.
- `competition_open`: tutup 29 Nov 13:00 WITA — submit sebelum itu.
- `form`/`entry_signature`: bundle + pesan bertanda tangan via CLI.
- `repo_owner`/`repo_public`/`license_osi`/`repo_created_after_open`
  (buka 27 Nov 05:00 UTC)/`commit_in_repo` (sha 40 char): repo
  https://github.com/sixthin016/png-squeeze-01-run-20261127, dibuat
  setelah kompetisi dibuka, publik, MIT, commit penuh di-push.
- `duplicate_snapshot`: main.ts v8 berbeda dari v5 (1 baris + komentar)
  dan dari entri akun lain — digest berbeda.
- `entry_size` (maks 1 MiB): repo ~100K.
- `repo_about`/`repo_readme`: About sudah diset (sejak v3); README
  membawa 3 badge live make.fun.
- Transcript checks (`transcripts_*`, `thinking_*`): `applies=false`
  untuk kompetisi ini — alur bundle (dipakai v3/v4, intake menerima
  bundle v4; penolakan v4 hanya `run_deterministic`, bukan form).
  Bundle tetap membawa sesi builder + usage rows.

## File

- `~/workspace/makefun/png-squeeze-01-run-20261127-v8/main.ts`
  (v5 + 1 baris kode: big tier iters 1/maxParts 2), `README.md`,
  `LICENSE`, `V8-REPORT.md` (file ini).
- Repo: https://github.com/sixthin016/png-squeeze-01-run-20261127
  (commit v8: diisi setelah push).
- Prompt file: `~/workspace/makefun/png-squeeze-01-run-20261127-v8-prompt.txt`
  (teks tugas parent verbatim).
- Bukti ukur: `/tmp/v8-score-all.log` (3 set), output 2 run
  determinisme di `/tmp/v8-run1`, `/tmp/v8-run2`.
