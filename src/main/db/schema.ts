import type Database from 'better-sqlite3'
import { contentKey } from '../csv/qkey'

/** "TALY" – written to PRAGMA application_id so a Tally database can be recognised. */
export const APPLICATION_ID = 0x54414c59

/** Records with a stable identity across computers. */
export const UID_TABLES = ['modules', 'quizzes', 'quiz_versions', 'attempts', 'materials', 'quiz_drafts'] as const

/** The tables that synced when sync was added (migration 6). Never change this list. */
const SYNCED_TABLES_V6 = [
  'modules',
  'quizzes',
  'quiz_versions',
  'questions',
  'options',
  'attempts',
  'responses',
  'materials',
  'quiz_version_materials',
  'quiz_drafts',
  'sync_tombstones'
] as const

/** Every table whose contents sync. Settings stay on each computer. */
export const SYNCED_TABLES = [...SYNCED_TABLES_V6, 'quiz_assets', 'study_packs', 'doc_marks', 'topic_packs'] as const

/** SQL for the triggers that tell sync a table has changed. */
function clockTriggers(table: string): string {
  return ['INSERT', 'UPDATE', 'DELETE']
    .map(
      (op) => `
        CREATE TRIGGER ${table}_clock_${op.toLowerCase()} AFTER ${op} ON ${table} BEGIN
          UPDATE sync_clock SET n = n + 1 WHERE id = 1;
        END;`
    )
    .join('\n')
}

/**
 * Migrations, applied in order. Index 0 migrates user_version 0 → 1, and so on.
 * Never edit a migration that has shipped; append a new one.
 */
