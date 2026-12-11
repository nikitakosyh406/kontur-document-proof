'use client';

import { useEffect, useState } from 'react';
import { useAccount, useConnect, useDisconnect, useSwitchChain, useWalletClient } from 'wagmi';
import { useWatchBalance } from '@scaffold-ui/hooks';
import { createPublicClient, createWalletClient, http, sha256, stringToHex, type Abi, type Address, type Hash } from 'viem';
import { hardhat } from 'viem/chains';
import { ArrowUpRight, FlaskConical, Loader2, RefreshCw, ShieldCheck, Wallet, X } from 'lucide-react';
import { api, errorMessage, type Act } from './registry-api';

export type ChainConfig = { ready: boolean; message: string; local: boolean; chainId?: number; address?: Address; registrar?: Address; rpcUrl?: string; abi?: Abi; deploymentId?: string };
const short = (address?: string) => address ? `${address.slice(0, 6)}…${address.slice(-4)}` : 'Не подключён';

export function WalletControl() {
  const account = useAccount();
  const { connectAsync, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[aria-label="Кошелёк"]');
    const items = () => Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []);
    items()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
      if (event.key !== 'Tab') return;
      const buttons = items(); const first = buttons[0]; const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [open]);
  const { data: balance } = useWatchBalance({ address: account.address, chain: hardhat, query: { enabled: !!account.address } });
  return <><button className="wallet-button" onClick={() => { setOpen(true); setError(''); }}><Wallet size={16}/>{account.address ? short(account.address) : 'Подключить кошелёк'}<ArrowUpRight size={14}/></button>{open && <div className="modal-backdrop" onClick={() => setOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-label="Кошелёк" onClick={e => e.stopPropagation()}><div className="modal-top"><span className="eyebrow">КОШЕЛЁК · ЛОКАЛЬНАЯ СЕТЬ</span><button autoFocus className="icon-button" aria-label="Закрыть кошелёк" onClick={() => setOpen(false)}><X size={20}/></button></div><h2>Ваша подпись.</h2><p className="body-muted">MetaMask подключается в браузере с установленным расширением. Для проверки здесь доступен отдельный учебный аккаунт в карточке документа.</p>{account.address ? <><div className="hash-preview"><span>АДРЕС КОШЕЛЬКА</span><code>{account.address}</code></div><div className="info-line"><span>Сеть</span><b>{account.chainId === 31337 ? 'Hardhat · 31337' : `Другая сеть · ${account.chainId}`}</b></div><div className="info-line"><span>Учебный баланс</span><b>{balance?.formatted || '0'} ETH</b></div>{account.chainId !== 31337 && <button className="primary-button wide" onClick={() => void switchChainAsync({ chainId: 31337 }).catch(e => setError(errorMessage(e)))}>Переключить на Hardhat</button>}<button className="secondary-button wide" onClick={() => { disconnect(); setOpen(false); }}>Отключить кошелёк</button></> : <button className="primary-button wide" disabled={isPending} onClick={async () => { try { setError(''); const connector = connectors.find(c => /metamask/i.test(c.name)) || connectors[0]; if (!connector || !await connector.getProvider()) { setError('Расширение MetaMask не найдено. Откройте приложение в браузере с MetaMask или используйте учебный аккаунт в карточке.'); return; } await connectAsync({ connector }); setOpen(false); } catch { setError('Подключение не выполнено. Проверьте MetaMask и разрешите доступ к аккаунту.'); } }}>{isPending ? 'Ожидаем MetaMask…' : 'Подключить MetaMask'}<ArrowUpRight size={17}/></button>}{error && <p className="wallet-error" role="status">{error}</p>}<div className="detail-notice"><ShieldCheck size={18}/><p>Hardhat: RPC http://127.0.0.1:8545 · Chain ID 31337. Здесь используются только учебные ETH.</p></div></section></div>}</>;
}

export function RegistrationPanel({ act, config, onUpdated }: { act: Act; config: ChainConfig | null; onUpdated: (act: Act) => void }) {
  const account = useAccount();
  const { data: wallet } = useWalletClient();
  const { switchChainAsync } = useSwitchChain();
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const [tx, setTx] = useState<Hash | null>(null);
  const [mode, setMode] = useState<'metamask' | 'local'>('metamask');
  const running = !!step;
  const isRegistrar = account.address?.toLowerCase() === config?.registrar?.toLowerCase();

  async function sync(hash?: Hash) {
    setError(''); setStep('Сервер проверяет запись в контракте…');
    try { const updated = await api<Act>(`documents/${act.id}/registration`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tx_hash: hash || tx || undefined }) }); onUpdated(updated); }
    catch (e) { setError(errorMessage(e)); }
    finally { setStep(''); }
  }
  async function register() {
    if (!config?.ready || !config.address || !config.abi || !config.registrar || config.chainId !== 31337 || config.rpcUrl !== 'http://127.0.0.1:8545') { setError('Локальный контракт не готов. Обновите состояние сети.'); return; }
    setError(''); setTx(null); setStep(mode === 'local' ? 'Отправляем учебную транзакцию…' : 'Подтвердите транзакцию в MetaMask…');
    let submitted: Hash | undefined;
    try {
      const request = { address: config.address, abi: config.abi, functionName: 'registerDocument', args: [sha256(stringToHex(act.id)), `0x${act.hash}`], chain: hardhat } as const;
      if (mode === 'local') {
        // Only the loopback Hardhat node; no private key is imported or persisted.
        const client = createWalletClient({ account: config.registrar, chain: hardhat, transport: http('http://127.0.0.1:8545') });
        submitted = await client.writeContract(request);
      } else {
        if (!wallet || !account.address) throw new Error('Сначала подключите MetaMask кнопкой в верхней панели.');
        if (!isRegistrar) throw new Error('Подключённый адрес не является регистратором этого контракта.');
        if (account.chainId !== 31337) { await switchChainAsync({ chainId: 31337 }); throw new Error('Сеть переключена. Повторите регистрацию.'); }
        submitted = await wallet.writeContract({ ...request, account: account.address });
      }
      setTx(submitted); setStep('Транзакция отправлена. Ожидаем блок…');
      // Record a valid pending transaction before waiting, so it can be recovered.
      await api<Act>(`documents/${act.id}/registration`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tx_hash: submitted }) });
      const client = createPublicClient({ chain: hardhat, transport: http('http://127.0.0.1:8545') });
      await client.waitForTransactionReceipt({ hash: submitted, confirmations: 1, timeout: 60000 });
      await sync(submitted);
    } catch (e) {
      const message = errorMessage(e);
      setError(/rejected|denied|отклон/i.test(message) ? 'Вы отклонили подпись. Документ сохранён, можно повторить.' : submitted ? 'Транзакция отправлена, но проверка не завершена. Нажмите «Проверить запись в сети» — повторная отправка не нужна.' : message.length > 240 ? message.slice(0, 240) : message);
    } finally { setStep(''); }
  }
  return <div className="registration-panel"><div className="panel-heading"><ShieldCheck size={20}/><h3>Регистрация в блокчейне</h3></div>{act.status === 'registered' ? <div className="verification-result success"><ShieldCheck size={22}/><div><strong>Хеш подтверждён в сети Hardhat</strong><p>Блок №{act.anchor?.block_number} · Chain ID 31337</p></div></div> : <><p className="body-muted">{config?.ready ? 'В контракт попадут только идентификатор и SHA-256. Сумма и PDF останутся на сервере.' : config?.message || 'Загружаем состояние сети…'}</p><div className="signer-choice"><button disabled={running} className={mode === 'metamask' ? 'chosen' : ''} onClick={() => setMode('metamask')}><Wallet size={15}/>MetaMask</button><button disabled={running} className={mode === 'local' ? 'chosen' : ''} onClick={() => setMode('local')}><FlaskConical size={15}/>Учебный аккаунт</button></div>{mode === 'local' && <p className="signer-hint">Только локальная сеть · учебные ETH · адрес {short(config?.registrar)}. Подпись выполнит Hardhat, MetaMask не используется.</p>}{mode === 'metamask' && account.address && !isRegistrar && <p className="wallet-error">Нужен адрес регистратора: {short(config?.registrar)}</p>}<button className="primary-button wide" disabled={running || !config?.ready} onClick={() => void register()}>{running ? <Loader2 className="spin" size={17}/> : <ShieldCheck size={17}/>}<span>{step || (mode === 'local' ? 'Зарегистрировать учебным аккаунтом' : 'Подписать в MetaMask')}</span></button></>}{(tx || act.anchor?.tx_hash) && <div className="hash-preview"><span>ТРАНЗАКЦИЯ</span><code>{tx || act.anchor?.tx_hash}</code></div>}{act.anchor?.message && <p className="wallet-error">{act.anchor.message}</p>}{error && <p className="wallet-error" role="status">{error}</p>}<button disabled={running || !config?.ready} className="text-button" onClick={() => void sync()}><RefreshCw size={14}/>Проверить запись в сети</button></div>;
}
