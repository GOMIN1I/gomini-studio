// Writes the native words of the app: Shared/Strings.swift, the system permission texts and one starter base per language.
// Run after changing a dictionary or server/seed.mjs:  node apple/strings.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LANGS = ['ru', 'en', 'uk', 'es', 'de', 'fr', 'zh', 'ja'];
const here = new URL('.', import.meta.url).pathname;
const read = (l) => JSON.parse(readFileSync(join(here, `../web/src/lang/${l}.json`), 'utf8'));
const web = Object.fromEntries(LANGS.slice(1).map((l) => [l, read(l)]));
// words the web interface already has
const SAME = ['Да', 'Отмена', 'Название', 'Теги', 'Таблица', '{0} (копия)', 'Свойство', 'Событие', 'Уведомления работают ✦ Так будут приходить напоминания о задачах.', 'Без названия', 'База', 'Весь день', 'Сегодня', 'Завтра', 'Вчера', 'Сейчас', 'Созвон с командой', 'Обед с Леной', 'Личное', 'Студия'];
// words only the native shell and the widget show: en, uk, es, de, fr, zh, ja
const OWN = {
  'Перезагрузить интерфейс': ['Reload the interface', 'Перезавантажити інтерфейс', 'Recargar la interfaz', 'Oberfläche neu laden', 'Recharger l’interface', '重新加载界面', '画面を再読み込み'],
  'Открыть папку данных': ['Open the data folder', 'Відкрити теку даних', 'Abrir la carpeta de datos', 'Datenordner öffnen', 'Ouvrir le dossier des données', '打开数据文件夹', 'データフォルダを開く'],
  'Интерфейс не собран': ['The interface is not built', 'Інтерфейс не зібрано', 'La interfaz no está compilada', 'Die Oberfläche ist nicht gebaut', 'L’interface n’est pas compilée', '界面尚未构建', '画面がビルドされていません'],
  'Пробежка': ['Run', 'Пробіжка', 'Correr', 'Laufen', 'Footing', '跑步', 'ランニング'],
  'Забрать посылку': ['Pick up a parcel', 'Забрати посилку', 'Recoger un paquete', 'Paket abholen', 'Récupérer un colis', '取快递', '荷物の受け取り'],
  'Календарь GOMINI': ['GOMINI calendar', 'Календар GOMINI', 'Calendario GOMINI', 'GOMINI Kalender', 'Calendrier GOMINI', 'GOMINI 日历', 'GOMINI カレンダー'],
  'События и задачи из календаря GOMINI STUDIO. Листай дни и месяцы, отмечай дела выполненными прямо на экране.': ['Events and tasks from the GOMINI STUDIO calendar. Move between days and months and tick things off on the screen.', 'Події та завдання з календаря GOMINI STUDIO. Гортай дні й місяці, позначай справи виконаними просто на екрані.', 'Eventos y tareas del calendario de GOMINI STUDIO. Cambia de día o de mes y marca lo hecho en la pantalla.', 'Termine und Aufgaben aus dem Kalender von GOMINI STUDIO. Blättere durch Tage und Monate und hake direkt ab.', 'Événements et tâches du calendrier GOMINI STUDIO. Change de jour ou de mois et coche directement à l’écran.', '来自 GOMINI STUDIO 日历的日程和任务。可切换日期和月份，并直接在屏幕上勾选完成。', 'GOMINI STUDIO カレンダーの予定とタスク。日や月を切り替え、画面上で完了にできます。'],
  'Несколько дней': ['Several days', 'Кілька днів', 'Varios días', 'Mehrere Tage', 'Plusieurs jours', '多天', '複数日'],
  'Свободный день': ['A free day', 'Вільний день', 'Día libre', 'Freier Tag', 'Journée libre', '今天没有安排', '予定なし'],
  'Откройте GOMINI, чтобы загрузить': ['Open GOMINI to load', 'Відкрий GOMINI, щоб завантажити', 'Abre GOMINI para cargar', 'Zum Laden GOMINI öffnen', 'Ouvre GOMINI pour charger', '打开 GOMINI 以加载', 'GOMINI を開いて読み込む'],
  'Откройте GOMINI': ['Open GOMINI', 'Відкрий GOMINI', 'Abre GOMINI', 'GOMINI öffnen', 'Ouvre GOMINI', '打开 GOMINI', 'GOMINI を開く'],
  '+ Событие': ['+ Event', '+ Подія', '+ Evento', '+ Termin', '+ Événement', '+ 日程', '+ 予定'],
  'Дел нет': ['Nothing to do', 'Справ немає', 'Nada pendiente', 'Nichts zu tun', 'Rien à faire', '没有事项', '用事なし'],
  'Всё сделано ✦': ['All done ✦', 'Усе зроблено ✦', 'Todo hecho ✦', 'Alles erledigt ✦', 'Tout est fait ✦', '全部完成 ✦', 'すべて完了 ✦'],
  'Осталось: {0}': ['{0} left', 'Залишилось: {0}', 'Quedan {0}', 'Noch {0}', 'Reste {0}', '还剩 {0} 项', '残り {0} 件'],
  'СЕЙЧАС': ['NOW', 'ЗАРАЗ', 'AHORA', 'JETZT', 'MAINTENANT', '现在', '今'],
  'ДАЛЕЕ': ['NEXT', 'ДАЛІ', 'DESPUÉS', 'DANACH', 'ENSUITE', '接下来', '次'],
  'ЗАВТРА': ['TOMORROW', 'ЗАВТРА', 'MAÑANA', 'MORGEN', 'DEMAIN', '明天', '明日'],
  'Впереди свободно': ['Nothing ahead', 'Попереду вільно', 'Nada por delante', 'Nichts geplant', 'Rien de prévu', '接下来没有安排', 'この先の予定なし'],
  'Календарь ещё не загружен': ['Calendar not loaded yet', 'Календар ще не завантажено', 'Calendario sin cargar', 'Kalender noch nicht geladen', 'Calendrier pas encore chargé', '日历尚未加载', 'カレンダー未読み込み'],
  'ещё {0}': ['{0} more', 'ще {0}', '{0} más', 'noch {0}', 'encore {0}', '还有 {0}', '他 {0}'],
  'Календарь свободен': ['Calendar is free', 'Календар вільний', 'Calendario libre', 'Kalender ist frei', 'Calendrier libre', '日历空闲', '予定なし'],
  'дел': ['left', 'справ', 'quedan', 'offen', 'à faire', '待办', '件'],
  'Сегодня свободно': ['Today is free', 'Сьогодні вільно', 'Hoy libre', 'Heute frei', 'Libre aujourd’hui', '今天空闲', '今日は予定なし'],
  'Сегодня · осталось {0}': ['Today · {0} left', 'Сьогодні · лишилось {0}', 'Hoy · quedan {0}', 'Heute · noch {0}', 'Aujourd’hui · reste {0}', '今天 · 还剩 {0}', '今日 · 残り {0}'],
};
const PERMISSIONS = {
  NSCameraUsageDescription: ['Чтобы снимать фото и видео прямо в страницу студии.', 'To take photos and videos right into a page.', 'Щоб знімати фото й відео просто на сторінку.', 'Para hacer fotos y vídeos directamente en una página.', 'Um Fotos und Videos direkt in eine Seite aufzunehmen.', 'Pour prendre des photos et des vidéos directement dans une page.', '用于直接在页面中拍摄照片和视频。', 'ページに直接写真や動画を撮影するために使います。'],
  NSLocalNetworkUsageDescription: ['GOMINI STUDIO находит твой Mac в Wi‑Fi сети, чтобы синхронизировать страницы, статистику и медиа.', 'GOMINI STUDIO finds your Mac on the Wi‑Fi network to sync pages, stats and media.', 'GOMINI STUDIO знаходить твій Mac у мережі Wi‑Fi, щоб синхронізувати сторінки, статистику й медіа.', 'GOMINI STUDIO busca tu Mac en la red Wi‑Fi para sincronizar páginas, estadísticas y archivos.', 'GOMINI STUDIO findet deinen Mac im WLAN, um Seiten, Statistiken und Medien abzugleichen.', 'GOMINI STUDIO trouve ton Mac sur le réseau Wi‑Fi pour synchroniser les pages, les statistiques et les médias.', 'GOMINI STUDIO 会在 Wi‑Fi 网络中查找你的 Mac，以同步页面、统计和媒体。', 'GOMINI STUDIO は Wi‑Fi 上の Mac を見つけ、ページ、統計、メディアを同期します。'],
  NSMicrophoneUsageDescription: ['Чтобы записывать видео со звуком прямо в страницу студии.', 'To record videos with sound right into a page.', 'Щоб записувати відео зі звуком просто на сторінку.', 'Para grabar vídeos con sonido directamente en una página.', 'Um Videos mit Ton direkt in eine Seite aufzunehmen.', 'Pour enregistrer des vidéos avec le son directement dans une page.', '用于直接在页面中录制有声视频。', 'ページに直接音声付きの動画を録画するために使います。'],
  NSPhotoLibraryUsageDescription: ['Чтобы добавлять фото и видео на страницы студии.', 'To add photos and videos to your pages.', 'Щоб додавати фото й відео на сторінки.', 'Para añadir fotos y vídeos a tus páginas.', 'Um Fotos und Videos zu deinen Seiten hinzuzufügen.', 'Pour ajouter des photos et des vidéos à tes pages.', '用于向页面添加照片和视频。', 'ページに写真や動画を追加するために使います。'],
};
const words = JSON.parse(readFileSync(join(here, '../web/src/lang/words.json'), 'utf8'));
const S = JSON.stringify;
const rows = [...SAME.map((k) => [k, LANGS.slice(1).map((l) => web[l][k] ?? (() => { throw new Error(`no translation: ${k}`); })())]), ...Object.entries(OWN)];
const matched = ['Доход', 'Расход', 'Опубликовано', 'Архив', 'Идея', 'Личное', 'Работа', 'Проекты', 'Семья', 'Спорт', 'Учёба', 'Здоровье', 'Дела'];
writeFileSync(join(here, 'Shared/Strings.swift'), `import Foundation

// Generated by apple/strings.mjs. Change the words there, not here.

/// The language of the native parts: the one chosen in Settings, or the device's own, or English.
enum Lang {
    static let all = [${LANGS.map(S).join(', ')}]
    private static let lock = NSLock()
    private static var chosen: String?
    static func pin(_ l: String?) { lock.lock(); chosen = l.flatMap { all.contains($0) ? $0 : nil }; lock.unlock() }
    static var pinned: String? { lock.lock(); defer { lock.unlock() }; return chosen }
    static var system: String { Locale.preferredLanguages.lazy.map { String($0.prefix(2)).lowercased() }.first { all.contains($0) } ?? "en" }
    static var current: String { pinned ?? system }
    static let currency = ["en": "$", "ru": "₽", "uk": "₴", "es": "€", "de": "€", "fr": "€", "zh": "¥", "ja": "¥"]

    fileprivate static let table: [String: [String]] = [
${rows.map(([k, v]) => `        ${S(k)}: [${v.map(S).join(', ')}],`).join('\n')}
    ]
    /// Starter words the code compares with, in every language: the base keeps the language it was filled in.
    static let same: [String: [String]] = [
${matched.map((k) => `        ${S(k)}: [${[k, ...words[k]].map(S).join(', ')}],`).join('\n')}
    ]
    static func isWord(_ key: String, _ v: String?) -> Bool { v.map { same[key]?.contains($0) ?? ($0 == key) } ?? false }

    /// Column names people give to a deadline and to "done" (the same two patterns as in web/src/i18n.js).
    static let due = ${S(/DUE = \/(.+)\/i/.exec(readFileSync(join(here, '../web/src/i18n.js'), 'utf8'))[1])}
    static let finished = ${S(/FINISHED = \/(.+)\/i/.exec(readFileSync(join(here, '../web/src/i18n.js'), 'utf8'))[1])}

    static func date(_ template: String, _ d: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: current); f.timeZone = StudioClock.tz
        f.setLocalizedDateFormatFromTemplate(template)
        return f.string(from: d)
    }
}

/// The Russian source text in the language of the person; {0} takes the argument.
func L(_ key: String, _ arg: String? = nil) -> String {
    let i = Lang.all.firstIndex(of: Lang.current)! - 1
    let s = i < 0 ? key : Lang.table[key]?[i] ?? key
    return arg.map { s.replacingOccurrences(of: "{0}", with: $0) } ?? s
}
`);

