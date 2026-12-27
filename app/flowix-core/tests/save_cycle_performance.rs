//! Real filesystem + SQLite measurements; opt in with --ignored --nocapture.
use flowix_core::{
    memo_file::{
        pdf_index::{PdfPageText, PdfSourceFingerprint},
        save_probe, MemoFile, NotebookConfig,
    },
    service::{NoteSaveOutcome, NoteService},
};
use std::{fs, time::Instant};

#[test]
#[ignore = "manual disk performance probe"]
fn report_real_save_cycle_cost() {
    let dir = tempfile::tempdir().unwrap();
    let notebook_path = dir.path().join("notebook");
    fs::create_dir_all(&notebook_path).unwrap();
    let store = MemoFile::new(dir.path().join("config"));
    store
        .write_notebook_configs(&[NotebookConfig {
            id: "perf".into(),
            name: "Performance".into(),
            icon: None,
            path: notebook_path.to_string_lossy().into_owned(),
            is_default: true,
            sort: 0,
            created_at: 1,
            updated_at: 1,
        }])
        .unwrap();
    let mut service = NoteService::new(&store);
    for kb in [2, 20, 60] {
        let unit =
            "## Section\n\nThe quick brown fox jumps over the lazy dog. 中文内容用于保存测试。\n\n";
        let mut body = unit.repeat((kb * 1024 / unit.len()) + 1);
        let note = service
            .create("perf", None, &format!("perf-{kb}"), &body)
            .unwrap();
        let relative = note
            .path
            .strip_prefix(&notebook_path)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        for round in 0..12 {
            let next = format!("{body}edit-{round}\n");
            let start = Instant::now();
            let outcome = service.save("perf", &relative, &next, Some(&body)).unwrap();
            let service_ms = start.elapsed().as_secs_f64() * 1000.0;
            assert!(matches!(outcome, NoteSaveOutcome::Saved(_)));
            assert_eq!(fs::read_to_string(&note.path).unwrap(), next);
            let profile = save_probe::take_last().expect("save profile");
            println!("[perf:real-save] {{\"kb\":{kb},\"round\":{round},\"serviceMs\":{service_ms:.3},\"stages\":{}}}", profile.to_json());
            body = next;
        }
    }
}

