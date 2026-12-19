# SolNote

Send SOL and SPL tokens on Solana with an on-chain note (memo).

- **Send:** SOL or any token in your wallet, with a note of up to 500 bytes
- **Request:** create a payment link and QR code with amount and note pre-filled (Solana Pay compatible)
- **Look up:** read the note on any transaction

## Why you can trust it

- **No backend.** It's a static page. Everything runs in your browser.
- **Your wallet signs everything.** The site never sees your keys or seed phrase.
- **Open source.** Every line is in this repo: `index.html`, `app.js`, `styles.css`, `config.js`.

Notes are written with the official SPL Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`). They are **public and permanent**.

## Configure

Everything lives in `config.js`:

| Setting | What it does |
|---|---|
| `APP_NAME`, `TAGLINE` | Branding |
| `RPC.mainnet` | **Replace the public endpoint** with your own (e.g. Helius). Restrict the API key to your domain in the provider's dashboard, because the key is visible in the page. |
| `FEE` | Optional service fee, shown to the user and sent as a separate transfer |
| `KNOWN_TOKENS` | Friendly names for token mints |

## Deploy

It's plain static files, so any static host works.

**Vercel:** Import this repo at vercel.com/new → Framework: *Other* → Deploy. Add your domain under *Settings → Domains*.

**GitHub Pages:** *Settings → Pages* → Deploy from branch `main`, folder `/`.

After launch, new domains that ask for signatures may trigger "unsafe site" warnings in some wallets. If that happens, submit your domain for review through the wallet's or its security partner's false-positive form.

## Shareable links

`https://your-site/?to=<address>&amount=0.5&memo=Invoice%20042&token=<mint>&network=devnet`

`https://your-site/?tx=<signature>` opens the lookup for that transaction.

## Notes

- Supports SPL Token and Token-2022 transfers. Token-2022 mints with transfer hooks or required extensions may fail.
- If the recipient has never held a token, the sender pays ~0.002 SOL to open their token account.

## License

MIT
