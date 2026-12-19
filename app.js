(() => {
  'use strict';

  const W = window.solanaWeb3;
  const CFG = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  if (!W) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center">Could not load the Solana library. Check your connection or ad-blocker and reload.</p>';
    return;
  }

  // ── Program addresses ──────────────────────────────────────
  const MEMO_PROGRAM = new W.PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  const MEMO_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';
  const TOKEN_PROGRAM = new W.PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
  const TOKEN_2022 = new W.PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
  const ATA_PROGRAM = new W.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

  const MAX_MEMO_BYTES = 500;
  const ATA_RENT_SOL = 0.00203928;
  const enc = new TextEncoder();
  const buf = (u8) => (window.Buffer ? window.Buffer.from(u8) : u8);
  const bufferReady = window.Buffer ? Promise.resolve() : new Promise((r) => {
    window.addEventListener('buffer-ready', r, { once: true });
    setTimeout(r, 8000);
  });

  const state = {
    network: CFG.DEFAULT_NETWORK,
    provider: null,
    walletName: '',
    pubkey: null,
    lamports: 0n,
    tokens: [],          // {mint, symbol, decimals, raw, ui, account, program}
    pendingToken: null,  // token from a shared link, applied after balances load
    busy: false,
  };

  // ── Helpers ────────────────────────────────────────────────
  const short = (s, n = 4) => (s.length > n * 2 + 3 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
  const isOn = (pk, prog) => pk && prog && pk.equals(prog);

  function toast(msg, ms = 2200) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  function toBaseUnits(str, decimals) {
    const original = String(str || '');
    str = normalizeAmount(original);
    if (!/^\d*\.?\d*$/.test(str) || str === '' || str === '.') {
      throw new Error(original.trim() ? `"${original.trim()}" isn't a valid amount. Use a number like 0.5` : 'Enter an amount.');
    }
    let [i, f = ''] = str.split('.');
    if (f.length > decimals) throw new Error(`This asset allows at most ${decimals} decimal places.`);
    const v = BigInt((i || '0') + f.padEnd(decimals, '0'));
    if (v <= 0n) throw new Error('Amount must be more than zero.');
    return v;
  }

  // Accepts "0.5", "0,5", " 1 000.25 ", "0.5 SOL", "$1" → plain "0.5" style string.
  function normalizeAmount(s) {
    s = String(s || '')
      .replace(/[\s\u00a0\u202f']/g, '')       // spaces, nbsp, thin spaces, apostrophes
      .replace(/[^\d.,]/g, '');                // drop symbols / tickers
    const hasDot = s.includes('.');
    const commas = (s.match(/,/g) || []).length;
    if (!hasDot && commas === 1 && (/^0,/.test(s) || !/,\d{3}$/.test(s))) s = s.replace(',', '.'); // "0,5" decimal comma
    else if (hasDot && commas) s = s.replace(/,/g, '');                          // "1,000.5"
    else if (!hasDot && commas) {
      // "1,000" or "1,000,000" are thousands; anything else is ambiguous → leave invalid
      s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s;
    }
    return s;
  }

  function fromBaseUnits(v, decimals) {
    if (decimals === 0) return v.toString();
    const s = v.toString().padStart(decimals + 1, '0');
    const i = s.slice(0, s.length - decimals);
    const f = s.slice(s.length - decimals).replace(/0+$/, '');
    return f ? `${i}.${f}` : i;
  }

  function u64le(v) {
    const b = new Uint8Array(8);
    for (let k = 0; k < 8; k++) { b[k] = Number(v & 0xffn); v >>= 8n; }
    return b;
  }

  function parseKey(str, what = 'address') {
    try { return new W.PublicKey(String(str).trim()); }
    catch { throw new Error(`That doesn't look like a valid Solana ${what}.`); }
  }

  function rpcUrl() {
    return CFG.RPC[state.network];
  }

  function conn() {
    return new W.Connection(rpcUrl(), 'confirmed');
  }

  function explorerTx(sig) {
    return `https://solscan.io/tx/${sig}${state.network === 'devnet' ? '?cluster=devnet' : ''}`;
  }

  function tokenName(mint) {
    return CFG.KNOWN_TOKENS[mint] || short(mint, 4);
  }

  function ata(owner, mint, program) {
    return W.PublicKey.findProgramAddressSync(
      [owner.toBuffer(), program.toBuffer(), mint.toBuffer()],
      ATA_PROGRAM
    )[0];
  }

  function el(tag, props = {}, children = []) {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, v);
    });
    [].concat(children).forEach((c) => c && n.append(c));
    return n;
  }

  function showResult(box, kind, nodes) {
    box.hidden = false;
    box.className = `result ${kind || ''}`;
    box.replaceChildren(...[].concat(nodes));
  }

  function friendlyError(e) {
    const m = (e && (e.message || String(e))) || 'Something went wrong.';
    if (/user rejected|rejected the request|cancel/i.test(m)) return 'You cancelled the request in your wallet.';
    if (/403|forbidden|429|too many/i.test(m)) return 'The network endpoint is busy or blocking requests. Try again in a moment.';
    if (/insufficient funds for rent/i.test(m)) return 'The recipient wallet is new, and Solana needs at least ~0.00089 SOL sent to it first.';
    if (/insufficient|0x1\b/i.test(m)) return 'Not enough balance to cover the amount and network fees.';
    if (/blockhash/i.test(m)) return 'The transaction expired before it landed. Please try again.';
    return m;
  }

  // ── Wallets ────────────────────────────────────────────────
  function detectWallets() {
    const list = [];
    const w = window;
    if (w.phantom?.solana?.isPhantom) list.push({ name: 'Phantom', provider: w.phantom.solana });
    if (w.solflare?.isSolflare) list.push({ name: 'Solflare', provider: w.solflare });
    if (w.backpack?.connect) list.push({ name: 'Backpack', provider: w.backpack });
    if (!list.length && w.solana?.connect) list.push({ name: 'Browser wallet', provider: w.solana });
    return list;
  }

  // Extensions can inject a moment after the page loads — give them up to ~1.5s.
  async function waitForWallets() {
    for (let i = 0; i < 15; i++) {
      const w = detectWallets();
      if (w.length) return w;
      await new Promise((r) => setTimeout(r, 100));
    }
    return [];
  }

  function envProblem() {
    if (location.protocol === 'file:') return "Wallet extensions can't connect to a file opened from your computer. Open the site from its web address (e.g. your Netlify link) instead.";
    let framed = false;
    try { framed = window.top !== window.self; } catch { framed = true; }
    if (framed) return "Wallets can't connect inside a preview window. Open the site directly in its own browser tab.";
    return '';
  }

  async function openWalletModal() {
    const box = $('walletList');
    box.replaceChildren(el('p', { class: 'muted small' }, [el('span', { class: 'spinner' }), 'Looking for wallets…']));
    $('walletModal').hidden = false;
    const wallets = await waitForWallets();
    box.replaceChildren();
    const problem = !wallets.length && envProblem();
    if (problem) {
      box.append(el('p', { class: 'small warn-box', text: problem }));
      return;
    }
    if (wallets.length) {
      wallets.forEach((wl) => {
        const b = el('button', { class: 'wallet-item' }, [el('span', { text: wl.name }), el('small', { text: 'Detected' })]);
        b.onclick = () => connect(wl);
        box.append(b);
      });
    } else {
      const url = encodeURIComponent(location.href);
      const ref = encodeURIComponent(location.origin);
      box.append(
        el('p', { class: 'muted small', text: "No wallet extension detected in this browser. If you have one installed, make sure it's enabled for this site and reload. On mobile, open this page inside your wallet app:" }),
        el('a', { class: 'wallet-item', href: `https://phantom.app/ul/browse/${url}?ref=${ref}` }, [el('span', { text: 'Open in Phantom' }), el('small', { text: 'Mobile' })]),
        el('a', { class: 'wallet-item', href: `https://solflare.com/ul/v1/browse/${url}?ref=${ref}` }, [el('span', { text: 'Open in Solflare' }), el('small', { text: 'Mobile' })]),
        el('a', { class: 'wallet-item', href: 'https://phantom.app/download', target: '_blank', rel: 'noopener' }, [el('span', { text: 'Get Phantom' }), el('small', { text: 'Desktop' })]),
      );
    }
    $('walletModal').hidden = false;
  }

  async function connect(wl) {
    try {
      const res = await wl.provider.connect();
      const pk = wl.provider.publicKey || res?.publicKey;
      if (!pk) throw new Error('Wallet did not return an address.');
      state.provider = wl.provider;
      state.walletName = wl.name;
      state.pubkey = new W.PublicKey(pk.toString());
      $('walletModal').hidden = true;
      wl.provider.on?.('accountChanged', (npk) => {
        if (npk) { state.pubkey = new W.PublicKey(npk.toString()); refresh(); }
        else disconnect();
      });
      wl.provider.on?.('disconnect', () => disconnect(true));
      try { localStorage.setItem('wallet', wl.name); } catch {}
      refresh();
    } catch (e) {
      toast(friendlyError(e), 3500);
    }
  }

  async function disconnect(silent) {
    try { if (!silent) await state.provider?.disconnect?.(); } catch {}
    state.provider = null;
    state.pubkey = null;
    state.tokens = [];
    state.lamports = 0n;
    try { localStorage.removeItem('wallet'); } catch {}
    renderWallet();
    renderTokens();
    updateSend();
  }

  function renderWallet() {
    const b = $('connectBtn');
    if (state.pubkey) {
      b.textContent = short(state.pubkey.toBase58());
      b.className = 'btn btn-ghost';
      b.title = 'Click to disconnect';
      $('useMine').hidden = false;
    } else {
      b.textContent = 'Connect wallet';
      b.className = 'btn btn-primary';
      b.title = '';
      $('useMine').hidden = true;
    }
  }

  // ── Balances ───────────────────────────────────────────────
  async function loadBalances() {
    if (!state.pubkey) return;
    const c = conn();
    const owner = state.pubkey;
    $('balance').textContent = 'Loading…';
    try {
      const [lamports, a, b] = await Promise.all([
        c.getBalance(owner),
        c.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM }),
        c.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022 }).catch(() => ({ value: [] })),
      ]);
      state.lamports = BigInt(lamports);
      const byMint = new Map();
      [[a, TOKEN_PROGRAM], [b, TOKEN_2022]].forEach(([res, program]) => {
        res.value.forEach((acc) => {
          const t = parseTokenAccount(acc, program);
          if (!t || (t.decimals === 0 && t.raw === 1n)) return; // skip NFTs
          const prev = byMint.get(t.mint);
          if (!prev || t.raw > prev.raw) byMint.set(t.mint, t);
        });
      });
      state.tokens = [...byMint.values()];
      await addSymbols(state.tokens);
      sortTokens();
    } catch (e) {
      toast(friendlyError(e), 4000);
    }
    renderTokens();
    updateSend();
  }

  function parseTokenAccount({ pubkey, account }, program) {
    const info = account.data?.parsed?.info;
    if (!info) return null;
    const amt = info.tokenAmount;
    const raw = BigInt(amt.amount);
    if (raw === 0n) return null;
    return {
      mint: info.mint,
      symbol: tokenName(info.mint),
      decimals: amt.decimals,
      raw,
      ui: fromBaseUnits(raw, amt.decimals),
      account: pubkey,
      program,
    };
  }

  function sortTokens() {
    state.tokens.sort((x, y) =>
      (CFG.KNOWN_TOKENS[y.mint] ? 1 : 0) - (CFG.KNOWN_TOKENS[x.mint] ? 1 : 0) || x.symbol.localeCompare(y.symbol));
  }

  // Token names for memecoins etc. (Helius DAS — skipped quietly on other RPCs)
  async function addSymbols(tokens) {
    const unknown = tokens.filter((t) => !CFG.KNOWN_TOKENS[t.mint]);
    if (!unknown.length || !/helius/i.test(rpcUrl())) return;
    try {
      const r = await fetch(rpcUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'syms', method: 'getAssetBatch', params: { ids: unknown.map((t) => t.mint).slice(0, 1000) } }),
      });
      const j = await r.json();
      (j.result || []).forEach((a) => {
        if (!a) return;
        const sym = a.token_info?.symbol || a.content?.metadata?.symbol;
        const t = unknown.find((x) => x.mint === a.id);
        if (t && sym) t.symbol = String(sym).slice(0, 16);
      });
    } catch {}
  }

  // Look up a token the user pasted by mint address.
  async function loadCustomMint(str) {
    const status = $('customMintStatus');
    let mint;
    try { mint = parseKey(str, 'mint address'); } catch (e) { status.textContent = str.trim() ? 'Invalid address' : ''; return; }
    if (!state.pubkey) { status.textContent = 'Connect your wallet first'; return; }
    status.textContent = 'Checking…';
    try {
      const res = await conn().getParsedTokenAccountsByOwner(state.pubkey, { mint });
      let best = null;
      res.value.forEach((acc) => {
        const t = parseTokenAccount(acc, acc.account.owner.equals(TOKEN_2022) ? TOKEN_2022 : TOKEN_PROGRAM);
        if (t && (!best || t.raw > best.raw)) best = t;
      });
      if (!best) { status.textContent = "You don't hold this token"; return; }
      await addSymbols([best]);
      state.tokens = state.tokens.filter((t) => t.mint !== best.mint).concat(best);
      sortTokens();
      status.textContent = '';
      $('customMint').value = '';
      state.pendingToken = best.mint;
      renderTokens();
      updateSend();
    } catch (e) {
      status.textContent = friendlyError(e);
    }
  }

  function renderTokens() {
    const sel = $('token');
    const current = state.pendingToken || sel.value;
    sel.replaceChildren(el('option', { value: 'SOL', text: state.pubkey ? `SOL · ${fromBaseUnits(state.lamports, 9)}` : 'SOL' }));
    if (state.pubkey) {
      if (state.tokens.length) {
        const g = el('optgroup', { label: 'Your tokens' });
        state.tokens.forEach((t) => g.append(el('option', { value: t.mint, text: `${t.symbol} · ${t.ui}` })));
        sel.append(g);
      }
    } else {
      const o = el('option', { value: 'connect', text: 'USDC, memecoins & all your tokens: connect wallet' });
      sel.append(o);
    }
    sel.append(el('option', { value: 'custom', text: 'Other token: paste mint address…' }));

    if ([...sel.options].some((o) => o.value === current) && current !== 'connect') {
      sel.value = current;
      state.pendingToken = null;
    } else if (state.pendingToken && state.pubkey) {
      const p = state.pendingToken;
      state.pendingToken = null;
      if (!state.tokens.some((t) => t.mint === p)) loadCustomMint(p);
    } else {
      sel.value = 'SOL';
    }
    $('customMintWrap').hidden = sel.value !== 'custom';
  }

  function selectedAsset() {
    const v = $('token').value;
    if (v === 'SOL') return { sol: true, symbol: 'SOL', decimals: 9, raw: state.lamports };
    return state.tokens.find((t) => t.mint === v) || null;
  }

  async function refresh() {
    renderWallet();
    await loadBalances();
  }

  // ── Send form ──────────────────────────────────────────────
  function memoBytes() {
    return enc.encode($('memo').value).length;
  }

  function feeConfigured() {
    return CFG.FEE?.enabled && CFG.FEE.wallet && Number(CFG.FEE.sol) > 0;
  }

  function updateSend() {
    const n = memoBytes();
    const mc = $('memoCount');
    mc.textContent = `${n} / ${MAX_MEMO_BYTES} bytes`;
    mc.classList.toggle('over', n > MAX_MEMO_BYTES);

    const asset = selectedAsset();
    $('balance').textContent = state.pubkey && asset ? `Balance: ${fromBaseUnits(asset.raw, asset.decimals)} ${asset.symbol}` : '';

    const s = $('summary');
    s.replaceChildren();
    if (state.pubkey) {
      if (asset && $('amount').value.trim()) {
        let txt;
        try { txt = `${fromBaseUnits(toBaseUnits($('amount').value, asset.decimals), asset.decimals)} ${asset.symbol}`; }
        catch (e) { txt = e.message; }
        s.append(el('div', { class: 'line' }, [el('span', { text: 'You send' }), el('span', { text: txt })]));
      }
      s.append(el('div', { class: 'line' }, [el('span', { text: 'Network fee' }), el('span', { text: '~0.00001 SOL' })]));
      if (feeConfigured()) {
        s.append(el('div', { class: 'line' }, [el('span', { text: 'Service fee' }), el('span', { text: `${CFG.FEE.sol} SOL` })]));
      }
      if (asset && !asset.sol) {
        s.append(el('div', { class: 'line warn' }, [el('span', { text: `If the recipient has never held ${asset.symbol}, opening their token account costs ~${ATA_RENT_SOL} SOL (paid by you).` })]));
      }
      if (state.network === 'devnet') {
        s.append(el('div', { class: 'line warn' }, [el('span', { text: 'Devnet: test funds only. Set your wallet to devnet too.' })]));
      }
    }

    const btn = $('sendBtn');
    if (state.busy) return;
    btn.disabled = false;
    btn.textContent = state.pubkey ? 'Review & send' : 'Connect wallet';
    if (state.pubkey && n > MAX_MEMO_BYTES) { btn.disabled = true; btn.textContent = 'Note is too long'; }
  }

  function setBusy(on, label) {
    state.busy = on;
    const btn = $('sendBtn');
    btn.disabled = on;
    if (on) btn.replaceChildren(el('span', { class: 'spinner' }), label);
    else updateSend();
  }

  async function waitForConfirm(c, sig, timeoutMs = 75000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const { value } = await c.getSignatureStatuses([sig], { searchTransactionHistory: false });
      const st = value[0];
      if (st) {
        if (st.err) throw new Error('The transaction failed on-chain: ' + JSON.stringify(st.err));
        if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return true;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
  }

  async function send() {
    if (!state.pubkey) return openWalletModal();
    const box = $('sendResult');
    box.hidden = true;
    try {
      const asset = selectedAsset();
      if (!asset) throw new Error($('token').value === 'custom' ? 'Paste the token mint address above first.' : 'Choose an asset to send.');
      const to = parseKey($('recipient').value, 'wallet address');
      const from = state.pubkey;
      if (to.equals(from)) throw new Error("That's your own address.");
      const amount = toBaseUnits($('amount').value, asset.decimals);
      const memo = $('memo').value.trim();
      if (enc.encode(memo).length > MAX_MEMO_BYTES) throw new Error('Note is too long.');

      setBusy(true, 'Preparing…');
      await bufferReady;
      if (!window.Buffer) throw new Error('A required library failed to load. Disable ad-blockers for this site and reload.');
      const c = conn();

      // Make sure the recipient is a wallet, not a token account.
      const toInfo = await c.getAccountInfo(to);
      if (toInfo && (isOn(toInfo.owner, TOKEN_PROGRAM) || isOn(toInfo.owner, TOKEN_2022))) {
        throw new Error("That address is a token account, not a wallet. Ask the recipient for their main wallet address.");
      }

      const tx = new W.Transaction();
      tx.add(W.ComputeBudgetProgram.setComputeUnitLimit({ units: CFG.COMPUTE_UNIT_LIMIT }));
      tx.add(W.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CFG.PRIORITY_FEE_MICROLAMPORTS }));

      let solNeeded = 20000n; // fees headroom (lamports)
      if (feeConfigured()) solNeeded += toBaseUnits(String(CFG.FEE.sol), 9);

      if (asset.sol) {
        // Solana rule: a brand-new (empty) wallet must receive at least the rent minimum (~0.00089 SOL).
        if (!toInfo) {
          const min = BigInt(await c.getMinimumBalanceForRentExemption(0));
          if (amount < min) {
            throw new Error(`This wallet is empty/new, and Solana requires the first SOL sent to it to be at least ${fromBaseUnits(min, 9)} SOL. Send a bit more, or send to a wallet that already has SOL.`);
          }
        }
        solNeeded += amount;
        tx.add(W.SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: amount }));
      } else {
        if (amount > asset.raw) throw new Error(`You only have ${asset.ui} ${asset.symbol}.`);
        const mint = new W.PublicKey(asset.mint);
        const program = asset.program;
        const destAta = ata(to, mint, program);
        const destInfo = await c.getAccountInfo(destAta);
        if (!destInfo) {
          solNeeded += toBaseUnits(String(ATA_RENT_SOL), 9);
          tx.add(new W.TransactionInstruction({
            programId: ATA_PROGRAM,
            keys: [
              { pubkey: from, isSigner: true, isWritable: true },
              { pubkey: destAta, isSigner: false, isWritable: true },
              { pubkey: to, isSigner: false, isWritable: false },
              { pubkey: mint, isSigner: false, isWritable: false },
              { pubkey: W.SystemProgram.programId, isSigner: false, isWritable: false },
              { pubkey: program, isSigner: false, isWritable: false },
            ],
            data: buf(new Uint8Array([1])), // CreateIdempotent
          }));
        }
        const data = new Uint8Array(10);
        data[0] = 12; // TransferChecked
        data.set(u64le(amount), 1);
        data[9] = asset.decimals;
        tx.add(new W.TransactionInstruction({
          programId: program,
          keys: [
            { pubkey: asset.account, isSigner: false, isWritable: true },
            { pubkey: mint, isSigner: false, isWritable: false },
            { pubkey: destAta, isSigner: false, isWritable: true },
            { pubkey: from, isSigner: true, isWritable: false },
          ],
          data: buf(data),
        }));
      }

      if (solNeeded > state.lamports) {
        throw new Error(`Not enough SOL. You need about ${fromBaseUnits(solNeeded, 9)} SOL including fees.`);
      }

      if (memo) {
        tx.add(new W.TransactionInstruction({
          programId: MEMO_PROGRAM,
          keys: [{ pubkey: from, isSigner: true, isWritable: false }],
          data: buf(enc.encode(memo)),
        }));
      }

      if (feeConfigured()) {
        tx.add(W.SystemProgram.transfer({
          fromPubkey: from,
          toPubkey: new W.PublicKey(CFG.FEE.wallet),
          lamports: toBaseUnits(String(CFG.FEE.sol), 9),
        }));
      }

      const { blockhash } = await c.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.feePayer = from;

      setBusy(true, 'Approve in your wallet…');
      let sig;
      const p = state.provider;
      if (state.network === 'mainnet' && p.signAndSendTransaction) {
        const r = await p.signAndSendTransaction(tx);
        sig = typeof r === 'string' ? r : r.signature;
      } else {
        const signed = await p.signTransaction(tx);
        sig = await c.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
      }
      if (sig && typeof sig !== 'string') sig = W.bs58 ? W.bs58.encode(sig) : String(sig);

      setBusy(true, 'Confirming…');
      const link = el('a', { href: explorerTx(sig), target: '_blank', rel: 'noopener', text: 'View on Solscan ↗' });
      const ok = await waitForConfirm(c, sig);
      showResult(box, 'ok', [
        el('h4', { text: ok ? '✓ Sent' : 'Submitted: still confirming' }),
        el('div', { class: 'muted small', text: `${fromBaseUnits(amount, asset.decimals)} ${asset.symbol} → ${short(to.toBase58(), 6)}` }),
        memo ? el('div', { class: 'memo-box', text: memo }) : null,
        link,
        memo ? el('span', { text: '  ·  ' }) : null,
        memo ? el('a', { href: `${location.pathname}?tx=${sig}${state.network === 'devnet' ? '&network=devnet' : ''}`, target: '_blank', rel: 'noopener', text: 'Shareable note link ↗' }) : null,
      ].filter(Boolean));
      $('amount').value = '';
      $('memo').value = '';
      loadBalances();
    } catch (e) {
      showResult(box, 'err', [el('div', { text: friendlyError(e) })]);
    } finally {
      setBusy(false);
    }
  }

  function setMax() {
    const a = selectedAsset();
    if (!state.pubkey || !a) return;
    if (a.sol) {
      const reserve = 1000000n; // keep 0.001 SOL for fees
      const v = a.raw > reserve ? a.raw - reserve : 0n;
      $('amount').value = fromBaseUnits(v, 9);
    } else {
      $('amount').value = a.ui;
    }
  }

  // ── Request ────────────────────────────────────────────────
  let lastPayLink = '';
  function updateRequest() {
    const out = $('reqOut');
    const hint = $('reqHint');
    $('reqMintWrap').hidden = $('reqToken').value !== 'custom';
    let to;
    try { to = parseKey($('reqTo').value).toBase58(); } catch { out.hidden = true; hint.hidden = false;
      hint.textContent = $('reqTo').value.trim() ? "That doesn't look like a valid Solana address." : 'Enter a wallet address to generate a link.'; return; }

    let mint = $('reqToken').value;
    if (mint === 'custom') {
      try { mint = parseKey($('reqMint').value, 'mint address').toBase58(); }
      catch { out.hidden = true; hint.hidden = false; hint.textContent = 'Enter a valid token mint address.'; return; }
    }
    const amount = normalizeAmount($('reqAmount').value);
    if (amount && !/^\d*\.?\d+$/.test(amount)) { out.hidden = true; hint.hidden = false; hint.textContent = 'Enter a valid amount.'; return; }
    const memo = $('reqMemo').value.trim();
    const label = $('reqLabel').value.trim();

    const pay = new URLSearchParams();
    if (amount) pay.set('amount', amount);
    if (mint !== 'SOL') pay.set('spl-token', mint);
    if (label) pay.set('label', label);
    if (memo) { pay.set('message', memo); pay.set('memo', memo); }
    const payLink = `solana:${to}${pay.toString() ? '?' + pay.toString().replace(/\+/g, '%20') : ''}`;

    const site = new URLSearchParams({ to });
    if (amount) site.set('amount', amount);
    if (mint !== 'SOL') site.set('token', mint);
    if (memo) site.set('memo', memo);
    if (state.network !== 'mainnet') site.set('network', state.network);
    const siteLink = `${location.origin}${location.pathname}?${site.toString().replace(/\+/g, '%20')}`;

    $('payLink').textContent = payLink;
    $('siteLink').textContent = siteLink;
    hint.hidden = true;
    out.hidden = false;

    if (payLink !== lastPayLink && window.qrcode) {
      lastPayLink = payLink;
      const q = window.qrcode(0, 'M');
      q.addData(payLink);
      q.make();
      $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      $('qr').dataset.png = q.createDataURL(8, 4);
    }
  }

  // ── Lookup ─────────────────────────────────────────────────
  async function lookup() {
    const box = $('lookupResult');
    let raw = $('sig').value.trim();
    const m = raw.match(/\/tx\/([1-9A-HJ-NP-Za-km-z]{60,100})/);
    if (m) raw = m[1];
    if (/cluster=devnet/.test($('sig').value) && state.network !== 'devnet') setNetwork('devnet');
    if (!/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(raw)) {
      return showResult(box, 'err', [el('div', { text: "That doesn't look like a transaction signature." })]);
    }
    showResult(box, '', [el('span', { class: 'spinner' }), 'Looking up…']);
    try {
      const c = conn();
      const tx = await c.getParsedTransaction(raw, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
      if (!tx) {
        return showResult(box, 'err', [el('div', { text: `Transaction not found on ${state.network}. Check the signature, or switch network at the top.` })]);
      }
      const memos = [];
      const transfers = [];
      const all = [...tx.transaction.message.instructions];
      (tx.meta?.innerInstructions || []).forEach((ii) => all.push(...ii.instructions));
      all.forEach((ix) => {
        const pid = ix.programId?.toBase58?.() || '';
        if ((pid === MEMO_PROGRAM.toBase58() || pid === MEMO_V1 || ix.program === 'spl-memo') && typeof ix.parsed === 'string') {
          memos.push(ix.parsed);
        } else if (ix.program === 'system' && ix.parsed?.type === 'transfer') {
          const i = ix.parsed.info;
          transfers.push(`${fromBaseUnits(BigInt(i.lamports), 9)} SOL → ${short(i.destination, 5)}`);
        } else if ((ix.program === 'spl-token' || ix.program === 'spl-token-2022') && ix.parsed?.type === 'transferChecked') {
          const i = ix.parsed.info;
          transfers.push(`${i.tokenAmount.uiAmountString} ${tokenName(i.mint)} → ${short(i.destination, 5)} (token account)`);
        }
      });
      if (!memos.length) {
        (tx.meta?.logMessages || []).forEach((l) => {
          const mm = l.match(/^Program log: Memo \(len \d+\): "(.*)"$/);
          if (mm) memos.push(mm[1]);
        });
      }
      const when = tx.blockTime ? new Date(tx.blockTime * 1000).toLocaleString() : 'n/a';
      const failed = !!tx.meta?.err;
      const kv = el('dl', { class: 'kv' }, [
        el('dt', { text: 'Status' }), el('dd', { text: failed ? 'Failed' : 'Success' }),
        el('dt', { text: 'Time' }), el('dd', { text: when }),
        el('dt', { text: 'Fee' }), el('dd', { text: `${fromBaseUnits(BigInt(tx.meta?.fee || 0), 9)} SOL` }),
      ]);
      if (transfers.length) kv.append(el('dt', { text: 'Transfers' }), el('dd', { text: transfers.join('\n') }));
      showResult(box, failed ? 'err' : 'ok', [
        el('h4', { text: memos.length ? (memos.length > 1 ? 'Notes' : 'Note') : 'No note on this transaction' }),
        ...memos.map((t) => el('div', { class: 'memo-box', text: t })),
        kv,
        el('a', { href: explorerTx(raw), target: '_blank', rel: 'noopener', text: 'View on Solscan ↗' }),
      ]);
    } catch (e) {
      showResult(box, 'err', [el('div', { text: friendlyError(e) })]);
    }
  }

  // ── Network & tabs ─────────────────────────────────────────
  function setNetwork(n) {
    state.network = n;
    $('network').value = n;
    if (state.pubkey) loadBalances();
    updateSend();
    updateRequest();
  }

  function showTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    ['send', 'request', 'lookup'].forEach((p) => ($(`panel-${p}`).hidden = p !== name));
  }

  // ── Prefill from shared link ───────────────────────────────
  function applyParams() {
    const q = new URLSearchParams(location.search);
    if (q.get('network') === 'devnet') state.network = 'devnet';
    if (q.get('to')) $('recipient').value = q.get('to');
    if (q.get('amount')) $('amount').value = q.get('amount');
    if (q.get('memo')) $('memo').value = q.get('memo');
    if (q.get('token') && q.get('token') !== 'SOL') state.pendingToken = q.get('token');
    if (q.get('tx')) { $('sig').value = q.get('tx'); showTab('lookup'); setTimeout(lookup, 50); }
  }

  // ── Wire up ────────────────────────────────────────────────
  function init() {
    document.title = `${CFG.APP_NAME}: Send Solana with a note`;
    $('appName').textContent = CFG.APP_NAME;
    $('tagline').textContent = CFG.TAGLINE;
    $('repoLink').href = CFG.REPO_URL;
    $('memo').maxLength = 2000;

    applyParams();
    $('network').value = state.network;

    document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => showTab(t.dataset.tab)));
    $('network').onchange = (e) => setNetwork(e.target.value);
    $('connectBtn').onclick = () => (state.pubkey ? disconnect() : openWalletModal());
    $('sendBtn').onclick = send;
    $('maxBtn').onclick = setMax;
    $('lookupBtn').onclick = lookup;
    $('sig').addEventListener('keydown', (e) => e.key === 'Enter' && lookup());
    ['memo', 'amount', 'recipient'].forEach((id) => $(id).addEventListener('input', updateSend));
    $('token').onchange = () => {
      const v = $('token').value;
      if (v === 'connect') { $('token').value = 'SOL'; openWalletModal(); }
      $('customMintWrap').hidden = $('token').value !== 'custom';
      if ($('token').value === 'custom') $('customMint').focus();
      updateSend();
    };
    let cmT;
    $('customMint').addEventListener('input', (e) => {
      clearTimeout(cmT);
      cmT = setTimeout(() => loadCustomMint(e.target.value), 400);
    });
    ['reqTo', 'reqAmount', 'reqMemo', 'reqLabel', 'reqMint'].forEach((id) => $(id).addEventListener('input', updateRequest));
    $('reqToken').onchange = updateRequest;
    $('useMine').onclick = () => { $('reqTo').value = state.pubkey.toBase58(); updateRequest(); };
    $('dlQr').onclick = () => {
      const a = el('a', { href: $('qr').dataset.png || '', download: 'solana-payment-qr.gif' });
      a.click();
    };
    document.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
      try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); toast('Copied'); }
      catch { toast('Copy failed. Select the text manually.'); }
    }));
    $('walletModal').addEventListener('click', (e) => {
      if (e.target.id === 'walletModal' || e.target.hasAttribute('data-close')) $('walletModal').hidden = true;
    });

    renderTokens();
    updateSend();
    updateRequest();

    // Silent reconnect if the user connected before (no popup).
    let saved = null;
    try { saved = localStorage.getItem('wallet'); } catch {}
    if (saved && saved !== 'Solflare') waitForWallets().then((list) => { // Solflare ignores onlyIfTrusted and would pop up
      const wl = list.find((w) => w.name === saved);
      if (!wl) return;
      wl.provider.connect({ onlyIfTrusted: true }).then((res) => {
        const pk = wl.provider.publicKey || res?.publicKey;
        if (!pk) return;
        state.provider = wl.provider;
        state.walletName = wl.name;
        state.pubkey = new W.PublicKey(pk.toString());
        refresh();
      }).catch(() => {});
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
