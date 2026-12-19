// ─────────────────────────────────────────────────────────────
//  Site settings — edit these, nothing else needs to change.
// ─────────────────────────────────────────────────────────────
window.APP_CONFIG = {
  APP_NAME: 'SolNote',
  TAGLINE: 'Send SOL and tokens with an on-chain note',
  REPO_URL: 'https://github.com/PanicNOW/solana-memo-sender',

  DEFAULT_NETWORK: 'mainnet', // 'mainnet' or 'devnet'

  // RPC endpoints. The public mainnet endpoint is rate-limited —
  // replace it with your own (e.g. Helius: https://mainnet.helius-rpc.com/?api-key=YOUR_KEY)
  // and restrict the key to your domain in the provider's dashboard.
  RPC: {
    mainnet: 'https://api.mainnet-beta.solana.com',
    devnet: 'https://api.devnet.solana.com',
  },

  // Small priority fee so transactions land when the network is busy.
  // 20,000 micro-lamports × 200,000 CU = 0.000004 SOL max.
  PRIORITY_FEE_MICROLAMPORTS: 20000,
  COMPUTE_UNIT_LIMIT: 200000,

  // Optional service fee, added as a separate, clearly shown transfer.
  FEE: {
    enabled: false,
    wallet: '',   // your SOL address
    sol: 0,       // e.g. 0.0005
  },

  // Friendly names for common tokens (mainnet). Others show by mint address.
  KNOWN_TOKENS: {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'BONK',
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP',
  },
};