export const MIGRATIONS: ((db: Database.Database) => void)[] = [
  (db) => {
    db.exec(`
      CREATE TABLE modules (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT,
        colour TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        archived_at TEXT
      );

      CREATE TABLE quizzes (
        id INTEGER PRIMARY KEY,
        module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE INDEX quizzes_module ON quizzes(module_id);

      CREATE TABLE quiz_versions (
        id INTEGER PRIMARY KEY,
        quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        version_no INTEGER NOT NULL,
        content_sha256 TEXT NOT NULL,
        source_filename TEXT,
        csv_text TEXT NOT NULL,
        question_count INTEGER NOT NULL,
        total_marks REAL NOT NULL,
        imported_at TEXT NOT NULL,
        UNIQUE (quiz_id, version_no)
      );
      CREATE INDEX quiz_versions_hash ON quiz_versions(content_sha256);

      CREATE TABLE questions (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('single', 'multi')),
        marks REAL NOT NULL CHECK (marks > 0),
        explanation TEXT,
        topic TEXT,
        UNIQUE (quiz_version_id, position)
      );

      CREATE TABLE options (
        id INTEGER PRIMARY KEY,
        question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        label TEXT NOT NULL CHECK (label IN ('A', 'B', 'C', 'D', 'E')),
        text TEXT NOT NULL,
        is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
        UNIQUE (question_id, label)
      );

      CREATE TABLE attempts (
        id INTEGER PRIMARY KEY,
        quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        attempt_number INTEGER,
        status TEXT NOT NULL CHECK (status IN ('in_progress', 'submitted', 'abandoned')),
        is_practice INTEGER NOT NULL DEFAULT 0 CHECK (is_practice IN (0, 1)),
        marking_mode TEXT NOT NULL CHECK (marking_mode IN ('strict', 'partial')),
        feedback_mode TEXT NOT NULL CHECK (feedback_mode IN ('end', 'each')),
        settings_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        submitted_at TEXT,
        duration_seconds REAL NOT NULL DEFAULT 0,
        marks_awarded REAL,
        marks_available REAL NOT NULL,
        percentage REAL,
        current_position INTEGER NOT NULL DEFAULT 0,
        parent_attempt_id INTEGER REFERENCES attempts(id) ON DELETE SET NULL,
        CHECK (attempt_number IS NULL OR (is_practice = 0 AND status = 'submitted'))
      );
      CREATE UNIQUE INDEX attempts_official_number ON attempts(quiz_id, attempt_number)
        WHERE attempt_number IS NOT NULL;
      CREATE INDEX attempts_quiz ON attempts(quiz_id, status);

      CREATE TABLE responses (
        id INTEGER PRIMARY KEY,
        attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
        question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        display_position INTEGER NOT NULL,
        option_order_json TEXT NOT NULL,
        selected_option_ids_json TEXT NOT NULL DEFAULT '[]',
        is_correct INTEGER,
        marks_awarded REAL,
        time_spent_seconds REAL NOT NULL DEFAULT 0,
        flagged INTEGER NOT NULL DEFAULT 0,
        revealed_at TEXT,
        answered_at TEXT,
        UNIQUE (attempt_id, question_id),
        UNIQUE (attempt_id, display_position)
      );
      CREATE INDEX responses_question ON responses(question_id);

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  },
  // 2: richer per-question timing, and the six-colour module palette.
  (db) => {
    db.exec(`
      ALTER TABLE responses ADD COLUMN visit_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE responses ADD COLUMN answer_changes INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE responses ADD COLUMN first_answer_seconds REAL;
      CREATE INDEX attempts_started ON attempts(started_at);
      UPDATE modules SET colour = CASE colour
        WHEN 'plum' THEN 'violet'
        WHEN 'olive' THEN 'orange'
        WHEN 'slate' THEN 'cobalt'
        WHEN 'graphite' THEN 'violet'
        ELSE colour END;
    `)
  },
  // 3: written-answer questions with a points-based mark scheme, and how each answer was marked.
  (db) => {
    db.exec(`
      CREATE TABLE questions_v3 (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('single', 'multi', 'written')),
        marks REAL NOT NULL CHECK (marks > 0),
        explanation TEXT,
        topic TEXT,
        model_answer TEXT,
        mark_scheme_json TEXT,
        UNIQUE (quiz_version_id, position)
      );
      INSERT INTO questions_v3 (id, quiz_version_id, position, prompt, type, marks, explanation, topic)
        SELECT id, quiz_version_id, position, prompt, type, marks, explanation, topic FROM questions;
      DROP TABLE questions;
      ALTER TABLE questions_v3 RENAME TO questions;

      ALTER TABLE responses ADD COLUMN written_answer TEXT;
      ALTER TABLE responses ADD COLUMN marking_json TEXT;
      ALTER TABLE responses ADD COLUMN marked_by TEXT;
      ALTER TABLE attempts ADD COLUMN needs_marking INTEGER NOT NULL DEFAULT 0;
    `)
  },
  // 4: a library of study material per module, and which material each generated quiz came from.
  (db) => {
    db.exec(`
      CREATE TABLE materials (
        id INTEGER PRIMARY KEY,
        module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        filename TEXT NOT NULL,
        kind TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        chars INTEGER NOT NULL,
        text TEXT NOT NULL,
        copy_name TEXT,
        added_at TEXT NOT NULL,
        UNIQUE (module_id, content_sha256)
      );
      CREATE INDEX materials_module ON materials(module_id);

      CREATE TABLE quiz_version_materials (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL,
        label TEXT NOT NULL,
        filename TEXT NOT NULL
      );
      CREATE INDEX qvm_version ON quiz_version_materials(quiz_version_id);
      CREATE INDEX qvm_material ON quiz_version_materials(material_id);

      ALTER TABLE quiz_versions ADD COLUMN generation_json TEXT;
    `)
  },
  // 5: quizzes written outside the app (by Claude, through Tally's MCP server) wait here as
  // drafts until the student reviews them. Nothing in a draft counts until it is added.
  (db) => {
    db.exec(`
      CREATE TABLE quiz_drafts (
        id INTEGER PRIMARY KEY,
        module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        csv_text TEXT NOT NULL,
        question_count INTEGER NOT NULL,
        source TEXT NOT NULL,
        material_ids_json TEXT NOT NULL DEFAULT '[]',
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX quiz_drafts_module ON quiz_drafts(module_id);
    `)
  },
  // 6: sync between computers. Records that can be made on either computer get a stable uid,
  // deletions leave a tombstone so combining never brings a deleted record back, and a change
  // counter tells sync whether this computer has anything new since it last synced.
  (db) => {
    const parts: string[] = []
    for (const t of UID_TABLES) {
      parts.push(`
        ALTER TABLE ${t} ADD COLUMN uid TEXT;
        UPDATE ${t} SET uid = lower(hex(randomblob(16)));
        CREATE UNIQUE INDEX ${t}_uid ON ${t}(uid);
        CREATE TRIGGER ${t}_uid AFTER INSERT ON ${t} WHEN NEW.uid IS NULL BEGIN
          UPDATE ${t} SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
        END;`)
    }
    parts.push(`
      CREATE TABLE sync_tombstones (
        uid TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );
      CREATE TABLE sync_clock (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        n INTEGER NOT NULL
      );
      INSERT INTO sync_clock (id, n) VALUES (1, 0);`)
    for (const t of UID_TABLES) {
      parts.push(`
        CREATE TRIGGER ${t}_tombstone AFTER DELETE ON ${t} WHEN OLD.uid IS NOT NULL BEGIN
          INSERT OR IGNORE INTO sync_tombstones (uid, kind, deleted_at)
            VALUES (OLD.uid, '${t}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        END;`)
    }
    for (const t of SYNCED_TABLES_V6) {
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        parts.push(`
          CREATE TRIGGER ${t}_clock_${op.toLowerCase()} AFTER ${op} ON ${t} BEGIN
            UPDATE sync_clock SET n = n + 1 WHERE id = 1;
          END;`)
      }
    }
    db.exec(parts.join('\n'))
  },
  // 7: any number of options (labels past E), per-option marks, short-answer questions with
  // accepted answers, an image per question, and the images that came with a quiz.
  (db) => {
    db.exec(`
      CREATE TABLE questions_v7 (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('single', 'multi', 'written', 'short')),
        marks REAL NOT NULL CHECK (marks > 0),
        explanation TEXT,
        topic TEXT,
        model_answer TEXT,
        mark_scheme_json TEXT,
        answers_json TEXT,
        image TEXT,
        UNIQUE (quiz_version_id, position)
      );
      INSERT INTO questions_v7 (id, quiz_version_id, position, prompt, type, marks, explanation, topic, model_answer, mark_scheme_json)
        SELECT id, quiz_version_id, position, prompt, type, marks, explanation, topic, model_answer, mark_scheme_json FROM questions;
      DROP TABLE questions;
      ALTER TABLE questions_v7 RENAME TO questions;

      CREATE TABLE options_v7 (
        id INTEGER PRIMARY KEY,
        question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        label TEXT NOT NULL CHECK (label <> '' AND label NOT GLOB '*[^A-Z]*'),
        text TEXT NOT NULL,
        is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
        marks REAL,
        UNIQUE (question_id, label)
      );
      INSERT INTO options_v7 (id, question_id, label, text, is_correct)
        SELECT id, question_id, label, text, is_correct FROM options;
      DROP TABLE options;
      ALTER TABLE options_v7 RENAME TO options;

      CREATE TABLE quiz_assets (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        mime TEXT NOT NULL,
        data BLOB NOT NULL,
        UNIQUE (quiz_version_id, path)
      );
    `)
    // Dropping a table drops its triggers, so put back the ones sync relies on.
    db.exec([clockTriggers('questions'), clockTriggers('options'), clockTriggers('quiz_assets')].join('\n'))
  },
  // 8: matching questions, a scoring mode per question, groups of questions that share a stem,
  // rules for checking short answers, feedback and pinning per option, a match answer per
  // response, and default settings per quiz (scoring, time limit, option shuffling).
  (db) => {
    db.exec(`
      CREATE TABLE questions_v8 (
        id INTEGER PRIMARY KEY,
        quiz_version_id INTEGER NOT NULL REFERENCES quiz_versions(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('single', 'multi', 'written', 'short', 'match')),
        marks REAL NOT NULL CHECK (marks > 0),
        explanation TEXT,
        topic TEXT,
        model_answer TEXT,
        mark_scheme_json TEXT,
        answers_json TEXT,
        image TEXT,
        scoring TEXT CHECK (scoring IS NULL OR scoring IN ('strict', 'partial', 'moodle', 'custom')),
        group_key TEXT,
        group_stem TEXT,
        items_json TEXT,
        match_json TEXT,
        answer_rules TEXT,
        UNIQUE (quiz_version_id, position)
      );
      INSERT INTO questions_v8 (id, quiz_version_id, position, prompt, type, marks, explanation, topic, model_answer,
          mark_scheme_json, answers_json, image)
        SELECT id, quiz_version_id, position, prompt, type, marks, explanation, topic, model_answer,
          mark_scheme_json, answers_json, image FROM questions;
      DROP TABLE questions;
      ALTER TABLE questions_v8 RENAME TO questions;

      ALTER TABLE options ADD COLUMN feedback TEXT;
      ALTER TABLE options ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE responses ADD COLUMN match_json TEXT;
      ALTER TABLE quizzes ADD COLUMN settings_json TEXT;
    `)
    db.exec(clockTriggers('questions'))
  },
  // 9: a stable id per question (from the CSV's id column, or made from its content), where a
  // question comes from and the traps it sets; settings per module (a preset, topics); and a
  // kind per quiz, so each module can keep its generated practice sets in a quiz of their own.
  (db) => {
    db.exec(`
      ALTER TABLE questions ADD COLUMN qkey TEXT;
      ALTER TABLE questions ADD COLUMN source TEXT;
      ALTER TABLE questions ADD COLUMN traps_json TEXT;
      ALTER TABLE modules ADD COLUMN settings_json TEXT;
      ALTER TABLE quizzes ADD COLUMN kind TEXT NOT NULL DEFAULT 'quiz' CHECK (kind IN ('quiz', 'bank'));
    `)
    // Questions imported before ids existed get one from their content, as new ones do.
    const qs = db.prepare('SELECT id, prompt FROM questions').all() as { id: number; prompt: string }[]
    const opts = db.prepare('SELECT text FROM options WHERE question_id = ? ORDER BY length(label), label').pluck()
    const set = db.prepare('UPDATE questions SET qkey = ? WHERE id = ?')
    for (const q of qs) set.run(contentKey(q.prompt, opts.all(q.id) as string[]), q.id)
    db.exec('CREATE INDEX questions_qkey ON questions (qkey)')
  },
  // 10: drafts Claude writes can carry their images (SVG drawings, by path) and an exam preset,
  // so a draft can be any quiz a CSV can be.
  (db) => {
    db.exec(`
      ALTER TABLE quiz_drafts ADD COLUMN assets_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE quiz_drafts ADD COLUMN preset TEXT;
    `)
  },
  // 11: the working a student shows for a short answer, marked against the question's mark scheme
  // when the final answer is wrong.
  (db) => {
    db.exec('ALTER TABLE responses ADD COLUMN working TEXT;')
  },
  // 12: study packs (Claude's analysis of chosen attempts, which Tally lays out as PDFs), and
  // Claude's explanation of a mistake, kept with the answer it explains.
  (db) => {
    db.exec(`
      ALTER TABLE responses ADD COLUMN mistake_json TEXT;
      CREATE TABLE study_packs (
        id INTEGER PRIMARY KEY,
        uid TEXT,
        module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        scope_json TEXT NOT NULL,
        stats_json TEXT NOT NULL,
        content_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX study_packs_module ON study_packs(module_id);
      CREATE UNIQUE INDEX study_packs_uid ON study_packs(uid);
      CREATE TRIGGER study_packs_uid AFTER INSERT ON study_packs WHEN NEW.uid IS NULL BEGIN
        UPDATE study_packs SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
      END;
      CREATE TRIGGER study_packs_tombstone AFTER DELETE ON study_packs WHEN OLD.uid IS NOT NULL BEGIN
        INSERT OR IGNORE INTO sync_tombstones (uid, kind, deleted_at)
          VALUES (OLD.uid, 'study_packs', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
      END;
    `)
    db.exec(clockTriggers('study_packs'))
  },
  // 13: hints (written with the question, shown only if the student turns them on), "I don't
  // know" and hints used per answer, and highlights, notes and questions to Claude on materials.
  (db) => {
    db.exec(`
      ALTER TABLE questions ADD COLUMN hint TEXT;
      ALTER TABLE responses ADD COLUMN unsure INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE responses ADD COLUMN hint_used INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE doc_marks (
        id INTEGER PRIMARY KEY,
        uid TEXT,
        material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
        page INTEGER NOT NULL CHECK (page > 0),
        quote TEXT NOT NULL,
        rects_json TEXT NOT NULL DEFAULT '[]',
        colour TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        question TEXT,
        answer TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX doc_marks_material ON doc_marks(material_id, page);
      CREATE UNIQUE INDEX doc_marks_uid ON doc_marks(uid);
      CREATE TRIGGER doc_marks_uid AFTER INSERT ON doc_marks WHEN NEW.uid IS NULL BEGIN
        UPDATE doc_marks SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
      END;
      CREATE TRIGGER doc_marks_tombstone AFTER DELETE ON doc_marks WHEN OLD.uid IS NOT NULL BEGIN
        INSERT OR IGNORE INTO sync_tombstones (uid, kind, deleted_at)
          VALUES (OLD.uid, 'doc_marks', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
      END;
    `)
    db.exec(clockTriggers('doc_marks'))
  },
  // 14: topic packs (slideshows Claude writes to teach a topic, which Tally lays out as PDFs).
  (db) => {
    db.exec(`
      CREATE TABLE topic_packs (
        id INTEGER PRIMARY KEY,
        uid TEXT,
        module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        request_json TEXT NOT NULL,
        materials_json TEXT NOT NULL DEFAULT '[]',
        content_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX topic_packs_module ON topic_packs(module_id);
      CREATE UNIQUE INDEX topic_packs_uid ON topic_packs(uid);
      CREATE TRIGGER topic_packs_uid AFTER INSERT ON topic_packs WHEN NEW.uid IS NULL BEGIN
        UPDATE topic_packs SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
      END;
      CREATE TRIGGER topic_packs_tombstone AFTER DELETE ON topic_packs WHEN OLD.uid IS NOT NULL BEGIN
        INSERT OR IGNORE INTO sync_tombstones (uid, kind, deleted_at)
          VALUES (OLD.uid, 'topic_packs', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
      END;
    `)
    db.exec(clockTriggers('topic_packs'))
  }
]

export const SCHEMA_VERSION = MIGRATIONS.length

export const REQUIRED_TABLES = [
  'modules',
  'quizzes',
  'quiz_versions',
  'questions',
  'options',
  'attempts',
  'responses',
  'settings'
]