/// Synthetic corpus, real Markdown files and notebook SQLite. This measures
/// warmed service calls; desktop IPC, rendering, and PDF extraction are outside
/// the measurements. The isolated DELETE comparison excludes commit time.
#[test]
#[ignore = "manual large notebook performance probe"]
fn report_large_notebook_save_and_search() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("notebook");
    fs::create_dir(&root).unwrap();
    let store = MemoFile::new(dir.path().join("config"));
    store
        .write_notebook_configs(&[NotebookConfig {
            id: "large".into(),
            name: "Large".into(),
            icon: None,
            path: root.to_string_lossy().into_owned(),
            is_default: true,
            sort: 0,
            created_at: 1,
            updated_at: 1,
        }])
        .unwrap();
    let mut service = NoteService::new(&store);
    let target = "working.md";
    let mut body = "## 今天的工作\n\n确认消息同步和记录更新。\n\n".repeat(260);
    service.create("large", None, "working", &body).unwrap();

    let topics = [
        "会议", "预算", "工单", "排期", "接口", "插图", "回顾", "项目", "读书", "发布", "表格",
        "导入",
    ];
    let sentences = [
        "先确认来源，再同步变动，有冲突时核对原始记录。",
        "检查目录内的文件和日期，记录尚未验证的细节。",
        "保留可复查的案例和反馈，下一次讨论再核对。",
        "现场讨论了现金流、客户回访、交付范围和责任归属。",
        "复查本周的更新和代码，标记可单独部署的部分。",
    ];
    let mut seed = 1234567u64;
    let mut pick = |max: usize| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        ((seed >> 32) as usize) % max
    };

    let mut previous = 0;
    for count in [1000, 5000, 10000] {
        for i in previous..count {
            let folder = root.join(format!("month-{:02}", i % 12));
            fs::create_dir_all(&folder).unwrap();
            let topic = topics[pick(topics.len())];
            let mut text = format!("---\ntags: [{topic}]\n---\n\n## {topic}记录 {i}\n\n");
            for _ in 0..(14 + pick(85)) {
                text.push_str(topics[pick(topics.len())]);
                text.push_str(sentences[pick(sentences.len())]);
                text.push_str("\n\n");
            }
            if i % 217 == 0 {
                text.push_str("需补记冰雹情况。");
            }
            fs::write(folder.join(format!("{topic}-{i}.md")), text).unwrap();
        }
        previous = count;
        let report = store.reconcile_note_index("large").unwrap();
        assert_eq!(report.added + report.unchanged + report.updated, count + 1);

        let queries = [
            ("会议", 30),
            ("冰雹", count.div_ceil(217).min(30)),
            ("陨石", 0),
            ("会议记录", 30),
        ];
        let mut save = Vec::new();
        let mut index = Vec::new();
        let mut file = Vec::new();
        let mut searches = [const { Vec::new() }; 4];
        for round in 0..45 {
            let next = format!("{}edit-{round:02}\n", body.split("edit-").next().unwrap());
            let start = Instant::now();
            let outcome = service.save("large", target, &next, Some(&body)).unwrap();
            let elapsed = start.elapsed();
            assert!(matches!(outcome, NoteSaveOutcome::Saved(_)));
            let profile = save_probe::take_last().unwrap();
            body = next;
            if round >= 5 {
                save.push(elapsed);
                index.push(profile.index_refresh);
                file.push(profile.file_write);
            }
            // Vary the order so each query sees a similar mix of recent reads.
            for offset in 0..queries.len() {
                let i = (offset + round) % queries.len();
                let (term, expected) = queries[i];
                let start = Instant::now();
                let hits = service.search("large", term, 30).unwrap();
                let elapsed = start.elapsed();
                assert_eq!(hits.len(), expected, "{term}");
                if round >= 5 {
                    searches[i].push(elapsed);
                }
            }
        }
        print_percentiles(count, "save", &mut save);
        print_percentiles(count, "file write", &mut file);
        print_percentiles(count, "index", &mut index);
        let mut conn =
            rusqlite::Connection::open(store.notebook_db_path("large").unwrap()).unwrap();
        let rowid: i64 = conn
            .query_row(
                "SELECT rowid FROM note_search_fts WHERE relative_path=?1",
                [target],
                |row| row.get(0),
            )
            .unwrap();
        for (predicate, key) in [
            (
                "relative_path=?1",
                rusqlite::types::Value::from(target.to_string()),
            ),
            ("rowid=?1", rusqlite::types::Value::from(rowid)),
        ] {
            let mut samples = Vec::new();
            let sql = format!("DELETE FROM note_search_fts WHERE {predicate}");
            for _ in 0..40 {
                let tx = conn.transaction().unwrap();
                let start = Instant::now();
                assert_eq!(tx.execute(&sql, [&key]).unwrap(), 1);
                samples.push(start.elapsed());
                tx.rollback().unwrap();
            }
            print_percentiles(count, predicate, &mut samples);
        }
        for ((term, _), samples) in queries.into_iter().zip(&mut searches) {
            print_percentiles(count, term, samples);
        }
    }

    // Exercise the real PDF index search on synthetic extracted page text.
    let page_count = 5000;
    for file in 0..50 {
        let pages: Vec<_> = (0..100)
            .map(|page| {
                let mut text = format!("会议记录 {} 第 {} 页\n", file, page + 1);
                for _ in 0..(12 + pick(40)) {
                    text.push_str(topics[pick(topics.len())]);
                    text.push_str(sentences[pick(sentences.len())]);
                    text.push('\n');
                }
                if (file * 100 + page) % 293 == 0 {
                    text.push_str("本期冰雹情况。");
                }
                PdfPageText {
                    page: page as u32 + 1,
                    text,
                }
            })
            .collect();
        store
            .index_pdf_pages(
                "large",
                &format!("report-{file:02}.pdf"),
                &pages,
                PdfSourceFingerprint {
                    mtime_ms: 1,
                    size: 1,
                },
            )
            .unwrap();
    }
    let queries = [("会议", 20), ("冰雹", 18), ("陨石", 0), ("会议记录", 20)];
    let mut searches = [const { Vec::new() }; 4];
    for round in 0..45 {
        for offset in 0..queries.len() {
            let i = (offset + round) % queries.len();
            let (term, expected) = queries[i];
            let start = Instant::now();
            let hits = store.search_pdfs("large", term, 20).unwrap();
            let elapsed = start.elapsed();
            assert_eq!(hits.len(), expected, "{term}");
            if round >= 5 {
                searches[i].push(elapsed);
            }
        }
    }
    for ((term, _), samples) in queries.into_iter().zip(&mut searches) {
        print_percentiles(page_count, &format!("PDF {term}"), samples);
    }
}

fn print_percentiles(count: usize, operation: &str, samples: &mut [std::time::Duration]) {
    samples.sort_unstable();
    let percentile =
        |p: usize| samples[(samples.len() * p).div_ceil(100) - 1].as_secs_f64() * 1000.0;
    println!(
        "{count:5} {operation:10} P50 {:7.2} ms P95 {:7.2} ms",
        percentile(50),
        percentile(95)
    );
}