const code = (l) => (l === 'zh' ? 'zh-Hans' : l);
writeFileSync(join(here, 'GominiStudio/Resources/InfoPlist.xcstrings'), JSON.stringify({
  sourceLanguage: 'en', version: '1.0',
  strings: Object.fromEntries(Object.entries(PERMISSIONS).map(([k, v]) => [k, { extractionState: 'manual', localizations: Object.fromEntries(LANGS.map((l, i) => [code(l), { stringUnit: { state: 'translated', value: v[i] } }])) }])),
}, null, 2) + '\n');

for (const l of LANGS) {
  const dir = mkdtempSync(join(tmpdir(), 'gomini-seed-'));
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
    const { db } = await import(${S('file://' + join(here, '../server/db.mjs'))});
    const { seedIfEmpty } = await import(${S('file://' + join(here, '../server/seed.mjs'))});
    seedIfEmpty();
    const all = (t) => db.prepare('SELECT * FROM ' + t).all();
    process.stdout.write(JSON.stringify({ pages: all('pages'), databases: all('databases'), settings: all('settings') }));`], { env: { ...process.env, GOMINI_DATA: dir, GOMINI_LANG: l }, maxBuffer: 1e8 });
  writeFileSync(join(here, `GominiStudio/Resources/seed-${l}.json`), out);
  rmSync(dir, { recursive: true });
}
