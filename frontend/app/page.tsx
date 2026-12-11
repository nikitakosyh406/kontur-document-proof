'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowDownToLine, ArrowRight, ArrowUpRight, Box, Check, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock3, Copy, FileCheck2, FileText, Fingerprint, FolderOpen, Layers3, LayoutGrid, Link2, Loader2, Plus, Search, Settings2, ShieldCheck, Upload, Wallet, X } from 'lucide-react';

import { api, errorMessage, fileUrl, type Act, type RegistryEvent, type Verification } from './registry-api';

import { RegistrationPanel, WalletControl, type ChainConfig } from './blockchain-ui';

type View = 'registry' | 'verify' | 'activity' | 'integration';
const statusNames = { registered: 'Зарегистрирован', pending: 'Ожидает подписи', prepared: 'Подготовлен', unavailable: 'Сеть недоступна', stale: 'Нужна повторная проверка' };
const money = (n: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' }).format(n);

function Status({ status }: { status: Act['status'] }) { return <span className={`status ${status}`}><i />{statusNames[status]}</span>; }

function OrbitalDocument() {
  return <div className="orbital" aria-hidden="true"><div className="orbital-grid" /><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="orbit orbit-three" /><div className="orbital-cross cross-one">+</div><div className="orbital-cross cross-two">+</div><div className="orbital-label label-one">SHA-256</div><div className="orbital-label label-two">DOCUMENT INTEGRITY</div><div className="document-stack stack-back"/><div className="document-stack stack-middle"/><div className="document-stack stack-front"><span className="paper-fold"/><Fingerprint size={49} strokeWidth={1}/><div className="paper-lines"><i/><i/><i/></div><span className="paper-shield"><ShieldCheck size={24}/></span></div><div className="orbit-node node-one"/><div className="orbit-node node-two"/><span className="orbital-coordinate">55.75° N / 37.61° E</span></div>;
}

export default function Home() {
  const [view, setView] = useState<View>('registry');
  const [acts, setActs] = useState<Act[]>([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Act | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [toast, setToast] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifyId, setVerifyId] = useState('');
  const [result, setResult] = useState<Verification | null>(null);
  const [newCompany, setNewCompany] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [events, setEvents] = useState<RegistryEvent[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [chainConfig, setChainConfig] = useState<ChainConfig | null>(null);
  const [onecState, setOnecState] = useState<{ configured: boolean; last_seen: string | null; documents: number } | null>(null);
  const fileVersion = useRef(0);

  async function refresh() {
    setLoadState('loading');
    try {
      const [documents, journal, blockchain, onec] = await Promise.all([api<Act[]>('documents'), api<RegistryEvent[]>('events'), api<ChainConfig>('blockchain/config'), api<{ configured: boolean; last_seen: string | null; documents: number }>('integration/onec')]);
      setOnecState(onec);
      setChainConfig(blockchain);
      setActs(documents); setEvents(journal); setLoadState('ready'); setLoadError('');
    } catch (error) { setLoadState('error'); setLoadError(errorMessage(error)); }
  }
  useEffect(() => { void refresh(); }, []);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const visible = acts.filter(a => (filter === 'all' || a.status === filter) && `${a.id} ${a.number} ${a.company} ${a.description}`.toLowerCase().includes(query.toLowerCase()));
  const registered = acts.filter(a => a.status === 'registered').length;
  const pending = acts.filter(a => a.status === 'pending').length;

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') { setSelected(null); setShowUpload(false); } }; window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler); }, []);
  useEffect(() => { document.body.style.overflow = selected || showUpload ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [selected, showUpload]);
  useEffect(() => {
    if (!selected && !showUpload) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not([hidden]), a[href]') ?? []);
    focusables()[0]?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusables(); const first = items[0]; const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { document.removeEventListener('keydown', trap); previous?.focus(); };
  }, [selected, showUpload]);

  async function digest(f: File) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  async function chooseFile(f?: File) {
    if (!f) return;
    const version = ++fileVersion.current;
    setResult(null); setHash(''); setFile(null);
    if (f.size > 20 * 1024 * 1024) { setToast('Выберите PDF размером до 20 МБ'); return; }
    setBusy(true);
    try {
      if (await f.slice(0, 5).text() !== '%PDF-') { setToast('Файл не является PDF'); return; }
      const value = await digest(f);
      if (version === fileVersion.current) { setHash(value); setFile(f); }
    } catch { setToast('Не удалось прочитать файл'); }
    finally { if (version === fileVersion.current) setBusy(false); }
  }
  async function verify() {
    setVerifying(true); setResult(null);
    try { setResult(await api<Verification>('verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ document_id: verifyId.trim(), hash }) })); }
    catch (error) { setToast(errorMessage(error)); }
    finally { setVerifying(false); }
  }
  async function copy(value: string) { try { await navigator.clipboard.writeText(value); setToast('Скопировано в буфер обмена'); } catch { setToast('Браузер не разрешил копирование'); } }
  async function addDocument(f?: File) {
    if (!f || busy) return;
    if (!newCompany.trim()) { setToast('Сначала укажите контрагента'); return; }
    if (f.size > 20 * 1024 * 1024) { setToast('Максимальный размер файла — 20 МБ'); return; }
    setBusy(true);
    try {
      const form = new FormData(); form.append('file', f); form.append('company', newCompany.trim()); form.append('number', newNumber.trim()); form.append('amount', newAmount || '0');
      const act = await api<Act>('documents', { method: 'POST', body: form });
      setShowUpload(false); setSelected(act); setQuery(''); setFilter('all');
      await refresh(); setToast('PDF сохранён на локальном сервере. SHA-256 вычислен сервером.');
    } catch (error) { setToast(errorMessage(error)); }
    finally { setBusy(false); if (uploadInput.current) uploadInput.current.value = ''; }
  }
  async function downloadFile(act: Act) {
    try {
      const response = await fetch(fileUrl(act.id));
      if (!response.ok) { const error = await response.json(); throw new Error(error.detail || 'Не удалось скачать PDF'); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = act.filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setToast(errorMessage(error)); }
  }
  async function downloadExample() {
    setBusy(true);
    try {
      const act = await api<Act>('examples', { method: 'POST' });
      await refresh(); setVerifyId(act.id); setResult(null); await downloadFile(act);
      setToast('Пример сохранён на сервере. Выберите скачанный PDF для сравнения.');
    } catch (error) { setToast(errorMessage(error)); }
    finally { setBusy(false); }
  }

  const nav = [{ id: 'registry' as View, icon: LayoutGrid, text: 'Реестр документов' }, { id: 'verify' as View, icon: Fingerprint, text: 'Проверка документа' }, { id: 'activity' as View, icon: Clock3, text: 'Журнал событий' }];

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Контур — главная"><span className="brand-symbol"><Layers3 size={26} strokeWidth={1.6}/></span>контур<span className="brand-dot">®</span></a>
      <div className="workspace"><span className="workspace-icon"><Box size={19}/></span><div>Рабочее пространство<small>Документооборот</small></div><ChevronDown size={15}/></div>
      <div className="nav-caption">УПРАВЛЕНИЕ</div>
      <nav>{nav.map(({ id, icon: Icon, text }) => <button key={id} onClick={() => setView(id)} className={`nav-item ${view === id ? 'active' : ''}`}><Icon size={19}/>{text}{id === 'registry' && <span className="nav-count">{acts.length}</span>}{view === id && <span className="active-tick"/>}</button>)}</nav>
      <div className="nav-caption second-caption">СИСТЕМА</div>
      <button className={`nav-item ${view === 'integration' ? 'active' : ''}`} onClick={() => setView('integration')}><Link2 size={19}/>Интеграция с 1С<span className="small-dot"/></button>
      <div className="sidebar-bottom"><div className="network-panel"><span className="network-dot"/><div>{loadState === 'ready' ? 'Сервер подключён' : loadState === 'loading' ? 'Подключение к серверу…' : 'Сервер недоступен'}<small>{chainConfig?.ready ? 'Hardhat подключён' : 'Блокчейн недоступен'} · {onecState?.configured ? 'Обмен с 1С настроен' : '1С не подключена'}</small></div><ArrowUpRight size={15}/></div><div className="profile"><span className="avatar">АД</span><div>Администратор<small>Учебное пространство</small></div><button aria-label="О пространстве" onClick={() => setView('integration')}><Settings2 size={18}/></button></div></div>
    </aside>

    <main>
      <header className="topbar"><div className="breadcrumb">Рабочее пространство<span>/</span><b>{view === 'registry' ? 'Реестр документов' : view === 'verify' ? 'Проверка документа' : view === 'activity' ? 'Журнал событий' : 'Интеграция с 1С'}</b></div><div className="header-actions"><span className="demo-chip">LOCAL</span><WalletControl/></div></header>
      <div className="page-content">
        {loadState !== 'ready' && <div className={`server-banner ${loadState}`} role="status">{loadState === 'loading' ? <><Loader2 size={17} className="spin"/>Загружаем реестр с сервера…</> : <><ShieldCheck size={18}/><span>{loadError}</span><button onClick={() => void refresh()}>Повторить<ArrowRight size={15}/></button></>}</div>}
        {view === 'registry' && <>
          <section className="hero"><div className="hero-copy"><div className="eyebrow"><span/> ДОВЕРИЕ, КОТОРОЕ МОЖНО ПРОВЕРИТЬ</div><h1>Документы.<br/>Под <span>контролем.</span></h1><p>Создавайте в 1С. Фиксируйте в блокчейне.<br/>Проверяйте подлинность в один клик.</p><div className="hero-actions"><button className="primary-button" onClick={() => { setShowUpload(true); setNewCompany(''); setNewNumber(''); setNewAmount(''); }}><Plus size={18}/>Добавить документ<ArrowUpRight size={18}/></button><button className="text-button" onClick={() => setView('verify')}>Проверить файл<ArrowRight size={17}/></button></div><div className="hero-note"><ShieldCheck size={14}/>В блокчейне — только хеш. Документ остаётся у вас.</div></div><OrbitalDocument/></section>
          <section className="stats-grid" aria-label="Статистика документов"><div className="stat-card"><span className="stat-label">Всего документов<FolderOpen size={18}/></span><div className="stat-bottom"><strong>{String(acts.length).padStart(2, '0')}</strong><span>в рабочем пространстве</span></div></div><div className="stat-card"><span className="stat-label">Зарегистрировано<ShieldCheck size={18}/></span><div className="stat-bottom"><strong>{String(registered).padStart(2, '0')}</strong><span><i className="dot"/>подтверждены в блокчейне</span></div></div><button className="stat-card stat-action" onClick={() => setFilter(filter === 'pending' ? 'all' : 'pending')}><span className="stat-label">Ожидают подписи<ArrowUpRight size={18}/></span><div className="stat-bottom"><strong>{String(pending).padStart(2, '0')}</strong><span>требуют вашего внимания</span></div></button></section>
          <section className="registry-section"><div className="section-title"><div><h2>Реестр документов <span>{acts.length}</span></h2><p>Каждый документ — проверяемая история.</p></div><span className="table-note"><span className="small-dot"/>Локальный сервер · SQLite</span></div><div className="registry-panel"><div className="table-toolbar"><div className="filters">{[{ id: 'all', text: 'Все документы' }, { id: 'registered', text: 'Зарегистрированы' }, { id: 'pending', text: 'Ожидают подписи' }, { id: 'prepared', text: 'Подготовлены' }].map(f => <button key={f.id} onClick={() => setFilter(f.id)} className={filter === f.id ? 'chosen' : ''}>{f.text}</button>)}</div><label className="search"><Search size={16}/><input aria-label="Поиск документов" placeholder="Найти документ..." value={query} onChange={e => setQuery(e.target.value)}/>{query && <button aria-label="Очистить поиск" onClick={() => setQuery('')}><X size={14}/></button>}</label></div><div className="table-scroll"><table><thead><tr><th>Документ</th><th>Контрагент</th><th>Дата</th><th className="amount">Сумма</th><th>Статус</th><th/></tr></thead><tbody>{visible.map(a => <tr key={a.id} onClick={() => setSelected(a)}><td><button className="document-cell" onClick={() => setSelected(a)}><span className="file-icon"><FileText size={20} strokeWidth={1.5}/></span><span><strong>{a.number}{a.source === 'onec' && <span className="source-tag">1С</span>}</strong><small>{a.description}</small></span></button></td><td><span className="company-cell"><span className="company-avatar">{a.initials}</span>{a.company}</span></td><td className="date-cell">{a.date}</td><td className="amount">{money(a.amount)}</td><td><Status status={a.status}/></td><td><button className="row-arrow" aria-label={`Открыть ${a.id}`} onClick={() => setSelected(a)}><ArrowUpRight size={18}/></button></td></tr>)}</tbody></table>{visible.length === 0 && <div className="empty"><Search size={28}/><h3>{loadState === 'loading' ? 'Загружаем документы…' : loadState === 'error' ? 'Не удалось загрузить реестр' : acts.length === 0 ? 'Первый документ — начало истории' : 'Документы не найдены'}</h3><p>{acts.length === 0 ? 'Добавьте PDF или скачайте учебный пример на странице проверки.' : 'Измените запрос или выберите другой статус.'}</p><button className="text-button" onClick={() => { setFilter('all'); setQuery(''); }}>Сбросить фильтры<ArrowRight size={16}/></button></div>}</div><div className="table-footer"><span>Показано {visible.length} из {acts.length} документов</span><div><span>Страница 1 из 1</span><button aria-label="Предыдущая страница" disabled><ChevronLeft size={16}/></button><button aria-label="Следующая страница" disabled><ChevronRight size={16}/></button></div></div></div></section>
          <section className="trust-strip"><div className="trust-icon"><Fingerprint size={27} strokeWidth={1.3}/></div><div><h3>Доверяйте документам. Проверяйте хеш.</h3><p>Даже одно изменённое число создаст совершенно другой цифровой отпечаток.</p></div><button onClick={() => setView('verify')}>Как это работает<ArrowUpRight size={17}/></button></section>
        </>}

        {view === 'verify' && <><div className="page-heading"><div className="eyebrow"><span/> ЦИФРОВОЙ ОТПЕЧАТОК</div><h1>Доверие.<br/><span>В деталях.</span></h1><p>Сравните PDF с сохранённой версией.<br/>Файл остаётся в вашем браузере.</p></div><div className="verify-layout"><section className="form-panel"><div className="panel-heading"><Fingerprint size={22}/><h2>Проверить документ</h2></div><label className="field-label" htmlFor="document-id">Идентификатор документа</label><input id="document-id" className="text-input" placeholder="Идентификатор из карточки документа" disabled={verifying} value={verifyId} onChange={e => { setVerifyId(e.target.value); setResult(null); }}/><input type="file" accept="application/pdf,.pdf" ref={fileInput} hidden onChange={e => void chooseFile(e.target.files?.[0])}/><button className={`dropzone ${file ? 'has-file' : ''}`} onClick={() => fileInput.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!verifying) void chooseFile(e.dataTransfer.files[0]); }} disabled={busy || verifying}>{busy ? <Loader2 className="spin" size={32}/> : file ? <FileCheck2 size={32}/> : <Upload size={32} strokeWidth={1.3}/>}<strong>{busy ? 'Вычисляем отпечаток…' : file ? file.name : 'Перетащите PDF сюда'}</strong><span>{file ? `${(file.size / 1024).toFixed(1)} КБ · нажмите, чтобы заменить` : 'или нажмите, чтобы выбрать · до 20 МБ'}</span></button>{hash && <div className="hash-preview"><span>SHA-256 ВЫБРАННОГО ФАЙЛА</span><code>{hash}</code></div>}<button className="primary-button wide" onClick={verify} disabled={!hash || !verifyId.trim() || busy || verifying}>{verifying ? 'Проверяем…' : 'Проверить совпадение'}<ArrowRight size={18}/></button>{result && <div role="status" className={`verification-result ${result.result === 'match' ? 'success' : 'warning'}`}>{result.result === 'match' ? <CircleCheck size={23}/> : <ShieldCheck size={23}/>}<div><strong>{result.result === 'match' ? (result.anchored ? 'Файл совпадает с записью в блокчейне' : 'Файл совпадает с сохранённым PDF') : result.result === 'mismatch' ? (result.anchored ? 'Файл отличается от записи в блокчейне' : 'Файл отличается от сохранённого PDF') : 'Документ не найден'}</strong><p>{result.result === 'match' ? (result.anchored ? `SHA-256 подтверждён в локальной сети Hardhat, блок №${result.proof?.block_number}.` : `Сравнение с серверным эталоном. ${result.chain_message}`) : result.result === 'mismatch' ? 'Цифровые отпечатки не совпадают. Проверьте, что выбраны правильный файл и идентификатор.' : 'На сервере нет документа с таким идентификатором. Скопируйте идентификатор из карточки акта.'}</p></div></div>}</section><aside className="explanation-panel"><span className="mini-label">КАК ЭТО РАБОТАЕТ</span><h2>Один файл.<br/>Уникальный <em>отпечаток.</em></h2><p>SHA-256 преобразует содержимое документа в строку из 64 символов. Измените любой байт — отпечаток изменится.</p><ol><li><span>01</span>Выберите сохранённый PDF</li><li><span>02</span>Браузер вычислит его хеш</li><li><span>03</span>Сравним с записью в реестре</li></ol><div className="demo-explainer"><span className="demo-chip">ПРОВЕРКА ИСТОЧНИКА</span><p>Если хеш зарегистрирован, проверяем запись в контракте Hardhat. Иначе сравниваем с серверным эталоном и явно указываем источник.</p><button className="text-button" disabled={busy || verifying} onClick={downloadExample}><ArrowDownToLine size={16}/>Скачать тестовый PDF</button></div></aside></div></>}

        {view === 'activity' && <><div className="page-heading"><div className="eyebrow"><span/> ИСТОРИЯ ДОКУМЕНТОВ</div><h1>Каждое действие.<br/><span>На виду.</span></h1><p>История сохранения документов на локальном сервере.</p></div><section className="activity-panel">{events.map(event => <button key={event.id} className="activity-row" onClick={() => setSelected(acts.find(a => a.id === event.document_id) || null)}><span className="activity-icon"><FileText size={22}/></span><div><h3>{event.kind === 'onec_imported' ? 'Акт получен из 1С' : event.kind === 'registered' ? 'Хеш зарегистрирован в блокчейне' : event.kind === 'transaction_sent' ? 'Транзакция отправлена' : event.kind === 'example_created' ? 'Добавлен учебный пример' : 'Документ сохранён на сервере'}</h3><p>{event.number} · {event.company}</p></div><span className="activity-time">{new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Yekaterinburg', dateStyle: 'short' }).format(new Date(event.created_at))}<small>Событие #{event.id}</small></span><ArrowUpRight size={18}/></button>)}{events.length === 0 && <div className="empty"><Clock3 size={28}/><h3>Событий пока нет</h3><p>Добавьте первый документ — его сохранение появится здесь.</p></div>}</section></>}

        {view === 'integration' && <><div className="page-heading"><div className="eyebrow"><span/> ЕДИНОЕ РАБОЧЕЕ ПРОСТРАНСТВО</div><h1>От учёта.<br/>К <span>доверию.</span></h1><p>1С создаёт документ. Контур помогает проверить его целостность.</p></div><div className="integration-grid"><section className="form-panel"><div className="panel-heading"><Link2 size={22}/><h2>1С:Предприятие</h2><span className="neutral-tag">{onecState?.configured ? 'Обмен настроен' : 'Ожидает подключения'}</span></div><p className="body-muted">1С сохраняет PDF-версию акта и передаёт её в Контур. Подтверждённый статус и номер транзакции возвращаются в учётную систему.</p><div className="info-line"><span>Актов из 1С</span><b>{onecState?.documents ?? 0}</b></div><div className="info-line"><span>Последний обмен</span><b>{onecState?.last_seen ? new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Yekaterinburg', dateStyle: 'short', timeStyle: 'short' }).format(new Date(onecState.last_seen)) : 'Ещё не выполнялся'}</b></div><button className="text-button" onClick={() => void refresh()}>Обновить статус обмена<ArrowRight size={15}/></button><div className="integration-step"><span>01</span><div><h3>Подготовка в 1С</h3><p>Акт и его сохранённая PDF-версия.</p></div></div><div className="integration-step"><span>02</span><div><h3>Обмен через FastAPI</h3><p>Передача документа и получение статуса.</p></div></div><div className="integration-step"><span>03</span><div><h3>Регистрация через MetaMask</h3><p>Подпись сотрудника и запись хеша в контракт.</p></div></div></section><section className="form-panel"><div className="panel-heading"><Box size={22}/><h2>Блокчейн</h2></div><div className="info-line"><span>Сеть</span><b>{chainConfig?.ready ? 'Hardhat · 31337' : 'Недоступна'}</b></div><div className="hash-preview"><span>КОНТРАКТ</span><code>{chainConfig?.address || 'Не развёрнут'}</code></div><div className="hash-preview"><span>РЕГИСТРАТОР</span><code>{chainConfig?.registrar || 'Не назначен'}</code></div><p className="body-muted">{chainConfig?.message}</p><button className="text-button" onClick={() => void refresh()}>Обновить состояние сети<ArrowRight size={15}/></button><div className="demo-explainer"><span className="demo-chip">ПЕРВЫЙ ЭТАП</span><p>Контракт фиксирует SHA-256, адрес регистратора и время. Для локального теста в карточке есть учебный аккаунт; MetaMask подписывает транзакции в браузере с расширением.</p></div></section></div></>}
        <footer className="page-footer"><span><Layers3 size={14}/>КОНТУР <i>/</i> Целостность имеет значение.</span><span>Учебный проект · 2026<ArrowDownLeft size={13}/></span></footer>
      </div>
    </main>

    {selected && <div className="modal-backdrop" onClick={() => setSelected(null)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="act-title" onClick={e => e.stopPropagation()}><div className="modal-top"><span className="eyebrow">КАРТОЧКА ДОКУМЕНТА</span><button className="icon-button" autoFocus aria-label="Закрыть карточку" onClick={() => setSelected(null)}><X size={21}/></button></div><span className="detail-file"><FileText size={34} strokeWidth={1}/></span><h2 id="act-title">{selected.number}</h2><p className="body-muted">{selected.description}</p><Status status={selected.status}/>{selected.is_demo && <span className="neutral-tag">Учебный пример</span>}<div className="hash-preview"><span>ИДЕНТИФИКАТОР ДОКУМЕНТА<button aria-label="Скопировать идентификатор" onClick={() => void copy(selected.id)}><Copy size={15}/></button></span><code>{selected.id}</code></div><div className="detail-lines"><div className="info-line"><span>Контрагент</span><b>{selected.company}</b></div><div className="info-line"><span>Дата документа</span><b>{selected.date}</b></div><div className="info-line"><span>Сумма</span><b>{money(selected.amount)}</b></div><div className="info-line"><span>Источник</span><b>{selected.source === 'onec' ? '1С:Предприятие' : selected.is_demo ? 'Учебный пример' : 'Загрузка через API'}</b></div></div>{selected.hash && <div className="hash-preview"><span>ЦИФРОВОЙ ОТПЕЧАТОК · SHA-256 <button aria-label="Скопировать хеш" onClick={() => void copy(selected.hash!)}><Copy size={15}/></button></span><code>{selected.hash}</code></div>}<button className="secondary-button wide" onClick={() => void downloadFile(selected)}><ArrowDownToLine size={17}/>Скачать сохранённый PDF</button><div className="detail-notice"><ShieldCheck size={18}/><p>{selected.status === 'registered' ? 'Регистрация подтверждена сервером в текущей локальной сети.' : 'PDF сохранён на сервере. Для подтверждения зарегистрируйте хеш в контракте.'}</p></div><RegistrationPanel key={selected.id} act={selected} config={chainConfig} onUpdated={updated => { setSelected(updated); void refresh(); }}/><button className="secondary-button wide" onClick={() => { if (selected.hash) { setVerifyId(selected.id); setResult(null); setSelected(null); setView('verify'); } else setToast('Регистрация станет доступна после подключения смарт-контракта и MetaMask.'); }}>{selected.hash ? 'Сравнить с сохранённым PDF' : 'Регистрация · скоро'}<ArrowUpRight size={18}/></button></section></div>}
    {showUpload && <div className="modal-backdrop" onClick={() => setShowUpload(false)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="upload-title" onClick={e => e.stopPropagation()}><div className="modal-top"><span className="eyebrow">НОВЫЙ ДОКУМЕНТ</span><button className="icon-button" autoFocus aria-label="Закрыть загрузку" onClick={() => setShowUpload(false)}><X size={21}/></button></div><h2 id="upload-title">Начнём с документа.</h2><p className="body-muted">Добавьте PDF, чтобы вычислить его цифровой отпечаток. PDF будет сохранён на локальном сервере.</p><label htmlFor="company" className="field-label">Контрагент</label><input id="company" className="text-input" placeholder="Название организации" maxLength={200} disabled={busy} value={newCompany} onChange={e => setNewCompany(e.target.value)}/><div className="upload-fields"><div><label className="field-label" htmlFor="act-number">Номер акта</label><input id="act-number" className="text-input" maxLength={80} placeholder="Можно оставить пустым" value={newNumber} onChange={e => setNewNumber(e.target.value)}/></div><div><label className="field-label" htmlFor="act-amount">Сумма, ₽</label><input id="act-amount" className="text-input" inputMode="decimal" placeholder="0,00" value={newAmount} onChange={e => setNewAmount(e.target.value)}/></div></div><input ref={uploadInput} hidden type="file" accept="application/pdf,.pdf" onChange={e => void addDocument(e.target.files?.[0])}/><button className="dropzone" disabled={busy} onClick={() => uploadInput.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!busy) void addDocument(e.dataTransfer.files[0]); }}>{busy ? <Loader2 size={32} className="spin"/> : <Upload size={32} strokeWidth={1.3}/>}<strong>{busy ? 'Подготавливаем документ…' : 'Выберите или перетащите PDF'}</strong><span>До 20 МБ · SHA-256 вычисляется сервером</span></button><div className="detail-notice"><Clock3 size={18}/><p>Документ появится в реестре со статусом «Подготовлен». PDF и сведения сохранятся после перезапуска приложения.</p></div></section></div>}
    {toast && <div className="toast" role="status"><Check size={18}/><span>{toast}</span><button aria-label="Закрыть уведомление" onClick={() => setToast('')}><X size={16}/></button></div>}
  </div>;
}
