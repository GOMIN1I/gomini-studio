// First-run workspace for a new person: empty, useful structure and a few tasks that teach the app. No personal data.
import { db, createPage, setDb, getSettings, setSettings } from './db.mjs';
import { markdownToBlocks } from '../shared/markdown.mjs';
import { CURRENCY, systemLang, words } from './lang.mjs';

const LANG = systemLang(), T = words(LANG);

const opt = (name, color) => ({ id: name, name, color });
const BRANDS = [opt(T('Личное'), 'blue'), opt(T('Работа'), 'red'), opt(T('Проект'), 'yellow')];
const PLATFORMS = [opt('YouTube', 'red'), opt('TikTok', 'gray'), opt('Instagram', 'pink'), opt('Telegram', 'blue'), opt('Website', 'brown'), opt('Spotify', 'green'), opt('Apple Music', 'pink'), opt('SoundCloud', 'orange')];

const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

const COVERS = {
  home: 'grad:ink',
  today: 'grad:dawn',
  money: 'grad:money',
  vault: 'grad:paper',
  goals: 'grad:night',
  studio: 'grad:red',
  system: 'grad:graphite',
};

export function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) c FROM pages').get().c;
  if (count > 0) return false;

  // ---------- top level ----------
  createPage({ id: 'home', title: T('Моё пространство'), icon: '🧭', special: 'home', sort: 1, content: markdownToBlocks(
T(`> [!✦] **Это твоё место.** Нажми ⌘J и напиши обычными словами, что нужно сделать.

Пиши сюда что угодно: мысли на неделю, ссылки, черновики. Нажми **/** чтобы вставить блок: заголовок, чек-лист, картинку, видео, базу.`)) });
  createPage({ id: 'studio', title: T('Студия'), icon: '📊', special: 'studio', cover: COVERS.studio, sort: 2, content: markdownToBlocks(T('## Наблюдения\nЧто сработало на этой неделе, что повторить, что убрать.')) });
  createPage({ id: 'money', title: T('Деньги'), icon: '💸', special: 'money', cover: COVERS.money, sort: 3, content: [] });

  // ---------- hubs ----------
  createPage({ id: 'today', title: T('Сегодня'), icon: '☀️', hub: true, cover: COVERS.today, sort: 10, content: markdownToBlocks(
T(`## План дня
- [ ] Одна главная вещь на сегодня
- [ ] Что можно закончить за 15 минут
- [ ] О чём не забыть вечером

## Задачи на неделю
::database[tasks next7]

## Мысли
Свободный текст.`)) });
  createPage({ id: 'vault-hub', title: 'Vault', icon: '🧠', hub: true, cover: COVERS.vault, sort: 11, content: markdownToBlocks(
T(`Идеи, референсы, хуки и промпты. Кидай сюда картинки и видео прямо перетаскиванием.

::database[vault]`)) });
  createPage({ id: 'goals-hub', title: T('Цели'), icon: '🎯', hub: true, cover: COVERS.goals, sort: 12, content: markdownToBlocks(
`::database[goals]`) });
  createPage({ id: 'money-hub', title: T('Финансы'), icon: '💸', hub: true, cover: COVERS.money, sort: 13, content: markdownToBlocks(
T(`Все доходы и расходы. Итоги и графики на странице **Деньги**.

::database[finance]`)) });

  // ---------- system core ----------
  createPage({ id: 'system', title: T('Система'), icon: '⚙️', cover: COVERS.system, sort: 30, content: markdownToBlocks(T('Главные базы. Всё на страницах и хабах собирается отсюда.')) });

  const mkDb = (id, title, icon, schema, views, settings = {}, sort) => {
    createPage({ id, parent_id: 'system', kind: 'database', title, icon, sort });
    setDb(id, { schema, views, settings });
  };

  mkDb('channels', T('Каналы'), '📡', [
    { id: 'title', name: T('Канал'), type: 'title' },
    { id: 'platform', name: T('Платформа'), type: 'select', options: PLATFORMS },
    { id: 'brand', name: T('Бренд'), type: 'select', options: BRANDS },
    { id: 'status', name: T('Статус'), type: 'select', options: [opt(T('Работает'), 'green'), opt(T('Строится'), 'yellow'), opt(T('Пауза'), 'gray')] },
    { id: 'followers', name: T('Подписчики'), type: 'number', format: 'int' },
    { id: 'views', name: T('Просмотры'), type: 'number', format: 'int' },
    { id: 'posts', name: T('Публикаций'), type: 'number', format: 'int' },
    { id: 'url', name: T('Ссылка'), type: 'url' },
    { id: 'lang', name: T('Язык'), type: 'select', options: [opt('RU', 'blue'), opt('EN', 'green'), opt('Bilingual', 'purple')] },
    { id: 'rhythm', name: T('Ритм'), type: 'text' },
    { id: 'pillars', name: T('Рубрики'), type: 'text' },
    { id: 'kpi', name: 'KPI', type: 'text' },
    { id: 'synced', name: T('Обновлено'), type: 'date' },
  ], [
    { id: 'table', name: T('Все каналы'), type: 'table', sort: [{ prop: 'brand', dir: 'asc' }], hidden: ['rhythm', 'pillars', 'kpi', 'synced', 'lang'] },
    { id: 'board', name: T('По брендам'), type: 'board', groupBy: 'brand' },
    { id: 'platforms', name: T('По платформам'), type: 'board', groupBy: 'platform' },
  ], { track: ['followers', 'views', 'posts'] }, 1);

  mkDb('content', T('Контент'), '🎞️', [
    { id: 'title', name: T('Название'), type: 'title' },
    { id: 'stage', name: T('Стадия'), type: 'select', options: [opt(T('Идея'), 'gray'), opt(T('Ресёрч'), 'blue'), opt(T('Сценарий'), 'purple'), opt(T('Съёмка'), 'yellow'), opt(T('Монтаж'), 'orange'), opt(T('Запланировано'), 'pink'), opt(T('Опубликовано'), 'green'), opt(T('Архив'), 'brown')] },
    { id: 'brand', name: T('Бренд'), type: 'select', options: BRANDS },
    { id: 'platform', name: T('Платформы'), type: 'multi_select', options: PLATFORMS.slice(0, 5) },
    { id: 'format', name: T('Формат'), type: 'select', options: [opt('Reel', 'purple'), opt('Short', 'blue'), opt('Video', 'red'), opt('Post', 'green'), opt('Story', 'pink'), opt('Article', 'gray'), opt('Track', 'orange')] },
    { id: 'date', name: T('Дата публикации'), type: 'date' },
    { id: 'channel', name: T('Каналы'), type: 'relation', db: 'channels' },
    { id: 'project', name: T('Проект'), type: 'relation', db: 'projects' },
    { id: 'priority', name: T('Приоритет'), type: 'select', options: [opt(T('Высокий'), 'red'), opt(T('Средний'), 'yellow'), opt(T('Низкий'), 'gray')] },
    { id: 'views', name: T('Просмотры'), type: 'number', format: 'int' },
    { id: 'likes', name: T('Лайки'), type: 'number', format: 'int' },
    { id: 'comments', name: T('Комменты'), type: 'number', format: 'int' },
    { id: 'shares', name: T('Репосты'), type: 'number', format: 'int' },
    { id: 'url', name: T('Ссылка'), type: 'url' },
    { id: 'hook', name: T('Хук'), type: 'text' },
    { id: 'cta', name: 'CTA', type: 'text' },
    { id: 'files', name: T('Файлы'), type: 'files' },
  ], [
    { id: 'board', name: T('Пайплайн'), type: 'board', groupBy: 'stage' },
    { id: 'calendar', name: T('Календарь'), type: 'calendar', dateProp: 'date' },
    { id: 'gallery', name: T('Галерея'), type: 'gallery' },
    { id: 'table', name: T('Таблица'), type: 'table', sort: [{ prop: 'date', dir: 'desc' }], hidden: ['hook', 'cta', 'files', 'project'] },
  ], { track: ['views', 'likes', 'comments', 'shares'] }, 2);

  mkDb('tasks', T('Задачи'), '✅', [
    { id: 'title', name: T('Задача'), type: 'title' },
    { id: 'done', name: T('Готово'), type: 'checkbox' },
    { id: 'date', name: T('Когда'), type: 'date' },
    { id: 'area', name: T('Сфера'), type: 'select', options: [opt(T('Контент'), 'red'), opt(T('Работа'), 'orange'), opt(T('Деньги'), 'green'), opt(T('Личное'), 'blue'), opt(T('Учёба'), 'brown')] },
    { id: 'priority', name: T('Приоритет'), type: 'select', options: [opt('P1', 'red'), opt('P2', 'orange'), opt('P3', 'yellow'), opt('P4', 'gray')] },
    { id: 'project', name: T('Проект'), type: 'relation', db: 'projects' },
    { id: 'content', name: T('Контент'), type: 'relation', db: 'content' },
  ], [
    { id: 'next7', name: T('Ближайшие 7 дней'), type: 'list', filter: [{ prop: 'done', op: 'unchecked' }, { prop: 'date', op: 'next_days', value: 7 }], sort: [{ prop: 'date', dir: 'asc' }] },
    { id: 'open', name: T('Открытые'), type: 'table', filter: [{ prop: 'done', op: 'unchecked' }], sort: [{ prop: 'priority', dir: 'asc' }] },
    { id: 'board', name: T('По сферам'), type: 'board', groupBy: 'area' },
    { id: 'calendar', name: T('Календарь'), type: 'calendar', dateProp: 'date' },
    { id: 'all', name: T('Все'), type: 'table', sort: [{ prop: 'date', dir: 'desc' }] },
  ], {}, 3);

  mkDb('projects', T('Проекты'), '📽️', [
    { id: 'title', name: T('Проект'), type: 'title' },
    { id: 'area', name: T('Сфера'), type: 'select', options: BRANDS },
    { id: 'status', name: T('Статус'), type: 'select', options: [opt(T('Идея'), 'gray'), opt(T('В работе'), 'yellow'), opt(T('Готово'), 'green'), opt(T('Пауза'), 'brown')] },
    { id: 'deadline', name: T('Дедлайн'), type: 'date' },
    { id: 'progress', name: T('Прогресс'), type: 'progress', db: 'tasks', rel: 'project', done: 'done' },
    { id: 'goal', name: T('Результат'), type: 'text' },
  ], [
    { id: 'gallery', name: T('Проекты'), type: 'gallery', filter: [{ prop: 'status', op: 'is_not', value: T('Готово') }] },
    { id: 'table', name: T('Таблица'), type: 'table' },
  ], {}, 4);

  mkDb('finance', T('Финансы'), '💰', [
    { id: 'title', name: T('Операция'), type: 'title' },
    { id: 'type', name: T('Тип'), type: 'select', options: [opt(T('Доход'), 'green'), opt(T('Расход'), 'red')] },
    { id: 'amount', name: T('Сумма'), type: 'number', format: 'money' },
    { id: 'date', name: T('Дата'), type: 'date' },
    { id: 'category', name: T('Категория'), type: 'select', options: [
      opt(T('Монетизация'), 'green'), opt(T('Реклама'), 'purple'), opt(T('Заказы'), 'blue'), opt(T('Донаты'), 'pink'), opt(T('Продажи'), 'yellow'),
      opt(T('Оборудование'), 'orange'), opt(T('Софт и подписки'), 'gray'), opt(T('Продвижение'), 'red'), opt(T('Съёмка'), 'brown'), opt(T('Обучение'), 'blue'), opt(T('Прочее'), 'gray')] },
    { id: 'brand', name: T('Бренд'), type: 'select', options: BRANDS },
    { id: 'channel', name: T('Канал'), type: 'relation', db: 'channels' },
    { id: 'recurring', name: T('Регулярно'), type: 'checkbox' },
    { id: 'note', name: T('Заметка'), type: 'text' },
  ], [
    { id: 'table', name: T('Все операции'), type: 'table', sort: [{ prop: 'date', dir: 'desc' }] },
    { id: 'income', name: T('Доходы'), type: 'table', filter: [{ prop: 'type', op: 'is', value: T('Доход') }], sort: [{ prop: 'date', dir: 'desc' }] },
    { id: 'expense', name: T('Расходы'), type: 'table', filter: [{ prop: 'type', op: 'is', value: T('Расход') }], sort: [{ prop: 'date', dir: 'desc' }] },
    { id: 'recurring', name: T('Регулярные'), type: 'list', filter: [{ prop: 'recurring', op: 'checked' }] },
    { id: 'calendar', name: T('Календарь'), type: 'calendar', dateProp: 'date' },
  ], {}, 5);

  mkDb('goals', T('Цели'), '🎯', [
    { id: 'title', name: T('Цель'), type: 'title' },
    { id: 'brand', name: T('Бренд'), type: 'select', options: BRANDS },
    { id: 'metric', name: T('Метрика'), type: 'select', options: [opt(T('Подписчики'), 'blue'), opt(T('Просмотры'), 'purple'), opt(T('Доход'), 'green'), opt(T('Публикации'), 'orange'), opt(T('Своя'), 'gray')] },
    { id: 'channel', name: T('Канал'), type: 'relation', db: 'channels' },
    { id: 'current', name: T('Сейчас'), type: 'number', format: 'int' },
    { id: 'target', name: T('Цель'), type: 'number', format: 'int' },
    { id: 'deadline', name: T('Дедлайн'), type: 'date' },
  ], [
    { id: 'gallery', name: T('Цели'), type: 'gallery' },
    { id: 'table', name: T('Таблица'), type: 'table' },
  ], {}, 6);

  mkDb('vault', 'Vault', '🧠', [
    { id: 'title', name: T('Название'), type: 'title' },
    { id: 'type', name: T('Тип'), type: 'select', options: [opt(T('Идея'), 'yellow'), opt(T('Референс'), 'blue'), opt(T('Хук'), 'red'), opt(T('Промпт'), 'purple'), opt(T('Музыка'), 'green')] },
    { id: 'brand', name: T('Бренд'), type: 'select', options: BRANDS },
    { id: 'tags', name: T('Теги'), type: 'multi_select', options: [] },
    { id: 'url', name: T('Ссылка'), type: 'url' },
    { id: 'files', name: T('Файлы'), type: 'files' },
  ], [
    { id: 'gallery', name: T('Галерея'), type: 'gallery' },
    { id: 'board', name: T('По типу'), type: 'board', groupBy: 'type' },
    { id: 'table', name: T('Таблица'), type: 'table' },
  ], {}, 7);

  // ---------- rows ----------
  const project = createPage({ id: 'launch', db_id: 'projects', kind: 'row', title: T('Мой первый проект'), icon: '🚀', cover: 'grad:red',
    props: { area: T('Личное'), status: T('В работе'), deadline: addDays(30), goal: T('Опиши результат одной фразой') },
    content: markdownToBlocks(T('## Зачем\n\n## Первые шаги\n- [ ] Записать всё, что уже известно\n- [ ] Выбрать ближайший шаг')) }).id;
  const tasks = [
    [T('Открыть Строку (⌘J) и записать дело своими словами'), 0, 'P1'],
    [T('Поставить обои на любую страницу'), 0, 'P2'],
    [T('Подключить своего ИИ-агента в настройках'), 1, 'P3'],
  ];
  for (const [title, d, priority] of tasks) createPage({ db_id: 'tasks', kind: 'row', title, props: { done: false, date: addDays(d), area: T('Личное'), priority, project: [project] } });

  setSettings({ ...(getSettings().focus ? {} : { focus: '' }), ownerName: '', seedLang: LANG, currency: CURRENCY[LANG] });
  return true;
}
