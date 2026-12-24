-- The reading split's test terrain (READING-SPLIT.md §7). A terrain file in format 1, cut
-- down to the tables src/readingsplit.js reads and the subjects its vectors need.
-- Made up, and public: every id and level is this file's own (the words also in kanji-terrain's
-- format fixture have the ids they have there), and nothing here may be copied from WaniKani or
-- from a real terrain file. The words, readings and parts of kanji are what any dictionary gives,
-- and the relations are cut to the keys the split reads. Edited by hand.
PRAGMA user_version = 1;
PRAGMA application_id = 1263817294;
BEGIN;
CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE subject (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('radical', 'kanji', 'vocabulary', 'kana_vocabulary')),
    level INTEGER NOT NULL,
    characters TEXT,
    component_of_count INTEGER NOT NULL
);
CREATE TABLE relation (
    a INTEGER NOT NULL REFERENCES subject (id),
    b INTEGER NOT NULL REFERENCES subject (id),
    type TEXT NOT NULL,
    dimension TEXT NOT NULL,
    directed INTEGER NOT NULL CHECK (directed IN (0, 1)),
    evidence TEXT NOT NULL,
    sources TEXT NOT NULL,
    PRIMARY KEY (type, a, b),
    CHECK (a <> b),
    CHECK (directed = 1 OR a < b)
) WITHOUT ROWID;
CREATE INDEX relation_by_a ON relation (a, type);
CREATE INDEX relation_by_b ON relation (b, type);
CREATE TABLE word_reading (
    subject INTEGER NOT NULL REFERENCES subject (id),
    reading TEXT NOT NULL,
    aligned INTEGER NOT NULL CHECK (aligned IN (0, 1)),
    method TEXT,
    irregular TEXT NOT NULL,
    jmdict TEXT NOT NULL,
    sources TEXT NOT NULL,
    PRIMARY KEY (subject, reading)
) WITHOUT ROWID;
CREATE TABLE alignment (
    subject INTEGER NOT NULL,
    reading TEXT NOT NULL,
    position INTEGER NOT NULL,
    characters TEXT NOT NULL,
    kana TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('kanji', 'kanji_group', 'kana')),
    kanji INTEGER REFERENCES subject (id),
    base_reading TEXT,
    reading_type TEXT,
    changes TEXT,
    PRIMARY KEY (subject, reading, position),
    FOREIGN KEY (subject, reading) REFERENCES word_reading (subject, reading)
) WITHOUT ROWID;
CREATE INDEX alignment_by_kanji ON alignment (kanji, subject);
CREATE TABLE subject_reading (
    subject INTEGER NOT NULL REFERENCES subject (id),
    position INTEGER NOT NULL,
    reading TEXT NOT NULL,
    hiragana TEXT NOT NULL,
    is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
    reading_type TEXT,
    accepted INTEGER NOT NULL CHECK (accepted IN (0, 1)),
    PRIMARY KEY (subject, position)
) WITHOUT ROWID;
CREATE INDEX subject_reading_by_hiragana ON subject_reading (hiragana);
INSERT INTO meta VALUES ('format_version', '1');
INSERT INTO meta VALUES ('notice', 'READING SPLIT FIXTURE: a hand-checked excerpt for practice-sink''s tests.');
INSERT INTO meta VALUES ('version', 'reading-split-fixture-2');
-- 人 (kanji 20420)
INSERT INTO subject VALUES (20420, 'kanji', 15, '人', 0);
INSERT INTO subject_reading VALUES (20420, 0, 'にん', 'にん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20420, 1, 'じん', 'じん', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20420, 2, 'ひと', 'ひと', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20420, 3, 'と', 'と', 0, 'kunyomi', 0);
-- 上 (kanji 20440)
INSERT INTO subject VALUES (20440, 'kanji', 29, '上', 0);
INSERT INTO subject_reading VALUES (20440, 0, 'じょう', 'じょう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20440, 1, 'うえ', 'うえ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20440, 2, 'あ', 'あ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20440, 3, 'のぼ', 'のぼ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20440, 4, 'うわ', 'うわ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20440, 5, 'かみ', 'かみ', 0, 'kunyomi', 0);
-- 大 (kanji 20460)
INSERT INTO subject VALUES (20460, 'kanji', 43, '大', 0);
INSERT INTO subject_reading VALUES (20460, 0, 'たい', 'たい', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20460, 1, 'だい', 'だい', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20460, 2, 'おお', 'おお', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20460, 3, 'ひろ', 'ひろ', 0, 'nanori', 0);
-- 山 (kanji 20470)
INSERT INTO subject VALUES (20470, 'kanji', 50, '山', 0);
INSERT INTO subject_reading VALUES (20470, 0, 'さん', 'さん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20470, 1, 'やま', 'やま', 0, 'kunyomi', 0);
-- 土 (kanji 20480)
INSERT INTO subject VALUES (20480, 'kanji', 57, '土', 0);
INSERT INTO subject_reading VALUES (20480, 0, 'ど', 'ど', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20480, 1, 'と', 'と', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20480, 2, 'つち', 'つち', 0, 'kunyomi', 0);
-- 丁 (kanji 20490)
INSERT INTO subject VALUES (20490, 'kanji', 4, '丁', 0);
INSERT INTO subject_reading VALUES (20490, 0, 'ちょう', 'ちょう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20490, 1, 'てい', 'てい', 0, 'onyomi', 0);
-- 手 (kanji 20500)
INSERT INTO subject VALUES (20500, 'kanji', 11, '手', 0);
INSERT INTO subject_reading VALUES (20500, 0, 'て', 'て', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (20500, 1, 'しゅ', 'しゅ', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20500, 2, 'ず', 'ず', 0, 'onyomi', 0);
-- 外 (kanji 20580)
INSERT INTO subject VALUES (20580, 'kanji', 7, '外', 0);
INSERT INTO subject_reading VALUES (20580, 0, 'がい', 'がい', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20580, 1, 'そと', 'そと', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20580, 2, 'はず', 'はず', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20580, 3, 'ほか', 'ほか', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20580, 4, 'と', 'と', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20580, 5, 'げ', 'げ', 0, 'onyomi', 0);
-- 早 (kanji 20600)
INSERT INTO subject VALUES (20600, 'kanji', 21, '早', 0);
INSERT INTO subject_reading VALUES (20600, 0, 'そう', 'そう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20600, 1, 'はや', 'はや', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20600, 2, 'さ', 'さ', 0, 'kunyomi', 0);
-- 交 (kanji 20620)
INSERT INTO subject VALUES (20620, 'kanji', 35, '交', 0);
INSERT INTO subject_reading VALUES (20620, 0, 'こう', 'こう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20620, 1, 'まじ', 'まじ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20620, 2, 'ま', 'ま', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20620, 3, 'か', 'か', 0, 'kunyomi', 0);
-- 学 (kanji 20650)
INSERT INTO subject VALUES (20650, 'kanji', 56, '学', 0);
INSERT INTO subject_reading VALUES (20650, 0, 'がく', 'がく', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20650, 1, 'まな', 'まな', 0, 'kunyomi', 0);
-- 両 (kanji 20670)
INSERT INTO subject VALUES (20670, 'kanji', 10, '両', 0);
INSERT INTO subject_reading VALUES (20670, 0, 'りょう', 'りょう', 1, 'onyomi', 1);
-- 辺 (kanji 20740)
INSERT INTO subject VALUES (20740, 'kanji', 59, '辺', 0);
INSERT INTO subject_reading VALUES (20740, 0, 'へん', 'へん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20740, 1, 'あた', 'あた', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20740, 2, 'べ', 'べ', 0, 'kunyomi', 0);
-- 未 (kanji 20760)
INSERT INTO subject VALUES (20760, 'kanji', 13, '未', 0);
INSERT INTO subject_reading VALUES (20760, 0, 'み', 'み', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20760, 1, 'ま', 'ま', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20760, 2, 'いま', 'いま', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20760, 3, 'ひつじ', 'ひつじ', 0, 'kunyomi', 0);
-- 末 (kanji 20770)
INSERT INTO subject VALUES (20770, 'kanji', 20, '末', 0);
INSERT INTO subject_reading VALUES (20770, 0, 'まつ', 'まつ', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20770, 1, 'すえ', 'すえ', 0, 'kunyomi', 0);
-- 校 (kanji 20780)
INSERT INTO subject VALUES (20780, 'kanji', 27, '校', 0);
INSERT INTO subject_reading VALUES (20780, 0, 'こう', 'こう', 1, 'onyomi', 1);
-- 紙 (kanji 20800)
INSERT INTO subject VALUES (20800, 'kanji', 41, '紙', 0);
INSERT INTO subject_reading VALUES (20800, 0, 'かみ', 'かみ', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (20800, 1, 'し', 'し', 0, 'onyomi', 0);
-- 場 (kanji 20830)
INSERT INTO subject VALUES (20830, 'kanji', 2, '場', 0);
INSERT INTO subject_reading VALUES (20830, 0, 'じょう', 'じょう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20830, 1, 'ば', 'ば', 0, 'kunyomi', 0);
-- 服 (kanji 20840)
INSERT INTO subject VALUES (20840, 'kanji', 9, '服', 0);
INSERT INTO subject_reading VALUES (20840, 0, 'ふく', 'ふく', 1, 'onyomi', 1);
-- 表 (kanji 20860)
INSERT INTO subject VALUES (20860, 'kanji', 23, '表', 0);
INSERT INTO subject_reading VALUES (20860, 0, 'ひょう', 'ひょう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20860, 1, 'あらわ', 'あらわ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20860, 2, 'おもて', 'おもて', 0, 'kunyomi', 0);
-- 度 (kanji 20870)
INSERT INTO subject VALUES (20870, 'kanji', 30, '度', 0);
INSERT INTO subject_reading VALUES (20870, 0, 'ど', 'ど', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20870, 1, 'たく', 'たく', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20870, 2, 'たび', 'たび', 0, 'kunyomi', 0);
-- 発 (kanji 20880)
INSERT INTO subject VALUES (20880, 'kanji', 37, '発', 0);
INSERT INTO subject_reading VALUES (20880, 0, 'はつ', 'はつ', 1, 'onyomi', 1);
-- 岸 (kanji 20980)
INSERT INTO subject VALUES (20980, 'kanji', 47, '岸', 0);
INSERT INTO subject_reading VALUES (20980, 0, 'がん', 'がん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20980, 1, 'きし', 'きし', 0, 'kunyomi', 0);
-- 旅 (kanji 21020)
INSERT INTO subject VALUES (21020, 'kanji', 15, '旅', 0);
INSERT INTO subject_reading VALUES (21020, 0, 'りょ', 'りょ', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21020, 1, 'たび', 'たび', 0, 'kunyomi', 0);
-- 悪 (kanji 21030)
INSERT INTO subject VALUES (21030, 'kanji', 22, '悪', 0);
INSERT INTO subject_reading VALUES (21030, 0, 'あく', 'あく', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21030, 1, 'お', 'お', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21030, 2, 'わる', 'わる', 0, 'kunyomi', 0);
-- 登 (kanji 21050)
INSERT INTO subject VALUES (21050, 'kanji', 36, '登', 0);
INSERT INTO subject_reading VALUES (21050, 0, 'とう', 'とう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21050, 1, 'と', 'と', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21050, 2, 'のぼ', 'のぼ', 0, 'kunyomi', 0);
-- 想 (kanji 21090)
INSERT INTO subject VALUES (21090, 'kanji', 4, '想', 0);
INSERT INTO subject_reading VALUES (21090, 0, 'そう', 'そう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21090, 1, 'そ', 'そ', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21090, 2, 'おも', 'おも', 0, 'kunyomi', 0);
-- 感 (kanji 21100)
INSERT INTO subject VALUES (21100, 'kanji', 11, '感', 0);
INSERT INTO subject_reading VALUES (21100, 0, 'かん', 'かん', 1, 'onyomi', 1);
-- 固 (kanji 21120)
INSERT INTO subject VALUES (21120, 'kanji', 25, '固', 0);
INSERT INTO subject_reading VALUES (21120, 0, 'こ', 'こ', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21120, 1, 'かた', 'かた', 0, 'kunyomi', 0);
-- 束 (kanji 21140)
INSERT INTO subject VALUES (21140, 'kanji', 39, '束', 0);
INSERT INTO subject_reading VALUES (21140, 0, 'そく', 'そく', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21140, 1, 'たば', 'たば', 0, 'kunyomi', 0);
-- 松 (kanji 21150)
INSERT INTO subject VALUES (21150, 'kanji', 46, '松', 0);
INSERT INTO subject_reading VALUES (21150, 0, 'まつ', 'まつ', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (21150, 1, 'しょう', 'しょう', 0, 'onyomi', 0);
-- 岩 (kanji 21160)
INSERT INTO subject VALUES (21160, 'kanji', 53, '岩', 0);
INSERT INTO subject_reading VALUES (21160, 0, 'いわ', 'いわ', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (21160, 1, 'がん', 'がん', 0, 'onyomi', 0);
-- 変 (kanji 21180)
INSERT INTO subject VALUES (21180, 'kanji', 7, '変', 0);
INSERT INTO subject_reading VALUES (21180, 0, 'へん', 'へん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21180, 1, 'か', 'か', 0, 'kunyomi', 0);
-- 塩 (kanji 21240)
INSERT INTO subject VALUES (21240, 'kanji', 49, '塩', 0);
INSERT INTO subject_reading VALUES (21240, 0, 'しお', 'しお', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (21240, 1, 'えん', 'えん', 0, 'onyomi', 0);
-- 非 (kanji 21260)
INSERT INTO subject VALUES (21260, 'kanji', 3, '非', 0);
INSERT INTO subject_reading VALUES (21260, 0, 'ひ', 'ひ', 1, 'onyomi', 1);
-- 困 (kanji 21320)
INSERT INTO subject VALUES (21320, 'kanji', 45, '困', 0);
INSERT INTO subject_reading VALUES (21320, 0, 'こん', 'こん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21320, 1, 'こま', 'こま', 0, 'kunyomi', 0);
-- 機 (kanji 21330)
INSERT INTO subject VALUES (21330, 'kanji', 52, '機', 0);
INSERT INTO subject_reading VALUES (21330, 0, 'き', 'き', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21330, 1, 'はた', 'はた', 0, 'kunyomi', 0);
-- 嫌 (kanji 21340)
INSERT INTO subject VALUES (21340, 'kanji', 59, '嫌', 0);
INSERT INTO subject_reading VALUES (21340, 0, 'けん', 'けん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21340, 1, 'げん', 'げん', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21340, 2, 'いや', 'いや', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21340, 3, 'きら', 'きら', 0, 'kunyomi', 0);
-- 産 (kanji 21360)
INSERT INTO subject VALUES (21360, 'kanji', 13, '産', 0);
INSERT INTO subject_reading VALUES (21360, 0, 'さん', 'さん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21360, 1, 'う', 'う', 0, 'kunyomi', 0);
-- 倒 (kanji 21370)
INSERT INTO subject VALUES (21370, 'kanji', 20, '倒', 0);
INSERT INTO subject_reading VALUES (21370, 0, 'とう', 'とう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21370, 1, 'たお', 'たお', 0, 'kunyomi', 0);
-- 罪 (kanji 21400)
INSERT INTO subject VALUES (21400, 'kanji', 41, '罪', 0);
INSERT INTO subject_reading VALUES (21400, 0, 'ざい', 'ざい', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21400, 1, 'つみ', 'つみ', 0, 'kunyomi', 0);
-- 派 (kanji 21460)
INSERT INTO subject VALUES (21460, 'kanji', 23, '派', 0);
INSERT INTO subject_reading VALUES (21460, 0, 'は', 'は', 1, 'onyomi', 1);
-- 領 (kanji 21490)
INSERT INTO subject VALUES (21490, 'kanji', 44, '領', 0);
INSERT INTO subject_reading VALUES (21490, 0, 'りょう', 'りょう', 1, 'onyomi', 1);
-- 域 (kanji 21510)
INSERT INTO subject VALUES (21510, 'kanji', 58, '域', 0);
INSERT INTO subject_reading VALUES (21510, 0, 'いき', 'いき', 1, 'onyomi', 1);
-- 衣 (kanji 21590)
INSERT INTO subject VALUES (21590, 'kanji', 54, '衣', 0);
INSERT INTO subject_reading VALUES (21590, 0, 'い', 'い', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21590, 1, 'え', 'え', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21590, 2, 'ころも', 'ころも', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21590, 3, 'きぬ', 'きぬ', 0, 'kunyomi', 0);
-- 床 (kanji 21600)
INSERT INTO subject VALUES (21600, 'kanji', 1, '床', 0);
INSERT INTO subject_reading VALUES (21600, 0, 'ゆか', 'ゆか', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (21600, 1, 'とこ', 'とこ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21600, 2, 'しょう', 'しょう', 0, 'onyomi', 0);
-- 上 (vocabulary 21740)
INSERT INTO subject VALUES (21740, 'vocabulary', 39, '上', 0);
INSERT INTO subject_reading VALUES (21740, 0, 'うえ', 'うえ', 1, NULL, 1);
INSERT INTO word_reading VALUES (21740, 'うえ', 1, 'exact', '[]', '["1352130"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21740, 'うえ', 0, '上', 'うえ', 'kanji', 20440, 'うえ', 'kunyomi', '[]');
-- 上げる (vocabulary 21750)
INSERT INTO subject VALUES (21750, 'vocabulary', 46, '上げる', 0);
INSERT INTO subject_reading VALUES (21750, 0, 'あげる', 'あげる', 1, NULL, 1);
INSERT INTO word_reading VALUES (21750, 'あげる', 1, 'exact', '[]', '["1352320"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21750, 'あげる', 0, '上', 'あ', 'kanji', 20440, 'あ', 'kunyomi', '[]');
INSERT INTO alignment VALUES (21750, 'あげる', 1, 'げる', 'げる', 'kana', NULL, NULL, NULL, NULL);
-- 大人 (vocabulary 21810)
INSERT INTO subject VALUES (21810, 'vocabulary', 28, '大人', 0);
INSERT INTO subject_reading VALUES (21810, 0, 'おとな', 'おとな', 1, NULL, 1);
INSERT INTO word_reading VALUES (21810, 'おとな', 1, 'exact', '["jukujikun","kanji_group"]', '["1414170"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21810, 'おとな', 0, '大人', 'おとな', 'kanji_group', NULL, NULL, NULL, NULL);
-- 外 (vocabulary 21850)
INSERT INTO subject VALUES (21850, 'vocabulary', 56, '外', 0);
INSERT INTO subject_reading VALUES (21850, 0, 'そと', 'そと', 1, NULL, 1);
INSERT INTO word_reading VALUES (21850, 'そと', 1, 'exact', '[]', '["1203250"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21850, 'そと', 0, '外', 'そと', 'kanji', 20580, 'そと', 'kunyomi', '[]');
-- 外れる (vocabulary 21880)
INSERT INTO subject VALUES (21880, 'vocabulary', 17, '外れる', 0);
INSERT INTO subject_reading VALUES (21880, 0, 'はずれる', 'はずれる', 1, NULL, 1);
INSERT INTO word_reading VALUES (21880, 'はずれる', 1, 'exact', '[]', '["1203310"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21880, 'はずれる', 0, '外', 'はず', 'kanji', 20580, 'はず', 'kunyomi', '[]');
INSERT INTO alignment VALUES (21880, 'はずれる', 1, 'れる', 'れる', 'kana', NULL, NULL, NULL, NULL);
-- 早い (vocabulary 21900)
INSERT INTO subject VALUES (21900, 'vocabulary', 31, '早い', 0);
INSERT INTO subject_reading VALUES (21900, 0, 'はやい', 'はやい', 1, NULL, 1);
INSERT INTO word_reading VALUES (21900, 'はやい', 1, 'exact', '[]', '["1404975"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21900, 'はやい', 0, '早', 'はや', 'kanji', 20600, 'はや', 'kunyomi', '[]');
INSERT INTO alignment VALUES (21900, 'はやい', 1, 'い', 'い', 'kana', NULL, NULL, NULL, NULL);
-- 早々 (vocabulary 21910)
INSERT INTO subject VALUES (21910, 'vocabulary', 38, '早々', 0);
INSERT INTO subject_reading VALUES (21910, 0, 'そうそう', 'そうそう', 1, NULL, 1);
INSERT INTO subject_reading VALUES (21910, 1, 'はやばや', 'はやばや', 0, NULL, 1);
INSERT INTO word_reading VALUES (21910, 'そうそう', 1, 'exact', '[]', '["1596420"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO word_reading VALUES (21910, 'はやばや', 1, 'exact', '[]', '["2659710"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21910, 'そうそう', 0, '早', 'そう', 'kanji', 20600, 'そう', 'onyomi', '[]');
INSERT INTO alignment VALUES (21910, 'そうそう', 1, '々', 'そう', 'kanji', 20600, 'そう', 'onyomi', '[]');
INSERT INTO alignment VALUES (21910, 'はやばや', 0, '早', 'はや', 'kanji', 20600, 'はや', 'kunyomi', '[]');
INSERT INTO alignment VALUES (21910, 'はやばや', 1, '々', 'ばや', 'kanji', 20600, 'はや', 'kunyomi', '["rendaku"]');
-- 交ぜる (vocabulary 21930)
INSERT INTO subject VALUES (21930, 'vocabulary', 52, '交ぜる', 0);
INSERT INTO subject_reading VALUES (21930, 0, 'まぜる', 'まぜる', 1, NULL, 1);
INSERT INTO word_reading VALUES (21930, 'まぜる', 1, 'exact', '[]', '["1290310"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21930, 'まぜる', 0, '交', 'ま', 'kanji', 20620, 'ま', 'kunyomi', '[]');
INSERT INTO alignment VALUES (21930, 'まぜる', 1, 'ぜる', 'ぜる', 'kana', NULL, NULL, NULL, NULL);
-- 学校 (vocabulary 22050)
INSERT INTO subject VALUES (22050, 'vocabulary', 16, '学校', 0);
INSERT INTO subject_reading VALUES (22050, 0, 'がっこう', 'がっこう', 1, NULL, 1);
INSERT INTO word_reading VALUES (22050, 'がっこう', 1, 'exact', '[]', '["1206730"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22050, 'がっこう', 0, '学', 'がっ', 'kanji', 20650, 'がく', 'onyomi', '["sokuon"]');
INSERT INTO alignment VALUES (22050, 'がっこう', 1, '校', 'こう', 'kanji', 20780, 'こう', 'onyomi', '[]');
-- 手紙 (vocabulary 22060)
INSERT INTO subject VALUES (22060, 'vocabulary', 23, '手紙', 0);
INSERT INTO subject_reading VALUES (22060, 0, 'てがみ', 'てがみ', 1, NULL, 1);
INSERT INTO word_reading VALUES (22060, 'てがみ', 1, 'exact', '[]', '["1327720"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22060, 'てがみ', 0, '手', 'て', 'kanji', 20500, 'て', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22060, 'てがみ', 1, '紙', 'がみ', 'kanji', 20800, 'かみ', 'kunyomi', '["rendaku"]');
-- 服 (vocabulary 22120)
INSERT INTO subject VALUES (22120, 'vocabulary', 5, '服', 0);
INSERT INTO subject_reading VALUES (22120, 0, 'ふく', 'ふく', 1, NULL, 1);
INSERT INTO word_reading VALUES (22120, 'ふく', 1, 'exact', '[]', '["1500940"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22120, 'ふく', 0, '服', 'ふく', 'kanji', 20840, 'ふく', 'onyomi', '[]');
-- 丁度 (vocabulary 22130)
INSERT INTO subject VALUES (22130, 'vocabulary', 12, '丁度', 0);
INSERT INTO subject_reading VALUES (22130, 0, 'ちょうど', 'ちょうど', 1, NULL, 1);
INSERT INTO word_reading VALUES (22130, 'ちょうど', 1, 'exact', '["ateji"]', '["1427340"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22130, 'ちょうど', 0, '丁', 'ちょう', 'kanji', 20490, 'ちょう', 'onyomi', '[]');
INSERT INTO alignment VALUES (22130, 'ちょうど', 1, '度', 'ど', 'kanji', 20870, 'ど', 'onyomi', '[]');
-- 旅 (vocabulary 22160)
INSERT INTO subject VALUES (22160, 'vocabulary', 33, '旅', 0);
INSERT INTO subject_reading VALUES (22160, 0, 'たび', 'たび', 1, NULL, 1);
INSERT INTO word_reading VALUES (22160, 'たび', 1, 'exact', '[]', '["1553120"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22160, 'たび', 0, '旅', 'たび', 'kanji', 21020, 'たび', 'kunyomi', '[]');
-- 登山 (vocabulary 22180)
INSERT INTO subject VALUES (22180, 'vocabulary', 47, '登山', 0);
INSERT INTO subject_reading VALUES (22180, 0, 'とざん', 'とざん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22180, 'とざん', 1, 'exact', '[]', '["1444780"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22180, 'とざん', 0, '登', 'と', 'kanji', 21050, 'と', 'onyomi', '[]');
INSERT INTO alignment VALUES (22180, 'とざん', 1, '山', 'ざん', 'kanji', 20470, 'さん', 'onyomi', '["rendaku"]');
-- 交じる (vocabulary 22200)
INSERT INTO subject VALUES (22200, 'vocabulary', 1, '交じる', 0);
INSERT INTO subject_reading VALUES (22200, 0, 'まじる', 'まじる', 1, NULL, 1);
INSERT INTO word_reading VALUES (22200, 'まじる', 1, 'exact', '[]', '["1603930"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22200, 'まじる', 0, '交', 'ま', 'kanji', 20620, 'ま', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22200, 'まじる', 1, 'じる', 'じる', 'kana', NULL, NULL, NULL, NULL);
-- 感想 (vocabulary 22220)
INSERT INTO subject VALUES (22220, 'vocabulary', 15, '感想', 0);
INSERT INTO subject_reading VALUES (22220, 0, 'かんそう', 'かんそう', 1, NULL, 1);
INSERT INTO word_reading VALUES (22220, 'かんそう', 1, 'exact', '[]', '["1212480"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22220, 'かんそう', 0, '感', 'かん', 'kanji', 21100, 'かん', 'onyomi', '[]');
INSERT INTO alignment VALUES (22220, 'かんそう', 1, '想', 'そう', 'kanji', 21090, 'そう', 'onyomi', '[]');
-- 束 (vocabulary 22240)
INSERT INTO subject VALUES (22240, 'vocabulary', 29, '束', 0);
INSERT INTO subject_reading VALUES (22240, 0, 'たば', 'たば', 1, NULL, 1);
INSERT INTO word_reading VALUES (22240, 'たば', 1, 'exact', '[]', '["1404450"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22240, 'たば', 0, '束', 'たば', 'kanji', 21140, 'たば', 'kunyomi', '[]');
-- 松 (vocabulary 22250)
INSERT INTO subject VALUES (22250, 'vocabulary', 36, '松', 0);
INSERT INTO subject_reading VALUES (22250, 0, 'まつ', 'まつ', 1, NULL, 1);
INSERT INTO word_reading VALUES (22250, 'まつ', 1, 'exact', '[]', '["1349860"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22250, 'まつ', 0, '松', 'まつ', 'kanji', 21150, 'まつ', 'kunyomi', '[]');
-- 大変 (vocabulary 22260)
INSERT INTO subject VALUES (22260, 'vocabulary', 43, '大変', 0);
INSERT INTO subject_reading VALUES (22260, 0, 'たいへん', 'たいへん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22260, 'たいへん', 1, 'exact', '[]', '["1415000"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22260, 'たいへん', 0, '大', 'たい', 'kanji', 20460, 'たい', 'onyomi', '[]');
INSERT INTO alignment VALUES (22260, 'たいへん', 1, '変', 'へん', 'kanji', 21180, 'へん', 'onyomi', '[]');
-- 困る (vocabulary 22370)
INSERT INTO subject VALUES (22370, 'vocabulary', 60, '困る', 0);
INSERT INTO subject_reading VALUES (22370, 0, 'こまる', 'こまる', 1, NULL, 1);
INSERT INTO word_reading VALUES (22370, 'こまる', 1, 'exact', '[]', '["1289590"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22370, 'こまる', 0, '困', 'こま', 'kanji', 21320, 'こま', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22370, 'こまる', 1, 'る', 'る', 'kana', NULL, NULL, NULL, NULL);
-- 倒産 (vocabulary 22410)
INSERT INTO subject VALUES (22410, 'vocabulary', 28, '倒産', 0);
INSERT INTO subject_reading VALUES (22410, 0, 'とうさん', 'とうさん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22410, 'とうさん', 1, 'exact', '[]', '["1445890"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22410, 'とうさん', 0, '倒', 'とう', 'kanji', 21370, 'とう', 'onyomi', '[]');
INSERT INTO alignment VALUES (22410, 'とうさん', 1, '産', 'さん', 'kanji', 21360, 'さん', 'onyomi', '[]');
-- 機嫌 (vocabulary 22430)
INSERT INTO subject VALUES (22430, 'vocabulary', 42, '機嫌', 0);
INSERT INTO subject_reading VALUES (22430, 0, 'きげん', 'きげん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22430, 'きげん', 1, 'exact', '[]', '["1220930"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22430, 'きげん', 0, '機', 'き', 'kanji', 21330, 'き', 'onyomi', '[]');
INSERT INTO alignment VALUES (22430, 'きげん', 1, '嫌', 'げん', 'kanji', 21340, 'げん', 'onyomi', '[]');
-- 発表 (vocabulary 22460)
INSERT INTO subject VALUES (22460, 'vocabulary', 3, '発表', 0);
INSERT INTO subject_reading VALUES (22460, 0, 'はっぴょう', 'はっぴょう', 1, NULL, 1);
INSERT INTO word_reading VALUES (22460, 'はっぴょう', 1, 'exact', '[]', '["1477840"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22460, 'はっぴょう', 0, '発', 'はっ', 'kanji', 20880, 'はつ', 'onyomi', '["sokuon"]');
INSERT INTO alignment VALUES (22460, 'はっぴょう', 1, '表', 'ぴょう', 'kanji', 20860, 'ひょう', 'onyomi', '["handakuten"]');
-- 領域 (vocabulary 22530)
INSERT INTO subject VALUES (22530, 'vocabulary', 52, '領域', 0);
INSERT INTO subject_reading VALUES (22530, 0, 'りょういき', 'りょういき', 1, NULL, 1);
INSERT INTO word_reading VALUES (22530, 'りょういき', 1, 'exact', '[]', '["1554720"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22530, 'りょういき', 0, '領', 'りょう', 'kanji', 21490, 'りょう', 'onyomi', '[]');
INSERT INTO alignment VALUES (22530, 'りょういき', 1, '域', 'いき', 'kanji', 21510, 'いき', 'onyomi', '[]');
-- 床 (vocabulary 22660)
INSERT INTO subject VALUES (22660, 'vocabulary', 23, '床', 0);
INSERT INTO subject_reading VALUES (22660, 0, 'ゆか', 'ゆか', 1, NULL, 1);
INSERT INTO word_reading VALUES (22660, 'ゆか', 1, 'exact', '[]', '["1349380"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22660, 'ゆか', 0, '床', 'ゆか', 'kanji', 21600, 'ゆか', 'kunyomi', '[]');
-- 衣服 (vocabulary 22720)
INSERT INTO subject VALUES (22720, 'vocabulary', 5, '衣服', 0);
INSERT INTO subject_reading VALUES (22720, 0, 'いふく', 'いふく', 1, NULL, 1);
INSERT INTO word_reading VALUES (22720, 'いふく', 1, 'exact', '[]', '["1158810"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22720, 'いふく', 0, '衣', 'い', 'kanji', 21590, 'い', 'onyomi', '[]');
INSERT INTO alignment VALUES (22720, 'いふく', 1, '服', 'ふく', 'kanji', 20840, 'ふく', 'onyomi', '[]');
-- 固まる (vocabulary 22730)
INSERT INTO subject VALUES (22730, 'vocabulary', 12, '固まる', 0);
INSERT INTO subject_reading VALUES (22730, 0, 'かたまる', 'かたまる', 1, NULL, 1);
INSERT INTO word_reading VALUES (22730, 'かたまる', 1, 'exact', '[]', '["1266550"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22730, 'かたまる', 0, '固', 'かた', 'kanji', 21120, 'かた', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22730, 'かたまる', 1, 'まる', 'まる', 'kana', NULL, NULL, NULL, NULL);
-- 嫌悪感 (vocabulary 22750)
INSERT INTO subject VALUES (22750, 'vocabulary', 40, '嫌悪感', 0);
INSERT INTO subject_reading VALUES (22750, 0, 'けんおかん', 'けんおかん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22750, 'けんおかん', 1, 'exact', '[]', '["2146500"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22750, 'けんおかん', 0, '嫌', 'けん', 'kanji', 21340, 'けん', 'onyomi', '[]');
INSERT INTO alignment VALUES (22750, 'けんおかん', 1, '悪', 'お', 'kanji', 21030, 'お', 'onyomi', '[]');
INSERT INTO alignment VALUES (22750, 'けんおかん', 2, '感', 'かん', 'kanji', 21100, 'かん', 'onyomi', '[]');
-- 嫌悪 (vocabulary 22770)
INSERT INTO subject VALUES (22770, 'vocabulary', 26, '嫌悪', 0);
INSERT INTO subject_reading VALUES (22770, 0, 'けんお', 'けんお', 1, NULL, 1);
INSERT INTO word_reading VALUES (22770, 'けんお', 1, 'exact', '[]', '["1257280"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22770, 'けんお', 0, '嫌', 'けん', 'kanji', 21340, 'けん', 'onyomi', '[]');
INSERT INTO alignment VALUES (22770, 'けんお', 1, '悪', 'お', 'kanji', 21030, 'お', 'onyomi', '[]');
-- お土産 (vocabulary 22840)
INSERT INTO subject VALUES (22840, 'vocabulary', 29, 'お土産', 0);
INSERT INTO subject_reading VALUES (22840, 0, 'おみやげ', 'おみやげ', 1, NULL, 1);
INSERT INTO word_reading VALUES (22840, 'おみやげ', 1, 'exact', '["kanji_group"]', '["1002500"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22840, 'おみやげ', 0, 'お', 'お', 'kana', NULL, NULL, NULL, NULL);
INSERT INTO alignment VALUES (22840, 'おみやげ', 1, '土産', 'みやげ', 'kanji_group', NULL, NULL, NULL, NULL);
-- 岩場 (vocabulary 23000)
INSERT INTO subject VALUES (23000, 'vocabulary', 21, '岩場', 0);
INSERT INTO subject_reading VALUES (23000, 0, 'いわば', 'いわば', 1, NULL, 1);
INSERT INTO word_reading VALUES (23000, 'いわば', 1, 'exact', '[]', '["1839100"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (23000, 'いわば', 0, '岩', 'いわ', 'kanji', 21160, 'いわ', 'kunyomi', '[]');
INSERT INTO alignment VALUES (23000, 'いわば', 1, '場', 'ば', 'kanji', 20830, 'ば', 'kunyomi', '[]');
-- 岩塩 (vocabulary 23010)
INSERT INTO subject VALUES (23010, 'vocabulary', 28, '岩塩', 0);
INSERT INTO subject_reading VALUES (23010, 0, 'がんえん', 'がんえん', 1, NULL, 1);
INSERT INTO word_reading VALUES (23010, 'がんえん', 1, 'exact', '[]', '["1217280"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (23010, 'がんえん', 0, '岩', 'がん', 'kanji', 21160, 'がん', 'onyomi', '[]');
INSERT INTO alignment VALUES (23010, 'がんえん', 1, '塩', 'えん', 'kanji', 21240, 'えん', 'onyomi', '[]');
-- 岸 (vocabulary 23020)
INSERT INTO subject VALUES (23020, 'vocabulary', 35, '岸', 0);
INSERT INTO subject_reading VALUES (23020, 0, 'きし', 'きし', 1, NULL, 1);
INSERT INTO word_reading VALUES (23020, 'きし', 1, 'exact', '[]', '["1217040"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (23020, 'きし', 0, '岸', 'きし', 'kanji', 20980, 'きし', 'kunyomi', '[]');
-- 岸辺 (vocabulary 23030)
INSERT INTO subject VALUES (23030, 'vocabulary', 42, '岸辺', 0);
INSERT INTO subject_reading VALUES (23030, 0, 'きしべ', 'きしべ', 1, NULL, 1);
INSERT INTO word_reading VALUES (23030, 'きしべ', 1, 'exact', '[]', '["1217060"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (23030, 'きしべ', 0, '岸', 'きし', 'kanji', 20980, 'きし', 'kunyomi', '[]');
INSERT INTO alignment VALUES (23030, 'きしべ', 1, '辺', 'べ', 'kanji', 20740, 'べ', 'kunyomi', '[]');
-- Relations among these subjects, of the types the split reads.
INSERT INTO relation VALUES (20470, 21160, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20470, 22180, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20480, 21600, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20480, 22660, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20580, 21880, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20620, 21930, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20620, 22200, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20740, 21490, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20740, 22530, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (20980, 23000, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21030, 22260, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21050, 22180, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21090, 22220, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21100, 22430, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21160, 23000, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21240, 23010, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21320, 22370, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21340, 22750, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21490, 21510, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21850, 21880, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21910, 22260, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21930, 22200, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (23000, 23020, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (23000, 23030, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21740, 20440, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21750, 20440, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21810, 20420, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (21810, 20460, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21850, 20580, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21880, 20580, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21900, 20600, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21910, 20600, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21930, 20620, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22050, 20650, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22050, 20780, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22060, 20500, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22060, 20800, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22120, 20840, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22130, 20490, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22130, 20870, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22160, 21020, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22180, 20470, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22180, 21050, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22200, 20620, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22220, 21090, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22220, 21100, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22240, 21140, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22250, 21150, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22260, 20460, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22260, 21180, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22370, 21320, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22410, 21360, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22410, 21370, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22430, 21330, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22430, 21340, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22460, 20860, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22460, 20880, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22530, 21490, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22530, 21510, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22660, 21600, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22720, 20840, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22720, 21590, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22730, 21120, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22750, 21030, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22750, 21100, 'has_component', 'component', 1, '{"position":2}', '["wanikani"]');
INSERT INTO relation VALUES (22750, 21340, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22770, 21030, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22770, 21340, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22840, 20480, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22840, 21360, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (23000, 20830, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (23000, 21160, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (23010, 21160, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (23010, 21240, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (23020, 20980, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (23030, 20740, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (23030, 20980, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (20420, 20460, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":3,"b_ranks_a":10,"similarity":0.666667}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20440, 20480, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_flashcards","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":3,"b_ranks_a":5,"distance":0.1366},"yencken_flashcards":{"cards":[5,37],"listed_by":[20440,20480]},"yencken_yeh_li":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.289}}', '["kanjidist_transport","wanikani","yencken_flashcards","yencken_yeh_li"]');
INSERT INTO relation VALUES (20440, 20490, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":17,"b_ranks_a":24,"distance":0.1855}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20440, 20580, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":6,"b_ranks_a":8,"distance":0.1535}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20440, 20670, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.289}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20440, 20760, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.289}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20440, 20770, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.289}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20470, 20670, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":5,"b_ranks_a":26,"distance":0.1834},"yencken_stroke_edit":{"a_ranks_b":3,"b_ranks_a":4,"similarity":0.5}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20470, 20980, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":20,"b_ranks_a":23,"distance":0.2086}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20470, 21160, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":10,"b_ranks_a":22,"distance":0.1963}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20480, 20500, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":4,"b_ranks_a":2,"similarity":0.577}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20490, 20760, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.333}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20490, 20770, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.333}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20580, 21260, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":21,"b_ranks_a":14,"distance":0.233}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20620, 20780, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":2,"b_ranks_a":8,"distance":0.1281}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20620, 21180, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit","yencken_yeh_li"],"yencken_stroke_edit":{"a_ranks_b":3,"b_ranks_a":2,"similarity":0.666667},"yencken_yeh_li":{"a_ranks_b":2,"b_ranks_a":5,"similarity":0.447}}', '["wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (20620, 21590, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":16,"b_ranks_a":22,"distance":0.178},"yencken_stroke_edit":{"a_ranks_b":1,"b_ranks_a":1,"similarity":0.833333},"yencken_yeh_li":{"a_ranks_b":8,"b_ranks_a":null,"similarity":0.258}}', '["kanjidist_transport","wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (20620, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":2,"b_ranks_a":1,"similarity":0.714286}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20670, 20760, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.333}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20670, 20770, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.333}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20760, 20770, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","kanjium_lookalikes","yencken_stroke_edit","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":2,"b_ranks_a":1,"distance":0.0273},"kanjium_lookalikes":{"listed_by":[20760,20770]},"yencken_stroke_edit":{"a_ranks_b":1,"b_ranks_a":1,"similarity":1.0},"yencken_yeh_li":{"a_ranks_b":2,"b_ranks_a":1,"similarity":0.667}}', '["kanjidist_transport","kanjium_lookalikes","wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (20760, 21140, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":8,"b_ranks_a":7,"distance":0.0938},"yencken_yeh_li":{"a_ranks_b":null,"b_ranks_a":5,"similarity":0.333}}', '["kanjidist_transport","wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20760, 21320, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":null,"b_ranks_a":6,"similarity":0.571429}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20760, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":14,"b_ranks_a":6,"distance":0.1175},"yencken_stroke_edit":{"a_ranks_b":6,"b_ranks_a":1,"similarity":0.714286}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20770, 21140, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":7,"b_ranks_a":5,"distance":0.0921},"yencken_yeh_li":{"a_ranks_b":null,"b_ranks_a":5,"similarity":0.333}}', '["kanjidist_transport","wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20770, 21320, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":null,"b_ranks_a":6,"similarity":0.571429}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20770, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":14,"b_ranks_a":10,"distance":0.1185},"yencken_stroke_edit":{"a_ranks_b":6,"b_ranks_a":1,"similarity":0.714286}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20780, 21150, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":18,"b_ranks_a":23,"distance":0.1462},"yencken_yeh_li":{"a_ranks_b":5,"b_ranks_a":6,"similarity":0.408}}', '["kanjidist_transport","wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20780, 21330, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":null,"b_ranks_a":4,"similarity":0.5}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20860, 21590, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":6,"b_ranks_a":3,"distance":0.1215},"yencken_stroke_edit":{"a_ranks_b":2,"b_ranks_a":2,"similarity":0.75},"yencken_yeh_li":{"a_ranks_b":2,"b_ranks_a":null,"similarity":0.333}}', '["kanjidist_transport","wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (20870, 20980, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":21,"b_ranks_a":6,"distance":0.1518}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20870, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit","yencken_yeh_li"],"yencken_stroke_edit":{"a_ranks_b":3,"b_ranks_a":10,"similarity":0.666667},"yencken_yeh_li":{"a_ranks_b":5,"b_ranks_a":8,"similarity":0.612}}', '["wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (20880, 21050, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","kanjium_lookalikes","yencken_flashcards","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":5,"b_ranks_a":6,"distance":0.1392},"kanjium_lookalikes":{"listed_by":[20880,21050]},"yencken_flashcards":{"cards":[225],"listed_by":[20880]},"yencken_stroke_edit":{"a_ranks_b":2,"b_ranks_a":3,"similarity":0.583333}}', '["kanjidist_transport","kanjium_lookalikes","wanikani","yencken_flashcards","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20980, 21160, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":4,"b_ranks_a":5,"distance":0.1413},"yencken_stroke_edit":{"a_ranks_b":4,"b_ranks_a":2,"similarity":0.625},"yencken_yeh_li":{"a_ranks_b":7,"b_ranks_a":null,"similarity":0.333}}', '["kanjidist_transport","wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (21020, 21460, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit","yencken_yeh_li"],"yencken_stroke_edit":{"a_ranks_b":6,"b_ranks_a":6,"similarity":0.6},"yencken_yeh_li":{"a_ranks_b":3,"b_ranks_a":2,"similarity":0.447}}', '["wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (21020, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":4,"b_ranks_a":8,"similarity":0.7}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (21030, 21090, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.354}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (21030, 21100, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":17,"b_ranks_a":17,"distance":0.1599}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (21100, 21510, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":8,"b_ranks_a":14,"distance":0.1359}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (21120, 21320, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":1,"b_ranks_a":1,"distance":0.0441},"yencken_stroke_edit":{"a_ranks_b":3,"b_ranks_a":4,"similarity":0.625}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (21140, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":17,"b_ranks_a":8,"distance":0.1179}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (21180, 21590, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit","yencken_yeh_li"],"yencken_stroke_edit":{"a_ranks_b":6,"b_ranks_a":null,"similarity":0.555556},"yencken_yeh_li":{"a_ranks_b":9,"b_ranks_a":null,"similarity":0.289}}', '["wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (21240, 21510, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit","yencken_yeh_li"],"kanjidist_transport":{"a_ranks_b":16,"b_ranks_a":39,"distance":0.1638},"yencken_stroke_edit":{"a_ranks_b":1,"b_ranks_a":null,"similarity":0.538462},"yencken_yeh_li":{"a_ranks_b":2,"b_ranks_a":4,"similarity":0.714}}', '["kanjidist_transport","wanikani","yencken_stroke_edit","yencken_yeh_li"]');
INSERT INTO relation VALUES (21260, 21400, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":4,"b_ranks_a":2,"distance":0.1225},"yencken_stroke_edit":{"a_ranks_b":5,"b_ranks_a":1,"similarity":0.615385}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (21590, 21600, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":4,"b_ranks_a":1,"similarity":0.714286}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20420, 21330, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20060}]}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 20580, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20070}]}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 20670, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20010}]}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20010}]}', '["wanikani"]');
INSERT INTO relation VALUES (20470, 20670, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20470, 20980, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20470, 21160, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20480, 20830, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20480, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20480, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20620, 20780, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20050},{"group_size":5,"subject":20230}]}', '["wanikani"]');
INSERT INTO relation VALUES (20670, 20980, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20670, 21160, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20670, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20010}]}', '["wanikani"]');
INSERT INTO relation VALUES (20760, 20770, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20310}]}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 21090, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 21150, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 21330, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 21600, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (20830, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20830, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20840, 20870, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19970}]}', '["wanikani"]');
INSERT INTO relation VALUES (20880, 21050, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20350}]}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 21160, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20120}]}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 21360, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19950}]}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 21460, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19950}]}', '["wanikani"]');
INSERT INTO relation VALUES (21020, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19960}]}', '["wanikani"]');
INSERT INTO relation VALUES (21020, 21460, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":22890}]}', '["wanikani"]');
INSERT INTO relation VALUES (21030, 21090, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20210}]}', '["wanikani"]');
INSERT INTO relation VALUES (21030, 21100, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20210}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21100, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20210}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21150, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21330, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21600, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21100, 21120, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21100, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21100, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21100, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21120, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21120, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21120, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21150, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21150, 21330, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21150, 21600, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21240, 21320, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21240, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100},{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (21260, 21400, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19930}]}', '["wanikani"]');
INSERT INTO relation VALUES (21320, 21330, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21320, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21320, 21600, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21330, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19910}]}', '["wanikani"]');
INSERT INTO relation VALUES (21330, 21600, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20140}]}', '["wanikani"]');
INSERT INTO relation VALUES (21360, 21460, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19950}]}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 21740, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20580, 21850, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20600, 21900, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20600, 21910, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20740, 21510, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20780, 22050, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20840, 21590, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20840, 22120, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20840, 22720, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 23020, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 23030, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21020, 22160, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21120, 22260, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21140, 22240, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21150, 22250, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21340, 22770, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21490, 22530, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21510, 22530, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21590, 22120, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21590, 22720, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21600, 22660, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21900, 21910, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (22120, 22720, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (22460, 22840, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (22750, 22770, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (23020, 23030, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21930, 22200, 'transitivity_pair', 'word_family', 0, '{"found_by":["shared_stem"]}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 21740, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20580, 21850, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20840, 22120, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 23020, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21020, 22160, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21140, 22240, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21150, 22250, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (21600, 22660, 'twin', 'identity', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20620, 20780, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":2,"subject":20620},{"position":0,"subject":20780}]}', '["wanikani"]');
INSERT INTO relation VALUES (20760, 20770, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":20760},{"position":0,"subject":20770}]}', '["wanikani"]');
INSERT INTO relation VALUES (20860, 21590, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":20860},{"position":0,"subject":21590}]}', '["wanikani"]');
INSERT INTO relation VALUES (20880, 21050, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":20880},{"position":0,"subject":21050}]}', '["wanikani"]');
INSERT INTO relation VALUES (20980, 21160, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":20980},{"position":3,"subject":21160}]}', '["wanikani"]');
INSERT INTO relation VALUES (21090, 21100, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":21090},{"position":1,"subject":21100}]}', '["wanikani"]');
INSERT INTO relation VALUES (21100, 21510, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":3,"subject":21100},{"position":2,"subject":21510}]}', '["wanikani"]');
INSERT INTO relation VALUES (21260, 21400, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":0,"subject":21260},{"position":0,"subject":21400}]}', '["wanikani"]');
-- Added for reading_split_v2 (2026-09-27): 空, 家, 倒す, 倒れる, 空き家, and 面倒 (at the end).
-- 空 (kanji 20660)
INSERT INTO subject VALUES (20660, 'kanji', 3, '空', 0);
INSERT INTO subject_reading VALUES (20660, 0, 'くう', 'くう', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20660, 1, 'そら', 'そら', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20660, 2, 'あ', 'あ', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20660, 3, 'から', 'から', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20660, 4, 'す', 'す', 0, 'kunyomi', 0);
-- 家 (kanji 20790)
INSERT INTO subject VALUES (20790, 'kanji', 34, '家', 0);
INSERT INTO subject_reading VALUES (20790, 0, 'いえ', 'いえ', 1, 'kunyomi', 1);
INSERT INTO subject_reading VALUES (20790, 1, 'や', 'や', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20790, 2, 'うち', 'うち', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20790, 3, 'か', 'か', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (20790, 4, 'け', 'け', 0, 'onyomi', 0);
-- 倒す (vocabulary 22390)
INSERT INTO subject VALUES (22390, 'vocabulary', 13, '倒す', 0);
INSERT INTO subject_reading VALUES (22390, 0, 'たおす', 'たおす', 1, NULL, 1);
INSERT INTO word_reading VALUES (22390, 'たおす', 1, 'exact', '[]', '["1445770"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22390, 'たおす', 0, '倒', 'たお', 'kanji', 21370, 'たお', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22390, 'たおす', 1, 'す', 'す', 'kana', NULL, NULL, NULL, NULL);
-- 倒れる (vocabulary 22560)
INSERT INTO subject VALUES (22560, 'vocabulary', 14, '倒れる', 0);
INSERT INTO subject_reading VALUES (22560, 0, 'たおれる', 'たおれる', 1, NULL, 1);
INSERT INTO word_reading VALUES (22560, 'たおれる', 1, 'exact', '[]', '["1445790"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22560, 'たおれる', 0, '倒', 'たお', 'kanji', 21370, 'たお', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22560, 'たおれる', 1, 'れる', 'れる', 'kana', NULL, NULL, NULL, NULL);
-- 空き家 (vocabulary 22980)
INSERT INTO subject VALUES (22980, 'vocabulary', 7, '空き家', 0);
INSERT INTO subject_reading VALUES (22980, 0, 'あきや', 'あきや', 1, NULL, 1);
INSERT INTO word_reading VALUES (22980, 'あきや', 1, 'exact', '[]', '["1675850"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22980, 'あきや', 0, '空', 'あ', 'kanji', 20660, 'あ', 'kunyomi', '[]');
INSERT INTO alignment VALUES (22980, 'あきや', 1, 'き', 'き', 'kana', NULL, NULL, NULL, NULL);
INSERT INTO alignment VALUES (22980, 'あきや', 2, '家', 'や', 'kanji', 20790, 'や', 'kunyomi', '[]');
-- relations of the subjects added for reading_split_v2 (2026-09-27)
INSERT INTO relation VALUES (20660, 22980, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":30,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21370, 22390, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21370, 22560, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (22390, 21370, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22560, 21370, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22980, 20660, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22980, 20790, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (20660, 20790, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":22,"b_ranks_a":19,"distance":0.1843}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20660, 20880, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_yeh_li"],"yencken_yeh_li":{"a_ranks_b":null,"b_ranks_a":8,"similarity":0.338}}', '["wanikani","yencken_yeh_li"]');
INSERT INTO relation VALUES (20660, 21360, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":9,"b_ranks_a":null,"similarity":0.545455}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (22390, 22560, 'transitivity_pair', 'word_family', 0, '{"found_by":["shared_stem","wiktionary"]}', '["wanikani","wiktionary"]');
-- 面 (kanji 21210), for 面倒's alignment
INSERT INTO subject VALUES (21210, 'kanji', 28, '面', 0);
INSERT INTO subject_reading VALUES (21210, 0, 'めん', 'めん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21210, 1, 'おも', 'おも', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21210, 2, 'おもて', 'おもて', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21210, 3, 'つら', 'つら', 0, 'kunyomi', 0);
-- 面倒 (vocabulary 22400)
INSERT INTO subject VALUES (22400, 'vocabulary', 21, '面倒', 0);
INSERT INTO subject_reading VALUES (22400, 0, 'めんどう', 'めんどう', 1, NULL, 1);
INSERT INTO word_reading VALUES (22400, 'めんどう', 1, 'exact', '["ateji"]', '["1533550"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22400, 'めんどう', 0, '面', 'めん', 'kanji', 21210, 'めん', 'onyomi', '[]');
INSERT INTO alignment VALUES (22400, 'めんどう', 1, '倒', 'どう', 'kanji', 21370, 'とう', 'onyomi', '["rendaku"]');
INSERT INTO relation VALUES (21320, 22400, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (22260, 22400, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (22400, 21370, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
-- Added for reading_split_v2's partner-elsewhere rule (2026-09-27): 先, 生, 存, 先生, 生存, 生じる.
-- 先 (kanji 20590)
INSERT INTO subject VALUES (20590, 'kanji', 14, '先', 0);
INSERT INTO subject_reading VALUES (20590, 0, 'せん', 'せん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (20590, 1, 'さき', 'さき', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (20590, 2, 'ま', 'ま', 0, 'kunyomi', 0);
-- 生 (kanji 21060)
INSERT INTO subject VALUES (21060, 'kanji', 43, '生', 0);
INSERT INTO subject_reading VALUES (21060, 0, 'せい', 'せい', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21060, 1, 'しょう', 'しょう', 0, 'onyomi', 0);
INSERT INTO subject_reading VALUES (21060, 2, 'い', 'い', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21060, 3, 'なま', 'なま', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21060, 4, 'う', 'う', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21060, 5, 'は', 'は', 0, 'kunyomi', 0);
INSERT INTO subject_reading VALUES (21060, 6, 'き', 'き', 0, 'kunyomi', 0);
-- 存 (kanji 21220)
INSERT INTO subject VALUES (21220, 'kanji', 35, '存', 0);
INSERT INTO subject_reading VALUES (21220, 0, 'そん', 'そん', 1, 'onyomi', 1);
INSERT INTO subject_reading VALUES (21220, 1, 'ぞん', 'ぞん', 0, 'onyomi', 0);
-- 先生 (vocabulary 21890)
INSERT INTO subject VALUES (21890, 'vocabulary', 24, '先生', 0);
INSERT INTO subject_reading VALUES (21890, 0, 'せんせい', 'せんせい', 1, NULL, 1);
INSERT INTO word_reading VALUES (21890, 'せんせい', 1, 'exact', '[]', '["1387990"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (21890, 'せんせい', 0, '先', 'せん', 'kanji', 20590, 'せん', 'onyomi', '[]');
INSERT INTO alignment VALUES (21890, 'せんせい', 1, '生', 'せい', 'kanji', 21060, 'せい', 'onyomi', '[]');
-- 生存 (vocabulary 22290)
INSERT INTO subject VALUES (22290, 'vocabulary', 4, '生存', 0);
INSERT INTO subject_reading VALUES (22290, 0, 'せいぞん', 'せいぞん', 1, NULL, 1);
INSERT INTO word_reading VALUES (22290, 'せいぞん', 1, 'exact', '[]', '["1379230"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22290, 'せいぞん', 0, '生', 'せい', 'kanji', 21060, 'せい', 'onyomi', '[]');
INSERT INTO alignment VALUES (22290, 'せいぞん', 1, '存', 'ぞん', 'kanji', 21220, 'ぞん', 'onyomi', '[]');
-- 生じる (vocabulary 22950)
INSERT INTO subject VALUES (22950, 'vocabulary', 46, '生じる', 0);
INSERT INTO subject_reading VALUES (22950, 0, 'しょうじる', 'しょうじる', 1, NULL, 1);
INSERT INTO word_reading VALUES (22950, 'しょうじる', 1, 'exact', '[]', '["1378650"]', '["jmdict","jmdict_furigana","wanikani"]');
INSERT INTO alignment VALUES (22950, 'しょうじる', 0, '生', 'しょう', 'kanji', 21060, 'しょう', 'onyomi', '[]');
INSERT INTO alignment VALUES (22950, 'しょうじる', 1, 'じる', 'じる', 'kana', NULL, NULL, NULL, NULL);
INSERT INTO relation VALUES (20870, 22950, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":30,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21220, 22290, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21360, 22950, 'close_meaning', 'answer_list', 0, '{"a_ranks_b":3,"b_ranks_a":3,"cosine":0.75}', '["meaning_vectors","wanikani"]');
INSERT INTO relation VALUES (21890, 20590, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (21890, 21060, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22290, 21060, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (22290, 21220, 'has_component', 'component', 1, '{"position":1}', '["wanikani"]');
INSERT INTO relation VALUES (22950, 21060, 'has_component', 'component', 1, '{"position":0}', '["wanikani"]');
INSERT INTO relation VALUES (20440, 21060, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.4}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20500, 21060, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":4,"b_ranks_a":null,"similarity":0.6}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20590, 20880, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":24,"b_ranks_a":13,"distance":0.1747}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20590, 21060, 'shape_neighbour', 'visual', 0, '{"found_by":["yencken_stroke_edit"],"yencken_stroke_edit":{"a_ranks_b":1,"b_ranks_a":6,"similarity":0.666667}}', '["wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (20650, 21220, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport","yencken_stroke_edit"],"kanjidist_transport":{"a_ranks_b":9,"b_ranks_a":8,"distance":0.1562},"yencken_stroke_edit":{"a_ranks_b":5,"b_ranks_a":null,"similarity":0.5}}', '["kanjidist_transport","wanikani","yencken_stroke_edit"]');
INSERT INTO relation VALUES (21060, 21360, 'shape_neighbour', 'visual', 0, '{"found_by":["kanjidist_transport"],"kanjidist_transport":{"a_ranks_b":7,"b_ranks_a":3,"distance":0.1556}}', '["kanjidist_transport","wanikani"]');
INSERT INTO relation VALUES (20480, 20590, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20590, 20830, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20590, 21240, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20590, 21510, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19920}]}', '["wanikani"]');
INSERT INTO relation VALUES (20650, 21220, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":20160}]}', '["wanikani"]');
INSERT INTO relation VALUES (21060, 21360, 'shared_component', 'component', 0, '{"via":[{"group_size":5,"subject":19940}]}', '["wanikani"]');
INSERT INTO relation VALUES (21060, 22290, 'shared_meaning', 'answer_list', 0, '{}', '["wanikani"]');
INSERT INTO relation VALUES (20590, 21060, 'visually_similar', 'visual', 0, '{"listed_by":[{"position":2,"subject":20590},{"position":3,"subject":21060}]}', '["wanikani"]');
COMMIT;
